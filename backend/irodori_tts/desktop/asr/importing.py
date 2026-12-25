"""The transcription task: divide long recordings, recognize them, compare two recognizers and
add the result to the project."""

from __future__ import annotations

import difflib
import json
import re
import time
import traceback
import unicodedata
from collections.abc import Callable, Iterable
from pathlib import Path

import soundfile as sf

from irodori_tts.desktop.materials import (
    AUDIO_SUFFIXES,
    clean_field,
    discard_transcribing,
    import_transcribed,
    place_transcribing,
    record_transcripts,
    text_protected,
    text_replaceable,
)
from irodori_tts.desktop.messages import BusinessError, fmt, t
from irodori_tts.desktop.splitting import split_points
from irodori_tts.desktop.storage import clean_project, digest, identity, load_project, within
from irodori_tts.task_control import check_cancel

from .catalog import Backend, model_paths, selection
from .recognition import Clips, allow_tf32, load_clip, model_length, run_backend

# ----- cross-check -----

PUNCTUATION = re.compile(r"[\s\W_]+", re.UNICODE)


def surface(text: str | None) -> str:
    """Characters only: width-normalized, punctuation and spaces removed. ー is kept."""
    text = unicodedata.normalize("NFKC", text or "")
    return "".join(PUNCTUATION.sub("", part) for part in re.split(r"(ー)", text))


def reading(text: str | None) -> str:
    """Katakana pronunciation, so kana and kanji spellings of the same words compare equal.
    Without the pronunciation dictionary it is the normalized surface text."""
    try:
        import pyopenjtalk

        return surface(pyopenjtalk.g2p(unicodedata.normalize("NFKC", text or ""), kana=True))
    except Exception:
        return surface(text)


def readings_differ(main_text: str, check_text: str) -> bool:
    return reading(main_text) != reading(check_text)


# ----- dividing a given transcript among the clips of its recording -----

# A clip boundary moves to a punctuation mark or space at most this many characters away.
SNAP_CHARACTERS = 8
# Below this share of matching characters the recognized text does not locate the transcript.
ALIGNED_SHARE = 0.6


def _surface_map(text: str) -> tuple[str, list[int]]:
    """The surface characters of text, and for each the index of the character it came from."""
    chars, origins = [], []
    for index, char in enumerate(text):
        for normal in surface(char):
            chars.append(normal)
            origins.append(index)
    return "".join(chars), origins


def _locate(blocks, position: int) -> float:
    """Where `position` of the first sequence falls in the second, between matching blocks."""
    previous = (0, 0)
    for first, second, size in blocks:
        if position < first:
            # Between two blocks: spread the unmatched stretch evenly.
            gap_a, gap_b = first - previous[0], second - previous[1]
            share = (position - previous[0]) / gap_a if gap_a else 0
            return previous[1] + share * gap_b
        if position <= first + size:
            return second + (position - first)
        previous = (first + size, second + size)
    return previous[1]


def divide_text(text: str, parts: list[str]) -> tuple[list[str], bool]:
    """Divide a recording's transcript among its clips, in order, using what the recognizer
    heard in each clip to find where one ends. A boundary moves to the nearest punctuation mark
    or space. The flag says whether the division can be trusted: the recognized text matches
    the transcript well, every boundary found a punctuation mark and no clip is left empty."""
    if len(parts) <= 1:
        return [text.strip()], True
    target, origins = _surface_map(text)
    heard = [surface(part) for part in parts]
    joined = "".join(heard)
    if not target or not joined:
        return [text.strip()] + [""] * (len(parts) - 1), False
    matcher = difflib.SequenceMatcher(None, joined, target, autojunk=False)
    blocks = matcher.get_matching_blocks()
    matched = sum(size for _a, _b, size in blocks)
    trusted = matched / max(len(joined), len(target)) >= ALIGNED_SHARE
    breaks = [0]
    end = 0
    for part in heard[:-1]:
        end += len(part)
        at = min(len(target) - 1, max(0, round(_locate(blocks, end))))
        cut = origins[at] if at < len(origins) else len(text)
        cut, snapped = _snap(text, cut)
        trusted = trusted and snapped
        breaks.append(max(cut, breaks[-1]))
    breaks.append(len(text))
    pieces = [text[a:b].strip() for a, b in zip(breaks, breaks[1:], strict=False)]
    return pieces, trusted and all(surface(piece) for piece in pieces)


