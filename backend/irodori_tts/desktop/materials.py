from __future__ import annotations

import base64
import codecs
import csv
import hashlib
import io
import itertools
import json
import shutil
import time
from contextlib import ExitStack, contextmanager
from pathlib import Path, PurePosixPath

import numpy as np
import soundfile as sf

from irodori_tts.desktop.messages import BusinessError, fmt, t
from irodori_tts.text_normalization import normalize_text

from . import MAX_CLIP_SECONDS
from .file_names import AUDIO_SUFFIXES, recording_path
from .storage import (
    CACHE,
    RECORDINGS,
    digest,
    identity,
    load_project,
    project_lock,
    read_json,
    save_project,
    within,
    write_json,
)

# Transcripts come from many editors: Excel on Japanese Windows saves CSV as cp932,
# Chinese systems often use GB18030. UTF-8 (with or without BOM) is tried first.
TEXT_ENCODINGS = ("utf-8-sig", "cp932", "gb18030")
MAX_TEXT_LENGTH = 500
# Training refuses a caption of more than 256 tokens; Japanese captions of this many
# characters stay below it.
MAX_CAPTION_LENGTH = 200
# Columns of a transcript CSV; style_caption is optional and holds one caption per line.
TRANSCRIPT_COLUMNS = ("file_name", "text", "style_caption")
# Other names the caption column goes by in transcript CSVs people make themselves.
CAPTION_COLUMNS = ("style_caption", "caption", "style_captions", "captions")


def inspect_audio(path: Path) -> tuple[float, str]:
    try:
        data, rate = sf.read(path, dtype="float32", always_2d=True)
        duration = len(data) / rate
        if duration <= 0 or not np.isfinite(data).all() or np.max(np.abs(data)) < 1e-6:
            return duration, t("materials.recording_is_empty_silent_or_contains_invalid")
        if duration > MAX_CLIP_SECONDS:
            return duration, t("materials.recording_exceeds_60_seconds")
        if duration < 0.3:
            return duration, t("materials.recording_is_shorter_than_0_3_seconds")
        return duration, ""
    except Exception as exc:
        return 0, t("materials.cannot_read_the_recording_replace_it", p1=fmt(exc, "", -1))


# Waveform outlines for the recordings list: this many (min, max) pairs per recording, as
# signed bytes, base64-encoded. A project keeps them in one file beside its other caches; an
# entry is valid for the audio content (sha256) it was drawn from.
PEAK_COUNT = 200
PEAKS_FILE = f"{CACHE}/peaks.json"


def waveform_peaks(path: Path, count: int = PEAK_COUNT) -> str:
    """The audio's lowest and highest sample in each of `count` equal slices, over all channels
    (a slice has at least one sample), as interleaved int8 pairs in base64. Empty when the file
    cannot be read."""
    try:
        data, _rate = sf.read(path, dtype="float32", always_2d=True)
    except Exception:
        return ""
    if not len(data):
        return ""
    low, high = data.min(axis=1), data.max(axis=1)
    starts = np.arange(count) * len(data) // count
    pairs = np.stack([np.minimum.reduceat(low, starts), np.maximum.reduceat(high, starts)], axis=1)
    scaled = np.clip(np.round(np.nan_to_num(pairs) * 127), -127, 127).astype(np.int8)
    return base64.b64encode(scaled.tobytes()).decode("ascii")


def _peaks_entries(root: Path, items) -> dict:
    """Outlines of `items`; one whose audio cannot be read is left out, so it is tried again."""
    entries = {}
    for item in items:
        peaks = waveform_peaks(within(root, item["path"])) if item.get("sha256") else ""
        if peaks:
            entries[item["id"]] = {"sha256": item["sha256"], "peaks": peaks}
    return entries


def remember_peaks(root: Path, project: dict, items=()) -> dict:
    """Draw the outlines of `items` (recordings whose audio was just placed or replaced) and
    keep only entries of recordings the project still has; returns the entries kept. The file
    is a cache: it is written without the project lock, and an entry lost to a concurrent
    write is drawn again when next asked for."""
    path = within(root, PEAKS_FILE)
    known = {item["id"] for item in project["materials"]}
    stored = read_json(path, {}) or {}
    kept = {key: value for key, value in stored.items() if key in known}
    kept.update(_peaks_entries(root, items))
    if kept != stored:
        write_json(path, kept)
    return kept


