from __future__ import annotations

import copy
import hashlib
import json
import os
import re
import shutil
import stat
import threading
import time
import uuid
from contextlib import contextmanager
from datetime import UTC, datetime
from pathlib import Path

from irodori_tts.desktop.messages import BusinessError, error_message, fmt, t

from . import ASR_DEFAULT_CHECK, ASR_DEFAULT_MAIN, PROJECT_VERSION
from .file_names import DEVICES
from .messages import persist, restore
from .project_file import check_project, damaged, run_is_sound


def now() -> str:
    return datetime.now(UTC).isoformat()


def identity() -> str:
    return uuid.uuid4().hex


def stamp() -> str:
    """A short, readable, sortable name for a folder made in passing (a generation, a sample,
    a task): the local time and four random characters, 20261030-153012-a3f9."""
    return f"{datetime.now():%Y%m%d-%H%M%S}-{uuid.uuid4().hex[:4]}"


# The folders of a project beside its runs: the copies of its recordings, what preprocessing
# made of them, and what can be made again at any time.
RECORDINGS = "recordings"
PREPROCESSED = "preprocessed"
CACHE = "cache"
LOCK = ".project.lock"


def folder_name(text: str, limit: int = 40) -> str:
    """text as a folder name Windows accepts: forbidden and control characters become _,
    no leading or trailing dots and spaces, at most limit characters (paths stay short)."""
    name = re.sub(r'[<>:"/\\|?*\x00-\x1f]', "_", str(text)).strip(" .")[:limit].strip(" .")
    if not name or name.split(".")[0].lower() in DEVICES:
        name = f"_{name}"
    return name


def lora_model_folder(parent: Path, name: str) -> Path:
    """A folder for a LoRA model kept apart, named after it and the time: its name is the ID,
    so one made later under the same name never takes an earlier one's place."""
    return free_folder(parent, f"{folder_name(name, 30)}-{datetime.now():%Y%m%d-%H%M%S}")


def free_folder(parent: Path, name: str) -> Path:
    """parent/name, or the first of "name 2", "name 3"... that is not taken."""
    candidate, number = parent / name, 2
    while candidate.exists():
        candidate, number = parent / f"{name} {number}", number + 1
    return candidate


def read_json(path: Path, default=None):
    if not path.exists():
        return default
    return restore(json.loads(path.read_text(encoding="utf-8")))


def write_json(path: Path, value) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_name(f".{path.name}.{identity()}.tmp")
    try:
        with temp.open("w", encoding="utf-8") as stream:
            json.dump(persist(value), stream, ensure_ascii=False, indent=2)
            stream.flush()
            os.fsync(stream.fileno())
        try:
            os.replace(temp, path)
        except OSError as exc:
            # The file that is in use or read-only is the one written to, not the new copy.
            raise OSError(exc.errno, exc.strerror, str(path)) from exc
    finally:
        temp.unlink(missing_ok=True)


def digest(path: Path) -> str:
    result = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            result.update(block)
    return result.hexdigest()


def within(root: Path, relative: str | Path) -> Path:
    root = root.absolute()
    path = root / relative
    if not path.absolute().is_relative_to(root) or not path.resolve().is_relative_to(
        root.resolve()
    ):
        raise BusinessError(t("storage.path_escapes_the_project", p1=fmt(relative, "", -1)))
    for part in (root, *path.absolute().relative_to(root).parents):
        candidate = part if part.is_absolute() else root / part
        attributes = (
            getattr(candidate.lstat(), "st_file_attributes", 0) if candidate.exists() else 0
        )
        if candidate.is_symlink() or attributes & getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 0):
            raise BusinessError(
                t(
                    "storage.symbolic_links_and_directory_junctions_are_not",
                    p1=fmt(candidate, "", -1),
                )
            )
    if path.exists():
        attributes = getattr(path.lstat(), "st_file_attributes", 0)
        if path.is_symlink() or attributes & getattr(stat, "FILE_ATTRIBUTE_REPARSE_POINT", 0):
            raise BusinessError(t("storage.links_are_not_allowed", p1=fmt(path, "", -1)))
    return path


def removable(root: Path, relative: str | Path) -> Path:
    """A path inside root that may be deleted: never root itself, never through a link."""
    path = within(root, relative)
    if path.absolute() == root.absolute() or path.resolve() == root.resolve():
        raise BusinessError(t("storage.refusing_to_delete_the_root", p1=fmt(root, "", -1)))
    return path