def _snap(text: str, cut: int) -> tuple[int, bool]:
    """The boundary just after the punctuation run nearest to `cut`, and whether one was near."""
    best = None
    for distance in range(SNAP_CHARACTERS + 1):
        for index in (cut - distance, cut + distance - 1):
            if 0 <= index < len(text) and not surface(text[index]):
                best = index
                break
        if best is not None:
            break
    if best is None:
        return cut, False
    while best + 1 < len(text) and not surface(text[best + 1]):
        best += 1
    return best + 1, True


def segment_name(relative: str, number: int) -> str:
    path = Path(relative)
    return path.with_name(f"{path.stem}_{number:02d}.flac").as_posix()


def audio_files(folder: Path, only: set[str] | None = None) -> list[Path]:
    """The recordings in a folder; `only` keeps the ones with these resolved paths."""
    found = sorted(
        p for p in folder.rglob("*") if p.suffix.lower() in AUDIO_SUFFIXES and p.is_file()
    )
    return found if only is None else [p for p in found if str(p.resolve()) in only]


def read_cuts(original: Path, split: bool):
    """(samples, rate, length in samples, cuts) of a file. The samples are None unless
    splitting looked at them, and the cuts None when the file stays one recording."""
    if not split:
        # The header is enough; the audio is decoded while the recognizers run.
        info = sf.info(original)
        return None, info.samplerate, info.frames, None
    data, rate = sf.read(original, dtype="float32", always_2d=True)
    cuts = split_points(data.mean(axis=1), rate)
    return data, rate, len(data), None if cuts == [(0.0, len(data) / rate)] else cuts


def file_segments(relative: str, checksum: str, cuts) -> list[dict | None]:
    """What the recordings made from a file say about their place in it; None is all of it."""
    if cuts is None:
        return [None]
    return [
        {"file": relative, "start": round(start, 3), "end": round(end, 3), "sha256": checksum}
        for start, end in cuts
    ]


def superseded(items: Iterable[dict], source: str, segments: list, divided: bool) -> list[dict]:
    """The recordings an earlier import made from `source` otherwise (another split, or the
    file has changed since), which this import's cuts take the place of. A whole recording
    whose text is `divided` among its clips stays when there are none."""
    return [
        item
        for item in items
        if item.get("source") == source
        and item.get("segment") not in segments
        and not (divided and not segments and not item.get("segment"))
    ]


def overwritten(items: Iterable[dict], source: str, segments: list, checksum: str) -> list[dict]:
    """The whole recordings of `source` that get a new transcript because the file changed."""
    return [
        item
        for item in items
        if None in segments
        and item.get("source") == source
        and not item.get("segment")
        and item.get("sha256") != checksum
    ]


def edited_losses(
    root: Path,
    folder: Path,
    *,
    split: bool,
    only: set[str] | None = None,
    divided: bool = False,
) -> list[dict]:
    """The recordings with a person's words that transcribing this folder would remove or write
    over. Only files such recordings came from are read. With `divided`, the text of a whole
    recording moves on to its clips and is not lost."""
    items = [item for item in load_project(root)["materials"] if text_protected(item)]
    if divided:
        items = [item for item in items if item.get("segment")]
    sources = {item.get("source") for item in items}
    lost = []
    for original in audio_files(folder, only):
        source = str(original.resolve())
        if source not in sources:
            continue
        try:
            _data, _rate, _samples, cuts = read_cuts(original, split)
        except Exception:
            # The import leaves out a file it cannot read, and what came from it stays.
            continue
        checksum = digest(original)
        segments = file_segments(original.relative_to(folder).as_posix(), checksum, cuts)
        lost += superseded(items, source, segments, divided)
        lost += overwritten(items, source, segments, checksum)
    return lost