def project_peaks(root: Path, project: dict) -> dict[str, str]:
    """Every recording's outline; ones missing or drawn from other audio are drawn now. A
    recording whose current audio cannot be read has none (empty)."""

    def current(stored, item):
        entry = stored.get(item["id"]) or {}
        return entry.get("peaks") if entry.get("sha256") == item.get("sha256") else None

    stored = read_json(within(root, PEAKS_FILE), {}) or {}
    stale = [item for item in project["materials"] if not current(stored, item)]
    if stale or len(stored) > len(project["materials"]):
        stored = remember_peaks(root, project, stale)
    return {item["id"]: current(stored, item) or "" for item in project["materials"]}


def clean_field(value) -> str:
    """Transcript and caption values as stored: stripped text, never None."""
    return value.strip() if isinstance(value, str) else ""


def csv_captions(row: dict) -> list[str]:
    """The style captions of a transcript CSV row, one per line, under any caption column."""
    found = next((row[name] for name in CAPTION_COLUMNS if clean_field(row.get(name))), "")
    return clean_field(found).splitlines()


def clean_captions(values) -> list[str]:
    """A caption list as stored: stripped, without empty or repeated entries."""
    if not isinstance(values, list):
        return []
    return list(dict.fromkeys(filter(None, map(clean_field, values))))


def training_text(item: dict) -> str:
    """The transcript as the model trains on it, with its annotation tags kept."""
    return normalize_text(clean_field(item.get("text")), preserve_tags=True).strip()


def transcript_problems(item: dict) -> list:
    """What stops a recording's transcript and style captions from being trained on."""
    problems = []
    if not training_text(item):
        problems.append(t("page_models.transcript_missing"))
    elif len(clean_field(item.get("text"))) > MAX_TEXT_LENGTH:
        problems.append(t("materials.transcript_too_long"))
    captions = clean_captions(item.get("style_captions"))
    if any(len(caption) > MAX_CAPTION_LENGTH for caption in captions):
        problems.append(t("materials.style_caption_too_long", limit=MAX_CAPTION_LENGTH))
    return problems


def voice_caption_problems(captions) -> list:
    """What stops a model's voice captions from being trained on."""
    return [
        t("materials.voice_caption_too_long", index=index, limit=MAX_CAPTION_LENGTH)
        for index, caption in enumerate(clean_captions(captions), 1)
        if len(caption) > MAX_CAPTION_LENGTH
    ]


def read_text(path: Path) -> str:
    data = path.read_bytes()
    # Notepad's "Unicode" is UTF-16 with a byte order mark.
    if data[:2] in (codecs.BOM_UTF16_LE, codecs.BOM_UTF16_BE):
        try:
            return data.decode("utf-16")
        except UnicodeDecodeError:
            pass
    for encoding in TEXT_ENCODINGS:
        try:
            return data.decode(encoding)
        except UnicodeDecodeError:
            continue
    raise BusinessError(t("materials.text_encoding_unreadable", file=fmt(path.name, "", -1)))


def csv_lookup(mapping: dict):
    """The CSV row for a recording's path in the folder: the exact path, else the same path in
    any letter case, else a file name or a name without extension only one row has."""
    exact = {key.lower(): row for key, row in mapping.items()}
    names, stems = {}, {}
    for key, row in mapping.items():
        path = Path(key)
        for index, name in ((names, path.name.lower()), (stems, path.stem.lower())):
            index[name] = None if name in index else row

    def find(relative: str) -> dict:
        path = Path(relative)
        return (
            mapping.get(relative)
            or exact.get(relative.lower())
            or names.get(path.name.lower())
            or stems.get(path.stem.lower())
            or {}
        )

    return find