# How long a delete waits for files another part of the application is letting go of: a
# media player releases a sample a moment after it is cleared.
RELEASE_SECONDS = 3.0


def tree_size(directory: Path) -> int:
    return sum(path.stat().st_size for path in directory.rglob("*") if path.is_file())


def remove_tree(root: Path, directory: Path) -> None:
    """Delete a directory (or a file) inside root after checking every entry; files still held
    open are retried for RELEASE_SECONDS, then reported."""
    target = removable(root, directory.relative_to(root))
    if not target.exists():
        return
    for child in target.rglob("*"):
        within(root, child.relative_to(root))
    deadline = time.monotonic() + RELEASE_SECONDS
    failed = []
    while True:
        failed.clear()
        if target.is_dir():
            shutil.rmtree(target, onerror=lambda _function, path, _error: failed.append(path))
        else:
            try:
                target.unlink(missing_ok=True)
            except OSError:
                failed.append(target)
        if not failed or not target.exists() or time.monotonic() > deadline:
            break
        time.sleep(0.1)
    if failed and target.exists():
        raise BusinessError(
            t(
                "storage.some_files_could_not_be_deleted",
                count=fmt(len(failed), "", -1),
                p1=fmt(failed[0], "", -1),
            )
        )


def delete_project(root: Path) -> None:
    """Delete a project's folder, holding its lock so that no other process works on it. The
    lock is a file in the folder, which Windows does not delete while it is held: it goes last,
    after project.json, without which there is nothing left to use. When something cannot be
    deleted project.json stays, and the project can be deleted again. Refused, with nothing
    deleted, while other projects are inside the folder."""
    lock, record = root / LOCK, root / "project.json"
    with project_lock(root):
        for child in root.rglob("*"):
            within(root, child.relative_to(root))
        others = [path.parent for path in root.rglob("project.json") if path != record]
        if others:
            names = ", ".join(sorted(path.relative_to(root).as_posix() for path in others))
            raise BusinessError(t("storage.other_projects_inside", names=fmt(names, "", -1)))
        for child in root.iterdir():
            if child not in {lock, record}:
                remove_tree(root, child)
        remove_tree(root, record)
    remove_tree(root.parent, root)


def clean_project(root: Path, relative: str) -> None:
    if relative not in {PREPROCESSED, "temp/initialization"} and not relative.startswith("temp/"):
        raise BusinessError(t("storage.directory_is_not_in_the_cleanup_allowlist"))
    target = removable(root, relative)
    if target.is_file():
        target.unlink()
    elif target.exists():
        remove_tree(root, target)


@contextmanager
def project_lock(root: Path):
    """OS releases the lock on process death; lock metadata is never the authority."""
    root.mkdir(parents=True, exist_ok=True)
    path = root / LOCK
    with path.open("a+b") as stream:
        stream.seek(0)
        if path.stat().st_size == 0:
            stream.write(b"0")
            stream.flush()
        stream.seek(0)
        try:
            if os.name == "nt":
                import msvcrt

                msvcrt.locking(stream.fileno(), msvcrt.LK_NBLCK, 1)
            else:
                import fcntl

                fcntl.flock(stream, fcntl.LOCK_EX | fcntl.LOCK_NB)
        except OSError as exc:
            raise BusinessError(t("storage.a_project_task_is_running_wait_for")) from exc
        try:
            yield
        finally:
            stream.seek(0)
            if os.name == "nt":
                msvcrt.locking(stream.fileno(), msvcrt.LK_UNLCK, 1)
            else:
                fcntl.flock(stream, fcntl.LOCK_UN)


def read_project(root: Path) -> dict:
    """The content of root's project.json, in the format of this version or an earlier one that
    can be upgraded. Raises BusinessError when it is damaged; everything that reads a project
    reads it through here."""
    try:
        project = read_json(root / "project.json")
    except ValueError as exc:
        raise damaged(str(exc)) from exc
    if project is None:
        raise BusinessError(t("storage.unsupported_project_format_open_it_with_a"))
    if isinstance(project, dict) and project.get("format_version") not in range(
        1, PROJECT_VERSION + 1
    ):
        raise BusinessError(t("storage.unsupported_project_format_open_it_with_a"))
    return check_project(project)