def prepare_units(
    root: Path,
    folder: Path,
    staging: Path,
    *,
    split: bool,
    only: set[str] | None = None,
    given: dict[str, dict] | None = None,
    agreed: dict[str, str] | None = None,
    cancel: Callable[[], bool] | None = None,
    progress: Callable[[int, int], None] | None = None,
) -> tuple[list[dict], dict]:
    """Recordings to transcribe: one per file, or one per segment of a long file.

    Segments are cut from the original samples into `staging`; short files are copied at
    commit. Recordings the project already has with a transcript are skipped, so importing the
    same folder again never overwrites edits. `only` keeps the files with these resolved paths;
    `given` holds, by resolved path, the transcript and style captions a file came with, which
    its segments divide among themselves (`given`, `piece` on each unit).

    A file whose new cuts would cost a person's words is left as it is, unless `agreed` covers
    those texts as they are now (`text_replaceable`)."""
    given, agreed = given or {}, agreed or {}
    project = load_project(root)
    known = {}
    for item in project["materials"]:
        key = (item.get("source"), json.dumps(item.get("segment"), sort_keys=True))
        known[key] = item
    candidates = audio_files(folder, only)
    if not candidates:
        raise BusinessError(t("materials.no_supported_recordings_in_the_selected_folder"))
    units: list[dict] = []
    stats = {"files": len(candidates), "split_files": 0, "segments": 0, "skipped": 0, "kept": 0}
    # Files with nothing left to transcribe: the project has all of them already.
    present: list[str] = []
    # A file that cannot be read is left out instead of stopping the whole import.
    unreadable: list[str] = []
    replaced: list[str] = []
    problem = None
    staging.mkdir(parents=True, exist_ok=True)
    for position, original in enumerate(candidates, 1):
        check_cancel(cancel)
        if progress:
            progress(position, len(candidates))
        relative = original.relative_to(folder).as_posix()
        source = str(original.resolve())
        try:
            data, rate, samples, cuts = read_cuts(original, split)
        except Exception as exc:
            unreadable.append(relative)
            problem = problem or BusinessError(
                t("materials.cannot_read_the_recording_replace_it", p1=fmt(exc, "", -1))
                + fmt(f" ({relative})")
            )
            continue
        checksum = digest(original)
        segments = file_segments(relative, checksum, cuts)
        gone = superseded(project["materials"], source, segments, source in given)
        changed = overwritten(project["materials"], source, segments, checksum)
        edited = [item for item in gone + changed if not text_replaceable(item, agreed)]
        if edited:
            stats["kept"] += len(edited)
            continue
        replaced += [item["id"] for item in gone]
        if cuts is None:
            pieces = [(None, original, None, model_length(samples, rate), relative)]
        else:
            # A long recording keeps only its clips: pauses between them and stretches with
            # no speech are left out, possibly the whole file.
            stats["split_files"] += 1
            pieces = []
            for number, ((start, end), segment) in enumerate(zip(cuts, segments, strict=True), 1):
                piece = data[round(start * rate) : round(end * rate)]
                target = staging / f"{identity()}.flac"
                sf.write(target, piece, rate, format="FLAC", subtype="PCM_16")
                pieces.append(
                    (
                        segment,
                        target,
                        True,
                        model_length(len(piece), rate),
                        segment_name(relative, number),
                    )
                )
        before = len(units)
        for piece, (segment, audio, moved, length, name) in enumerate(pieces):
            existing = known.get((source, json.dumps(segment, sort_keys=True)))
            if existing and (
                (segment is not None or existing.get("sha256") == checksum)
                and clean_field(existing.get("text"))
            ):
                stats["skipped"] += 1
                if moved:
                    audio.unlink(missing_ok=True)
                continue
            if segment is not None:
                stats["segments"] += 1
            units.append(
                {
                    "name": name,
                    "audio": audio,
                    "move": bool(moved),
                    "source": source,
                    "segment": segment,
                    "length": length,
                    "existing": existing["id"] if existing else None,
                    **({"given": given[source], "piece": piece} if source in given else {}),
                }
            )
        if pieces and len(units) == before:
            present.append(relative)
    if problem is not None and not units and not stats["skipped"]:
        raise problem
    stats["unreadable"] = unreadable
    stats["present"] = present
    stats["replaced"] = replaced
    return units, stats


def project_units(
    root: Path,
    ids: list[str],
    agreed: dict[str, str],
    *,
    cancel: Callable[[], bool] | None = None,
    progress: Callable[[int, int], None] | None = None,
) -> tuple[list[dict], dict]:
    """Recordings the project already has, to transcribe again in place. Their audio, name,
    origin and style captions stay; the transcript and the recognition record are replaced.
    Texts a person wrote are left out unless `agreed` covers them as they are now: the task may
    start long after it was asked for."""
    wanted = set(ids)
    items = [item for item in load_project(root)["materials"] if item["id"] in wanted]
    if not items:
        raise BusinessError(t("page_models.select_a_recording_first"))
    found = len(items)
    items = [item for item in items if text_replaceable(item, agreed)]
    units = []
    for position, item in enumerate(items, 1):
        check_cancel(cancel)
        if progress:
            progress(position, len(items))
        audio = within(root, item["path"])
        try:
            info = sf.info(audio)
        except Exception as exc:
            raise BusinessError(
                t("materials.cannot_read_the_recording_replace_it", p1=fmt(exc, "", -1))
                + fmt(f" ({item['file_name']})")
            ) from exc
        units.append(
            {
                "name": item["file_name"],
                "audio": audio,
                "move": False,
                "source": item.get("source") or str(audio),
                "segment": item.get("segment"),
                "length": model_length(info.frames, info.samplerate),
                "existing": item["id"],
            }
        )
    return units, {
        "files": found,
        "split_files": 0,
        "segments": 0,
        "skipped": 0,
        "kept": found - len(items),
    }