def material_problem(item: dict):
    """Why a recording cannot be trained on as it is, or None."""
    if item.get("error"):
        return item["error"]
    return next(iter(transcript_problems(item)), None)


def needs_review(item: dict) -> bool:
    """The automatic transcript disagreed with its cross-check and nobody has looked yet."""
    return bool((item.get("asr") or {}).get("needs_review"))


def check_text(item: dict) -> str:
    """What the second recognizer heard, when it is not what the transcript says."""
    text = clean_field((item.get("asr") or {}).get("check_text"))
    return text if text != clean_field(item.get("text")) else ""


def text_edited(item: dict) -> bool | None:
    """Whether a person wrote, changed or checked the transcript. False when it is what speech
    recognition last wrote, None when an older version of the app did not record it."""
    value = item.get("edited")
    return value if isinstance(value, bool) else None


def text_protected(item: dict) -> bool:
    """Transcribing the recording again would, or might, replace a person's words."""
    return bool(clean_field(item.get("text"))) and text_edited(item) is not False


def transcript_state(item: dict) -> str:
    """Identity of a transcript and of who wrote it, which a task compares with what the user
    was asked about."""
    state = json.dumps([clean_field(item.get("text")), text_edited(item)], ensure_ascii=False)
    return hashlib.sha256(state.encode("utf-8")).hexdigest()[:16]


def text_replaceable(item: dict, agreed: dict[str, str]) -> bool:
    """Whether speech recognition may write over (or remove) this transcript now: it is not a
    person's, or it still is the one the user agreed to give up. `agreed` holds the
    `transcript_state` by recording id."""
    return not text_protected(item) or agreed.get(item["id"]) == transcript_state(item)


def not_japanese(item: dict) -> bool:
    """The transcription heard a language other than Japanese, and nobody has looked yet."""
    language = (item.get("asr") or {}).get("language")
    return needs_review(item) and language is not None and language != "ja"


def materials_fingerprint(project: dict) -> str:
    """Identity of the training data: the model's voice captions and the included recordings'
    content, transcripts and style captions.
    Unlike the revision counter, undoing an edit restores the same fingerprint."""
    entries = sorted(
        (
            item["id"],
            item.get("sha256") or "",
            clean_field(item.get("text")),
            clean_captions(item.get("style_captions")),
        )
        for item in project["materials"]
        if item.get("included")
    )
    content = [clean_captions(project.get("voice_captions")), entries]
    return hashlib.sha256(json.dumps(content, ensure_ascii=False).encode("utf-8")).hexdigest()


def _unique_name(relative: str, taken: set[str]) -> str:
    if relative not in taken:
        return relative
    path = PurePosixPath(relative)
    for number in itertools.count(2):
        candidate = path.with_name(f"{path.stem} ({number}){path.suffix}").as_posix()
        if candidate not in taken:
            return candidate
    raise AssertionError("unreachable")


def _audio_path(root: Path, project: dict, existing: dict | None, name: str, suffix: str) -> Path:
    """Where the project keeps a recording's audio: where it is, or under the recording's own
    name for a new one and for one whose audio now has another extension."""
    if existing and Path(existing["path"]).suffix == suffix.lower():
        return within(root, existing["path"])
    folder = within(root, RECORDINGS)
    folder.mkdir(exist_ok=True)
    taken = {Path(item["path"]).name for item in project["materials"]}
    return within(root, recording_path(folder, name, suffix, taken).relative_to(root))