def load_project(root: Path) -> dict:
    project = read_project(root)
    if project["format_version"] != PROJECT_VERSION:
        raise BusinessError(t("storage.unsupported_project_format_open_it_with_a"))
    return project


def save_project(root: Path, project: dict) -> None:
    write_json(root / "project.json", project)


def create_project(parent: Path, name: str) -> Path:
    if not name.strip():
        raise BusinessError(t("storage.enter_a_project_name"))
    project_id = identity()
    # The folder carries the name it was created with; the ID stays in project.json.
    parent.mkdir(parents=True, exist_ok=True)
    root = free_folder(parent, folder_name(name))
    root.mkdir()
    for directory in (RECORDINGS, "runs", "temp"):
        (root / directory).mkdir()
    save_project(
        root,
        {
            "format_version": PROJECT_VERSION,
            "id": project_id,
            "name": name.strip(),
            "created": now(),
            "revision": 0,
            "voice_captions": [],
            "materials": [],
            "initialization": None,
        },
    )
    return root


def reconcile_sources(root: Path, project: dict) -> bool:
    """Detect recordings changed outside the app. A file whose size and modification time
    match the last check is not hashed again, so routine refreshes stay cheap."""
    changed = False
    touched = False
    for item in project["materials"]:
        path = within(root, item["path"])
        status = path.stat() if path.is_file() else None
        signature = [status.st_size, status.st_mtime_ns] if status else None
        if status and item.get("sha256") and item.get("stat") == signature:
            continue
        current = digest(path) if status else None
        if current != item.get("sha256"):
            item["sha256"] = current
            if current:
                from .materials import inspect_audio

                item["duration"], item["error"] = inspect_audio(path)
            else:
                item["error"] = t("storage.recording_copy_is_missing_replace_the_recording")
            changed = True
        if item.get("stat") != signature:
            item["stat"] = signature
            touched = True
    if changed:
        project["revision"] += 1
    if changed or touched:
        save_project(root, project)
    return changed


# How long a project that could not be upgraded is left alone before it is tried again.
UPGRADE_RETRY_SECONDS = 5.0

UNLOAD_MINUTES = (0, 5, 15, 30)
THEMES = ("system", "light", "dark")


def default_settings() -> dict:
    return {
        "projects": [],
        "theme": "system",
        # The theme colour: "aqua" or "pink" (widgets.ACCENTS).
        "accent": "aqua",
        "reduce_motion": False,
        # Generated speech carries an inaudible SilentCipher mark only when this is on.
        "watermark": False,
        # Where models download from: one of resources.HUB_SOURCES, and the address of the
        # custom one.
        "download_source": "huggingface",
        "download_endpoint": "",
        # Where PyTorch downloads from first: a mirror key of the PyTorch manifest, or "" for
        # the default of the interface language (pytorch_layer.chosen_source).
        "pytorch_source": "",
        # The local HTTP API (off unless switched on) and the port it listens on.
        "api_enabled": False,
        "api_port": 7863,
        "project_root": "projects",
        # The ID and name of every listed project, by its location in "projects": what is
        # known of one whose folder is gone.
        "project_records": {},
        # IDs of projects the user took off the list or does not want to be told about.
        "ignored_projects": [],
        "ui": {},
        "presets": {},
        # The guided tour ran (or was skipped) once; Settings can start it again.
        "tour_done": False,
        # The folder recordings were last imported from, where the next picker opens.
        "recordings_folder": "",
        # The folder last exported to or imported from, where the next file picker opens.
        "files_folder": "",
        "asr": {"main": ASR_DEFAULT_MAIN, "check": ASR_DEFAULT_CHECK},
        # The user's categories of models (model_groups).
        "model_groups": {"groups": [], "members": {}},
        # Whether exported speech is named after the beginning of its line as well.
        "export_line_names": False,
        # The speech model is unloaded after this many idle minutes; 0 keeps it.
        "unload_after_minutes": 0,
    }


def merge_defaults(value, defaults):
    """Fill keys an older settings file lacks; a value of the wrong type takes the default."""
    if not isinstance(value, dict):
        return copy.deepcopy(defaults)
    result = dict(value)
    for key, default in defaults.items():
        if key not in result or not isinstance(result[key], type(default)):
            result[key] = copy.deepcopy(default)
        elif isinstance(default, dict) and default:
            result[key] = merge_defaults(result[key], default)
    return result