def transcribe_units(
    units: list[dict],
    backends: list[Backend],
    models: dict[str, dict[str, Path]],
    *,
    cancel: Callable[[], bool] | None = None,
    progress: Callable[[Backend, int, int], None] | None = None,
    first: Callable[[list[int], list[str]], None] | None = None,
) -> list[list[str]]:
    """texts[backend][unit]; progress(backend, finished clips overall, total clip passes);
    first(unit indexes, texts) hears the main backend's batches. Each unit's audio is read
    from its `audio` when the recognizers first need it."""
    clips = Clips(
        [lambda unit=unit: load_clip(Path(unit["audio"])) for unit in units],
        [unit["length"] for unit in units],
    )
    total = len(clips) * len(backends)
    done = 0
    outputs = []
    try:
        for position, backend in enumerate(backends):

            def advance(count, backend=backend):
                nonlocal done
                done += count
                if progress:
                    progress(backend, done, total)

            outputs.append(
                run_backend(
                    backend,
                    models[backend.key],
                    clips,
                    cancel=cancel,
                    progress=advance,
                    finished=first if position == 0 else None,
                )
            )
    finally:
        clips.close()
    return outputs


def entries_for(units: list[dict], backends: list[Backend], outputs: list[list[str]]) -> list[dict]:
    """Per recording: the main text, and when a check backend ran, its text and the flag."""
    main = backends[0]
    check = backends[1] if len(backends) > 1 else None
    entries = []
    for index, unit in enumerate(units):
        text = clean_field(outputs[0][index])
        asr = {"backend": main.key, "check_backend": check.key if check else None}
        # Not every model reports the language it heard; the check's counts when main's does not.
        heard = (getattr(texts[index], "language", None) for texts in outputs)
        language = next(filter(None, heard), None)
        if language:
            asr["language"] = language
        # A recording in another language gets a Japanese transcript all the same (whisper
        # translates it), so it is checked even when both backends agree.
        foreign = language is not None and language != "ja"
        if check:
            check_text = clean_field(outputs[1][index])
            asr["check_text"] = check_text
            asr["needs_review"] = foreign or readings_differ(text, check_text)
        else:
            asr["check_text"] = None
            asr["needs_review"] = foreign
        entries.append({**{k: unit[k] for k in unit if k != "length"}, "text": text, "asr": asr})
    return entries


def divide_given(units: list[dict], entries: list[dict]) -> None:
    """Entries of units that came with a transcript take their share of it instead of what the
    recognizer heard, which only located the boundaries, and the style captions of their file.
    A division that cannot be trusted marks its recordings for review."""
    groups: dict[str, list[int]] = {}
    for index, unit in enumerate(units):
        if unit.get("given") and clean_field(unit["given"].get("text")):
            groups.setdefault(unit["source"], []).append(index)
    for indexes in groups.values():
        indexes.sort(key=lambda index: units[index]["piece"])
        given = units[indexes[0]]["given"]
        heard = [entries[index]["text"] for index in indexes]
        pieces, trusted = divide_text(given["text"], heard)
        for index, piece in zip(indexes, pieces, strict=True):
            entry = entries[index]
            entry["asr"] = {
                **entry["asr"],
                # On review the page shows what was heard beside the divided transcript.
                "check_backend": None if trusted else entry["asr"]["backend"],
                "check_text": None if trusted else entry["text"],
                "needs_review": entry["asr"].get("needs_review", False) or not trusted,
            }
            entry["text"] = piece
            # The words are the ones the file came with, not the recognizer's.
            entry["edited"] = True
            entry["style_captions"] = given.get("style_captions") or []