def import_materials(root: Path, folder: Path, csv_path: Path | None = None) -> list[dict]:
    """Copy recordings into the project. Recordings that cannot be trained on are excluded;
    a re-import keeps transcripts and choices the new import does not provide."""
    with project_lock(root):
        project = load_project(root)
        mapping = {}
        if csv_path:
            reader = csv.DictReader(io.StringIO(read_text(csv_path), newline=""))
            if not {"file_name", "text"}.issubset(reader.fieldnames or []):
                raise BusinessError(t("materials.csv_requires_file_name_and_text_columns"))
            for row in reader:
                filename = clean_field(row.get("file_name")).replace("\\", "/")
                if not filename:
                    continue
                if filename in mapping:
                    raise BusinessError(
                        t(
                            "materials.duplicate_csv_association_keep_the_correct_entry",
                            p1=fmt(filename, "", -1),
                        )
                    )
                mapping[filename] = row
        rows = csv_lookup(mapping)
        imported = []
        placed = []
        changed = False
        taken = {item["file_name"] for item in project["materials"]}
        candidates = sorted(
            p for p in folder.rglob("*") if p.suffix.lower() in AUDIO_SUFFIXES and p.is_file()
        )
        if mapping and not any(rows(p.relative_to(folder).as_posix()) for p in candidates):
            raise BusinessError(t("materials.csv_matches_no_recording"))
        for original in candidates:
            relative = original.relative_to(folder).as_posix()
            source = str(original.resolve())
            if csv_path:
                row = rows(relative)
                text = clean_field(row.get("text"))
                captions = clean_captions(csv_captions(row))
            else:
                text_path = original.with_suffix(".txt")
                text = clean_field(read_text(text_path)) if text_path.exists() else ""
                captions = []
            checksum = digest(original)
            # A segment cut from a long file is a recording of its own, never this file.
            whole = [item for item in project["materials"] if not item.get("segment")]
            existing = next((item for item in whole if item.get("source") == source), None) or next(
                (
                    item
                    for item in whole
                    if item["file_name"] == relative and item.get("sha256") == checksum
                ),
                None,
            )
            if existing:
                item_id, file_name = existing["id"], existing["file_name"]
            else:
                # A same-named file from another folder is a different recording: keep both.
                item_id, file_name = identity(), _unique_name(relative, taken)
                taken.add(file_name)
            destination = _audio_path(root, project, existing, file_name, original.suffix)
            path = destination.relative_to(root).as_posix()
            # Fields this import does not decide (such as the source check cache) carry over.
            base = {key: value for key, value in (existing or {}).items() if key != "auto_excluded"}
            if (
                not existing
                or existing.get("sha256") != checksum
                or existing["path"] != path
                or not destination.is_file()
            ):
                base.pop("stat", None)
                temporary = destination.with_suffix(destination.suffix + ".tmp")
                shutil.copyfile(original, temporary)
                temporary.replace(destination)
                checksum = digest(destination)
                placed.append(item_id)
                if existing and existing["path"] != path:
                    previous = within(root, existing["path"])
                    if previous.is_file():
                        previous.unlink()
            duration, error = inspect_audio(destination)
            item = {
                **base,
                "id": item_id,
                "file_name": file_name,
                "path": path,
                "source": source,
                "text": text or clean_field((existing or {}).get("text")),
                "style_captions": captions
                or clean_captions((existing or {}).get("style_captions")),
                "included": True,
                "duration": duration,
                "error": error,
                "sha256": checksum,
            }
            if text:
                item["edited"] = True
            problem = material_problem(item)
            wanted = not existing or existing["included"] or existing.get("auto_excluded")
            item["included"] = bool(wanted) and problem is None
            if wanted and problem is not None:
                # Remember that the app, not the user, excluded it, so a later import
                # that fixes the problem includes it again.
                item["auto_excluded"] = True
            if existing:
                if existing != item:
                    project["materials"][project["materials"].index(existing)] = item
                    changed = True
            else:
                project["materials"].append(item)
                changed = True
            imported.append(item)
        if not imported:
            raise BusinessError(t("materials.no_supported_recordings_in_the_selected_folder"))
        if changed:
            project["revision"] += 1
            save_project(root, project)
        remember_peaks(root, project, [item for item in imported if item["id"] in placed])
        return imported


# A transcription writes to the project between batches; another holder of the lock (an
# export, the startup check) is waited for this long instead of failing the task.
LOCK_WAIT_SECONDS = 60.0


@contextmanager
def waiting_project_lock(root: Path, timeout: float = LOCK_WAIT_SECONDS):
    """The project lock, waiting for another holder to let go (up to `timeout` seconds)."""
    deadline = time.monotonic() + timeout
    with ExitStack() as stack:
        while True:
            try:
                stack.enter_context(project_lock(root))
                break
            except BusinessError:
                if time.monotonic() >= deadline:
                    raise
                time.sleep(0.2)
        yield