def upgrade_module():
    # It builds on this module.
    from . import project_upgrade

    return project_upgrade


class UnconfirmedProject(BusinessError):
    """The project in a folder may be another one than the one looked for."""


class AppStore:
    def __init__(self, root: Path):
        self.root = root.resolve()
        self.root.mkdir(parents=True, exist_ok=True)
        # A notice for the user about this start (a settings file that could not be read).
        self.notice = None
        path = self.root / "settings.json"
        try:
            loaded = read_json(path, {})
            if not isinstance(loaded, dict):
                raise ValueError("settings.json is not an object")
        except (OSError, ValueError) as exc:
            loaded = {}
            backup = path.with_name(
                f"settings.json.corrupt-{datetime.now().strftime('%Y%m%d-%H%M%S')}"
            )
            try:
                os.replace(path, backup)
            except OSError:
                backup = path
            self.notice = t(
                "storage.settings_could_not_be_read",
                p1=fmt(backup, "", -1),
                reason=fmt(exc, "", -1),
            )
        self.settings = merge_defaults(loaded, default_settings())
        if self.settings["theme"] not in THEMES:
            self.settings["theme"] = "system"
        self.settings["projects"] = [
            value for value in self.settings["projects"] if isinstance(value, str) and value
        ]
        # It builds on this module.
        from .model_groups import tidy

        self.settings["model_groups"] = tidy(self.settings["model_groups"])
        if self.settings["unload_after_minutes"] not in UNLOAD_MINUTES:
            self.settings["unload_after_minutes"] = 0
        self.settings["ignored_projects"] = [
            value for value in self.settings["ignored_projects"] if isinstance(value, str)
        ]
        self.saved = self._serialized() if loaded else None
        # Projects a task works on now, which are not upgraded; the server says which.
        self.busy_projects = set
        self.upgrading = threading.Lock()
        self.upgrade_errors: dict[Path, tuple[float, Exception]] = {}

    def _serialized(self) -> str:
        return json.dumps(persist(self.settings), ensure_ascii=False, sort_keys=True)

    def save(self) -> None:
        """Write settings.json, only when something changed since the last write."""
        current = self._serialized()
        if current == self.saved and (self.root / "settings.json").exists():
            return
        write_json(self.root / "settings.json", self.settings)
        self.saved = current

    def portable(self, path: Path | str) -> str:
        """How a location is stored: relative to the data root when inside it, so the whole
        folder can move; absolute otherwise."""
        path = Path(path).absolute()
        try:
            return path.resolve().relative_to(self.root).as_posix()
        except ValueError:
            return str(path)

    def locate(self, value: Path | str, *, must_exist=True) -> Path | None:
        """Resolve a stored location. Relative values are under the data root. An absolute
        value that no longer exists (the data folder moved) is re-based onto the current data
        root by its trailing components before it is given up."""
        path = Path(value)
        if not path.is_absolute():
            path = self.root / path
            if path.exists():
                return path
            return upgrade_module().moved_recording(path) or (None if must_exist else path)
        if path.exists():
            return path
        if moved := upgrade_module().moved_recording(path):
            return moved
        parts = path.parts[1:]
        for count in range(min(len(parts), 3), 0, -1):
            candidate = self.root.joinpath(*parts[-count:])
            if candidate.exists():
                return candidate
        return None if must_exist else path

    def project_root(self) -> Path:
        """Where new and imported projects are created."""
        value = self.settings.get("project_root") or "projects"
        located = self.locate(value)
        if located is not None:
            return located
        path = self.locate(value, must_exist=False)
        # A drive that is gone (a removed USB disk) falls back to the default location.
        return path if Path(path.anchor).exists() else self.root / "projects"

    def _open(self, root: Path) -> dict:
        """The project in root, upgraded first when an earlier version wrote it. An upgrade
        that failed is tried again after a while, not on every look at the list."""
        try:
            return load_project(root)
        except BusinessError:
            if not upgrade_module().needs_upgrade(root):
                raise
        key = root.resolve()
        # Asked before the lock is taken: the answer waits for a lock of its own.
        busy = key in {Path(value).resolve() for value in self.busy_projects()}
        with self.upgrading:
            failed, error = self.upgrade_errors.get(key, (None, None))
            if failed is not None and time.monotonic() - failed < UPGRADE_RETRY_SECONDS:
                raise error
            try:
                if busy:
                    raise BusinessError(t("storage.a_project_task_is_running_wait_for"))
                upgrade_module().upgrade_project(root)
            except (OSError, ValueError) as exc:
                self.upgrade_errors[key] = (time.monotonic(), exc)
                raise
            self.upgrade_errors.pop(key, None)
        return load_project(root)

    def register(self, root: Path) -> dict:
        project = self._open(root)
        resolved = root.resolve()
        kept = []
        # A migrated project retains its business ID and replaces its old location.
        for previous in self.settings["projects"]:
            location = self.locate(previous)
            if location is None:
                if self._record(previous).get("id") == project["id"]:
                    continue
            else:
                if location.resolve() == resolved:
                    continue
                try:
                    if read_project(location)["id"] == project["id"]:
                        continue
                except (OSError, ValueError):
                    pass
            kept.append(previous)
        stored = self.portable(resolved)
        self.settings["projects"] = [stored, *kept]
        self._remember(stored, project)
        self.settings["ignored_projects"] = [
            value for value in self.settings["ignored_projects"] if value != project["id"]
        ]
        self.save()
        return project

    def _record(self, stored: str) -> dict:
        value = self.settings["project_records"].get(stored)
        return value if isinstance(value, dict) else {}

    def _remember(self, stored: str, project: dict) -> bool:
        """Keep what is known of the project at a listed location; whether that is news."""
        record = {"id": project["id"], "name": project["name"]}
        records = self.settings["project_records"]
        listed = set(self.settings["projects"])
        if records.get(stored) == record and set(records) <= listed:
            return False
        self.settings["project_records"] = {
            **{key: value for key, value in records.items() if key in listed},
            stored: record,
        }
        return True

    def ignore_projects(self, ids) -> None:
        """Do not offer these projects to be listed again."""
        known = self.settings["ignored_projects"]
        self.settings["ignored_projects"] = list(dict.fromkeys([*known, *ids]))
        self.save()

    def unavailable_projects(self) -> list[dict]:
        """Listed projects that cannot be opened: their folder is gone or moved ("missing"), or
        it is there and cannot be read ("unreadable", with the error)."""
        found = []
        for value in self.settings["projects"]:
            location = self.locate(value)
            record = self._record(value)
            entry = {
                "location": value,
                "root": str(location or self.locate(value, must_exist=False)),
                "id": record.get("id"),
                "name": record.get("name") or Path(value).name,
                "reason": "missing",
                "error": None,
            }
            if location is None or not (location / "project.json").is_file():
                found.append(entry)
                continue
            try:
                self._open(location)
            except (OSError, ValueError) as exc:
                found.append({**entry, "reason": "unreadable", "error": error_message(exc)})
        return found

    def relocate(self, stored: str, folder: Path, *, confirmed=False) -> dict:
        """Point a listed project at the folder it was moved to, which must hold the same
        project. An entry of a version that did not note the ID only has a name to go by: under
        another one the user must have `confirmed` it (UnconfirmedProject)."""
        if stored not in self.settings["projects"]:
            raise BusinessError(t("storage.project_not_listed"))
        project = read_project(folder)
        expected = self._record(stored).get("id")
        if expected and project["id"] != expected:
            raise BusinessError(
                t("storage.another_project_in_folder", name=fmt(project["name"], "", -1))
            )
        if not expected and not confirmed:
            name = self._record(stored).get("name")
            folder_was = Path(stored).name
            # Folders are named after the project, or after its ID by early versions.
            if project["name"] != name and folder_was not in {
                project["name"],
                folder_name(project["name"]),
                project["id"],
            }:
                raise UnconfirmedProject(
                    t(
                        "storage.project_name_differs",
                        name=fmt(project["name"], "", -1),
                        expected=fmt(name or folder_was, "", -1),
                    )
                )
        self.settings["projects"] = [v for v in self.settings["projects"] if v != stored]
        return self.register(folder)

    def drop(self, stored: str) -> None:
        """Take a project that cannot be opened off the list; nothing on disk is touched."""
        record = self._record(stored)
        self.settings["projects"] = [v for v in self.settings["projects"] if v != stored]
        if record.get("id"):
            self.ignore_projects([record["id"]])
        self.save()

    def unlisted_projects(self) -> list[dict]:
        """Projects in the project folder that are not on the list and that the user has not
        said no to."""
        listed, known = set(), set(self.settings["ignored_projects"])
        for root, project in self.projects():
            listed.add(root)
            known.add(project["id"])
        for value in self.settings["projects"]:
            if location := self.locate(value):
                listed.add(location.resolve())
        found = []
        for path in sorted(self.project_root().glob("*/project.json")):
            root = path.parent.resolve()
            if root in listed:
                continue
            try:
                project = read_project(root)
            except (OSError, ValueError):
                continue
            entry = {"id": project["id"], "name": project["name"], "root": str(root)}
            if entry["id"] not in known:
                known.add(entry["id"])
                found.append(entry)
        return found

    def forget(self, root: Path) -> None:
        """Take a project off the list; its folder is left as it is."""
        resolved = root.resolve()
        try:
            self.ignore_projects([read_project(root)["id"]])
        except (OSError, ValueError):
            pass
        self.settings["projects"] = [
            value
            for value in self.settings["projects"]
            if (location := self.locate(value, must_exist=False)) is None
            or location.resolve() != resolved
        ]
        self.save()

    def project_ids(self) -> set[str]:
        return {project["id"] for _root, project in self.projects()}

    def projects(self):
        entries = self.settings["projects"]
        news = False
        for index, value in enumerate(list(entries)):
            location = self.locate(value)
            if location is None:
                continue
            try:
                project = self._open(location)
            except (OSError, ValueError):
                continue
            portable = self.portable(location)
            if portable != value and index < len(entries) and entries[index] == value:
                entries[index] = portable
            news |= self._remember(portable, project)
            yield location.resolve(), project
        if news:
            self.save()

    def runs(self, only=None):
        for root, project in self.projects():
            if only and root != only:
                continue
            for path in sorted((root / "runs").glob("*/run.json"), reverse=True):
                try:
                    run = read_json(path)
                except (OSError, ValueError):
                    continue
                if run_is_sound(run):
                    yield root, project, path.parent, run

    def history(self):
        entries = []
        for path in (self.root / "generations").glob("*/generation.json"):
            try:
                entries.append(self.history_entry(path))
            except (OSError, ValueError, AttributeError):
                continue
        return sorted(entries, key=lambda value: str(value["created"]), reverse=True)

    def delete_history(self, entry_id: str) -> None:
        """Remove one generation (its record and audio) from disk."""
        generations = self.root / "generations"
        directory = removable(generations, entry_id)
        if directory.is_dir():
            remove_tree(generations, directory)

    @staticmethod
    def resolve_audio(record_path: Path, value) -> str:
        """A record's audio: relative to its folder, or absolute (older records); an absolute
        path from before the data folder moved is found again next to the record."""
        if not value:
            return str(record_path.parent / "audio.wav")
        path = Path(value)
        if not path.is_absolute():
            return str(record_path.parent / path)
        if not path.exists() and (record_path.parent / path.name).exists():
            return str(record_path.parent / path.name)
        return str(path)

    def history_entry(self, path):
        entry = read_json(path)
        if not isinstance(entry, dict):
            raise ValueError("generation record is not an object")
        # The folder name is the record's identity; deleting goes by it, never by content.
        entry["id"] = path.parent.name
        entry["audio"] = self.resolve_audio(path, entry.get("audio"))
        if isinstance(entry.get("candidates"), list):
            entry["candidates"] = [
                self.resolve_audio(path, name) for name in entry["candidates"] if name
            ]
        entry.setdefault("created", "")
        entry.setdefault("duration", 0)
        request = entry.get("request")
        if not isinstance(request, dict):
            request = entry["request"] = {}
        request.setdefault("text", "")
        if request.get("ref_wavs"):
            request["ref_wavs"] = [
                str(self.locate(item) or item) for item in request["ref_wavs"] if item
            ]
        if not entry.get("lora_model_id") and not request.get("lora_adapter"):
            entry["lora_model"] = ""
        entry.setdefault("lora_model", "")
        return entry