def run_import(
    payload: dict,
    channel,
    *,
    models: dict[str, dict[str, Path]] | None = None,
) -> dict:
    """The transcription task: split, recognize, cross-check, then add to the project. The models
    were downloaded by the task before it (or the run fails saying so).

    The recordings are listed in the project (excluded, without text, marked as being
    transcribed) as soon as they are read, and the main backend's texts appear as its batches
    finish; they are included once every recording is transcribed and cross-checked. A stop or
    failure takes the listed recordings away again and leaves the project as it was."""
    root = Path(payload["project"])
    again = payload.get("materials")
    agreed = payload.get("replaceable") or {}
    backends = selection(payload["main"], payload.get("check"))
    staging = within(root, f"temp/asr-{channel.task_id}")
    placed = False
    try:
        allow_tf32()
    except ImportError:
        pass
    began = time.perf_counter()
    try:
        channel.emit("progress", step=0, total=0, message=t("asr.reading_recordings"))

        def reading(done, total):
            channel.emit(
                "progress",
                step=done,
                total=total,
                message=t("asr.reading_progress", step=done, total=total),
            )

        if again:
            units, stats = project_units(
                root, again, agreed, cancel=channel.stopped, progress=reading
            )
        else:
            only = payload.get("only")
            units, stats = prepare_units(
                root,
                Path(payload["folder"]),
                staging,
                split=bool(payload.get("split", True)),
                only=set(only) if only is not None else None,
                given=payload.get("given"),
                agreed=agreed,
                cancel=channel.stopped,
                progress=reading,
            )
        check_cancel(channel.stopped)
        print(
            f"[timing] reading {time.perf_counter() - began:.2f} s ({len(units)} recordings)",
            flush=True,
        )
        if units:
            if models is None:
                models = {b.key: model_paths(b) for b in backends}
            listed = time.perf_counter()
            placed = True
            place_transcribing(root, units, channel.task_id)
            print(f"[timing] listing {time.perf_counter() - listed:.2f} s", flush=True)
            # The page lists the recordings from here on.
            channel.emit(
                "progress",
                step=0,
                total=len(units) * len(backends),
                message=t(
                    "asr.transcribing",
                    name=fmt(backends[0].title, "", -1),
                    step=0,
                    total=len(units) * len(backends),
                ),
            )

            def first(indexes, texts):
                # A recording with its own transcript shows it once divided, not what was heard.
                found = {
                    units[i]["placed"]: text
                    for i, text in zip(indexes, texts, strict=True)
                    if not units[i].get("given")
                }
                record_transcripts(root, channel.task_id, {k: v for k, v in found.items() if k})

            for unit in units:
                unit.setdefault("placed", None)
            outputs = transcribe_units(
                units,
                backends,
                models,
                cancel=channel.stopped,
                first=first,
                progress=lambda backend, done, total: channel.emit(
                    "progress",
                    step=done,
                    total=total,
                    message=t(
                        "asr.transcribing",
                        name=fmt(backend.title, "", -1),
                        step=done,
                        total=total,
                    ),
                ),
            )
            check_cancel(channel.stopped)
            channel.emit("stage", message=t("asr.saving_recordings"))
            saving = time.perf_counter()
            entries = entries_for(units, backends, outputs)
            divide_given(units, entries)
            items, kept = import_transcribed(
                root, entries, replaced=stats.get("replaced", ()), agreed=agreed
            )
            stats["kept"] += kept
            placed = False
            print(f"[timing] saving {time.perf_counter() - saving:.2f} s", flush=True)
        else:
            # All texts are there already; earlier cuts of the files may be as well.
            items, kept = import_transcribed(
                root, [], replaced=stats.get("replaced", ()), agreed=agreed
            )
            stats["kept"] += kept
    except BaseException:
        if placed:
            try:
                discard_transcribing(root, channel.task_id)
            except Exception:
                # The server settles the listed recordings when the task has ended
                # (recovery.recover_records); the task's own failure is what it reports.
                traceback.print_exc()
        raise
    finally:
        try:
            clean_project(root, f"temp/asr-{channel.task_id}")
        except Exception as exc:
            print(exc, flush=True)
    return {
        "status": "completed",
        "project": str(root),
        "imported": len(items),
        "included": sum(item["included"] for item in items),
        "needs_review": sum(bool((item.get("asr") or {}).get("needs_review")) for item in items),
        "main": backends[0].key,
        "check": backends[1].key if len(backends) > 1 else None,
        "ids": [item["id"] for item in items],
        "again": bool(again),
        **stats,
    }


def segment_lengths(items: Iterable[dict]) -> list[float]:
    return [item["duration"] for item in items if item.get("segment")]