def _place_audio(destination: Path, audio: Path, move: bool) -> None:
    """Copy (or move) a recording's audio to the project's copy."""
    if audio.resolve() != destination.resolve():
        temporary = destination.with_suffix(destination.suffix + ".tmp")
        shutil.copyfile(audio, temporary)
        temporary.replace(destination)
        if move:
            audio.unlink(missing_ok=True)


def place_transcribing(root: Path, entries: list[dict], task_id: str) -> None:
    """List the recordings a transcription is about to recognize before their text exists, so
    they can be seen and played while it runs. A new recording (no `existing`) gets its project
    copy of the audio, its duration and outline, no text, and stays excluded; its id goes into
    the entry as `placed`, and `audio` becomes the copy. A recording transcribed again keeps
    everything. Both carry the task's mark (`transcribing`) until `import_transcribed` takes it
    off, or `discard_transcribing` takes the new ones away again. The revision stays: nothing
    included has changed."""
    copied: list[Path] = []
    with waiting_project_lock(root):
        project = load_project(root)
        by_id = {item["id"]: item for item in project["materials"]}
        taken = {item["file_name"] for item in project["materials"]}
        placed = []
        try:
            for entry in entries:
                existing = by_id.get(entry.get("existing"))
                if existing:
                    existing["transcribing"] = {"task": task_id, "new": False}
                    continue
                item_id, file_name = identity(), _unique_name(entry["name"], taken)
                taken.add(file_name)
                audio = Path(entry["audio"])
                destination = _audio_path(root, project, None, file_name, audio.suffix)
                copied.append(destination)
                _place_audio(destination, audio, entry.get("move"))
                duration, error = inspect_audio(destination)
                item = {
                    "id": item_id,
                    "file_name": file_name,
                    "path": destination.relative_to(root).as_posix(),
                    "source": entry["source"],
                    "text": "",
                    "style_captions": [],
                    "included": False,
                    "duration": duration,
                    "error": error,
                    "sha256": digest(destination),
                    "transcribing": {"task": task_id, "new": True},
                }
                if entry.get("segment"):
                    item["segment"] = entry["segment"]
                project["materials"].append(item)
                placed.append((entry, item, destination))
            save_project(root, project)
        except BaseException:
            # Nothing was saved: the copies made so far belong to no recording.
            for path in copied:
                path.unlink(missing_ok=True)
            raise
    for entry, item, destination in placed:
        entry.update(placed=item["id"], audio=destination, move=False)
    remember_peaks(root, project, [item for _entry, item, _path in placed])


def record_transcripts(root: Path, task_id: str, texts: dict[str, str]) -> None:
    """Show the first transcripts of new recordings while the task still runs (the cross-check
    and the final record come with `import_transcribed`)."""
    with waiting_project_lock(root):
        project = load_project(root)
        changed = False
        for item in project["materials"]:
            mark = item.get("transcribing") or {}
            if (
                mark.get("task") == task_id
                and mark.get("new")
                and item["id"] in texts
                and not text_edited(item)
            ):
                item["text"] = clean_field(texts[item["id"]])
                changed = True
        if changed:
            save_project(root, project)


def _drop_marked(project: dict, task_id: str | None) -> list[dict]:
    """Take the marks of `task_id` (of any task when None) off the project's recordings: new
    ones are removed and returned, ones transcribed again only lose the mark."""
    dropped, kept = [], []
    for item in project["materials"]:
        mark = item.get("transcribing")
        if not mark or (task_id is not None and mark.get("task") != task_id):
            kept.append(item)
        elif mark.get("new"):
            dropped.append(item)
        else:
            item.pop("transcribing")
            kept.append(item)
    project["materials"] = kept
    return dropped


def discard_transcribing(root: Path, task_id: str) -> None:
    """Undo `place_transcribing` for a task that did not finish: its new recordings and their
    audio go, the recordings it transcribed again lose the mark and are otherwise untouched."""
    with waiting_project_lock(root):
        project = load_project(root)
        dropped = _drop_marked(project, task_id)
        save_project(root, project)
    for item in dropped:
        within(root, item["path"]).unlink(missing_ok=True)
    remember_peaks(root, project)


def settle_transcribing(root: Path, project: dict) -> bool:
    """Finish the undo of transcriptions that ended without it (a worker that was killed, or
    an undo that failed), on a project no task works on; the caller holds the lock and saves.
    Whether anything changed."""
    marked = any(item.get("transcribing") for item in project["materials"])
    for item in _drop_marked(project, None):
        within(root, item["path"]).unlink(missing_ok=True)
    return marked


def import_transcribed(
    root: Path, entries: list[dict], replaced=(), agreed: dict[str, str] | None = None
) -> tuple[list[dict], int]:
    """Add recordings whose transcripts came from speech recognition. Each entry names the
    audio to place (`audio`, moved when `move` else copied), its `source` file and optional
    `segment` (time range in that file), the text and the `asr` record. A recording the project
    already has (`existing`) is updated in place; one `place_transcribing` listed (`placed`)
    is completed as a new recording. Recordings without text are excluded. The recordings named
    by `replaced` (earlier cuts of the same files) are removed.

    A transcript a person wrote or changed since is neither written over nor removed, unless
    `agreed` covers it as it is now (`text_replaceable`). Returns the recordings imported, and
    how many texts were kept this way."""
    agreed = agreed or {}
    kept = 0
    with waiting_project_lock(root):
        project = load_project(root)
        dropped = []
        for item in project["materials"]:
            if item["id"] in set(replaced):
                if text_replaceable(item, agreed):
                    dropped.append(item)
                else:
                    kept += 1
        project["materials"] = [item for item in project["materials"] if item not in dropped]
        taken = {item["file_name"] for item in project["materials"]}
        imported = []
        drawn = []
        for entry in entries:
            existing = next(
                (item for item in project["materials"] if item["id"] == entry.get("existing")),
                None,
            )
            placed = next(
                (item for item in project["materials"] if item["id"] == entry.get("placed")),
                None,
            )
            if existing and not text_replaceable(existing, agreed):
                existing.pop("transcribing", None)
                kept += 1
                continue
            if placed and text_edited(placed):
                # Typed into the new recording while it was transcribed.
                entry = {
                    **entry,
                    "text": placed["text"],
                    "style_captions": placed["style_captions"],
                    "edited": True,
                }
                kept += 1
            audio = Path(entry["audio"])
            if existing or placed:
                item_id, file_name = (existing or placed)["id"], (existing or placed)["file_name"]
            else:
                item_id, file_name = identity(), _unique_name(entry["name"], taken)
                taken.add(file_name)
            destination = _audio_path(root, project, existing or placed, file_name, audio.suffix)
            _place_audio(destination, audio, entry.get("move"))
            path = destination.relative_to(root).as_posix()
            if existing and existing["path"] != path:
                previous = within(root, existing["path"])
                if previous.is_file():
                    previous.unlink()
            duration, error = inspect_audio(destination)
            item = {
                **{
                    k: v
                    for k, v in (existing or {}).items()
                    if k not in {"auto_excluded", "stat", "transcribing"}
                },
                "id": item_id,
                "file_name": file_name,
                "path": path,
                "source": entry["source"],
                "text": clean_field(entry["text"]),
                "style_captions": clean_captions(
                    entry.get("style_captions") or (existing or {}).get("style_captions")
                ),
                "included": True,
                "duration": duration,
                "error": error,
                "sha256": digest(destination),
                "asr": entry["asr"],
                "edited": bool(entry.get("edited")),
            }
            if entry.get("segment"):
                item["segment"] = entry["segment"]
            # A recording in another language waits outside training until someone checks it.
            held = material_problem(item) is not None or not_japanese(item)
            wanted = not existing or existing["included"] or existing.get("auto_excluded")
            item["included"] = bool(wanted) and not held
            if wanted and held:
                item["auto_excluded"] = True
            if existing or placed:
                project["materials"][project["materials"].index(existing or placed)] = item
            else:
                project["materials"].append(item)
            if not placed and (not existing or existing.get("sha256") != item["sha256"]):
                drawn.append(item)
            imported.append(item)
        if imported or dropped:
            project["revision"] += 1
        if imported or dropped or kept:
            save_project(root, project)
    for item in dropped:
        within(root, item["path"]).unlink(missing_ok=True)
    remember_peaks(root, project, drawn)
    return imported, kept


def remove_materials(root: Path, item_ids) -> int:
    """Take recordings out of the project, deleting the project's copies of their audio (the
    files they were imported from stay where they are). Returns how many were removed. The
    revision changes, so the training data must be prepared again."""
    wanted = set(item_ids)
    with project_lock(root):
        project = load_project(root)
        removed = [item for item in project["materials"] if item["id"] in wanted]
        if not removed:
            return 0
        project["materials"] = [item for item in project["materials"] if item["id"] not in wanted]
        project["revision"] += 1
        save_project(root, project)
    for item in removed:
        within(root, item["path"]).unlink(missing_ok=True)
    remember_peaks(root, project)
    return len(removed)


def mark_reviewed(root: Path, item_ids: list[str]) -> int:
    """Record that a person read these transcripts and found them right: they no longer need
    review and are not replaced unasked. Returns how many this changed."""
    wanted = set(item_ids)
    with project_lock(root):
        project = load_project(root)
        cleared = 0
        for item in project["materials"]:
            if item["id"] not in wanted or not clean_field(item.get("text")):
                continue
            if not needs_review(item) and text_edited(item):
                continue
            item["edited"] = True
            if needs_review(item):
                item["asr"] = {**item["asr"], "needs_review": False}
            cleared += 1
        if cleared:
            # Review state is not training data: the revision (and so the initialization) stays.
            save_project(root, project)
        return cleared


def adopt_check(root: Path, item_ids: list[str]) -> int:
    """Take the text the second recognizer heard instead of the transcript: somebody compared
    the two, so it counts as checked. Returns how many this changed."""
    wanted = set(item_ids)
    with project_lock(root):
        project = load_project(root)
        changed = 0
        for item in project["materials"]:
            text = check_text(item)
            if item["id"] not in wanted or not text:
                continue
            item.update(text=text, edited=True)
            item["asr"] = {**item["asr"], "needs_review": False}
            _include_when_fixed(item)
            changed += 1
        if changed:
            project["revision"] += 1
            save_project(root, project)
        return changed


def include_materials(root: Path, item_ids: list[str], included: bool) -> int:
    """Train on these recordings, or leave them out. One that cannot be trained on as it is
    stays out. Returns how many this changed."""
    wanted = set(item_ids)
    with project_lock(root):
        project = load_project(root)
        changed = 0
        for item in project["materials"]:
            if item["id"] not in wanted or item["included"] == included:
                continue
            if included and material_problem(item):
                continue
            item["included"] = included
            item.pop("auto_excluded", None)
            changed += 1
        if changed:
            project["revision"] += 1
            save_project(root, project)
        return changed


def _include_when_fixed(item: dict) -> None:
    """Take a recording back in that the app left out for a problem that is gone, or for a
    language somebody has checked now; the user's own choice is kept."""
    if item.get("auto_excluded") and not material_problem(item) and not not_japanese(item):
        item.pop("auto_excluded")
        item["included"] = True


def edit_material(
    root: Path,
    item_id: str,
    *,
    text: str,
    style_captions: list[str],
    included: bool,
    replacement: Path | None = None,
    reviewed: bool = False,
) -> None:
    """Save a recording's fields. A transcript flagged "needs review" is cleared by changing the
    text, or by `reviewed` (the user pressed Save having read it)."""
    with project_lock(root):
        project = load_project(root)
        item = next(item for item in project["materials"] if item["id"] == item_id)
        text, captions = clean_field(text), clean_captions(style_captions)
        changed = (
            clean_field(item.get("text")) != text
            or clean_captions(item.get("style_captions")) != captions
            or item["included"] != included
        )
        replaced = replacement is not None and digest(replacement) != item.get("sha256")
        if replaced:
            destination = within(root, item["path"])
            temporary = destination.with_suffix(destination.suffix + ".tmp")
            shutil.copyfile(replacement, temporary)
            temporary.replace(destination)
            item["source"] = str(replacement.resolve())
            item["sha256"] = digest(destination)
            changed = True
        item["duration"], item["error"] = inspect_audio(within(root, item["path"]))
        rewritten = clean_field(item.get("text")) != text
        cleared = needs_review(item) and (reviewed or rewritten)
        # Read or changed by a person; choosing whether to train on it says nothing about it.
        marked = (reviewed or rewritten) and bool(text) and text_edited(item) is not True
        if marked:
            item["edited"] = True
        if cleared:
            item["asr"] = {**item["asr"], "needs_review": False}
        automatic = item.get("auto_excluded") and item["included"] == included
        if item["included"] != included:
            item.pop("auto_excluded", None)
        item.update(text=text, style_captions=captions, included=included)
        if automatic and material_problem(item) is None and not not_japanese(item):
            # The app excluded it for a problem this edit fixed, or for a language the user has
            # now checked; the user's choice was never asked.
            item.pop("auto_excluded")
            item["included"] = True
            changed = True
        if changed:
            project["revision"] += 1
        if changed or cleared or marked:
            save_project(root, project)
    if replaced:
        remember_peaks(root, project, [item])


def set_voice_captions(root: Path, captions: list[str]) -> list[str]:
    """Replace the model's voice captions, which every recording trains with."""
    captions = clean_captions(captions)
    if problems := voice_caption_problems(captions):
        raise BusinessError(problems[0])
    with project_lock(root):
        project = load_project(root)
        if clean_captions(project.get("voice_captions")) != captions:
            project["voice_captions"] = captions
            project["revision"] += 1
            save_project(root, project)
    return captions


def material_issues(
    root: Path, items: list[dict], voice_captions=()
) -> list[tuple[dict | None, object]]:
    """Every reason the recordings and voice captions cannot be preprocessed as they are, as
    (recording, reason); a voice caption's reason belongs to no recording (None). The files
    are read again, since they may have changed since they were imported."""
    issues = []
    for item in items:
        _, error = inspect_audio(within(root, item["path"]))
        if error:
            issues.append((item, error))
        issues.extend((item, problem) for problem in transcript_problems(item))
    issues.extend((None, problem) for problem in voice_caption_problems(list(voice_captions)))
    return issues


class MaterialProblems(BusinessError):
    """Everything that stops preprocessing, all of it at once (not the first problem only)."""

    def __init__(self, issues):
        first, reason = issues[0]
        if first is None:
            message = reason
        else:
            message = t(
                "materials.preprocess_blocked",
                n=len({item["id"] for item, _reason in issues if item is not None}),
                file=fmt(first["file_name"], "", -1),
                reason=fmt(reason, "", -1),
            )
        super().__init__(message)
        self.phase = "check"
        self.items = [
            {"id": item["id"] if item else None, "reason": reason} for item, reason in issues
        ]


def validate_materials(root: Path, project: dict) -> list[dict]:
    items = [item for item in project["materials"] if item["included"]]
    if not items:
        raise BusinessError(t("materials.import_and_include_at_least_one_recording"))
    if issues := material_issues(root, items, project.get("voice_captions") or []):
        raise MaterialProblems(issues)
    return items


TEMPLATE_ROW = ("example.wav", "こんにちは。今日はいい天気ですね。", "落ち着いた声で")


def transcript_template() -> str:
    """A transcript CSV to fill in: the header and one example row. Spreadsheet programs
    recognise the UTF-8 BOM the file starts with."""
    stream = io.StringIO()
    writer = csv.writer(stream, lineterminator="\r\n")
    writer.writerow(TRANSCRIPT_COLUMNS)
    writer.writerow(TEMPLATE_ROW)
    return "﻿" + stream.getvalue()
