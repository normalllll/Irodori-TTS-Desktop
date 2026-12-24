"""Bring a project folder written by an earlier version to the current layout.

Version 1 kept recordings as `source/<id>.<ext>`, the training data in `initialized/` and its
caches in `temp/cache/`. Version 2 has `recordings/<file name>.<ext>`, `preprocessed/` and
`cache/`.

Files are only ever renamed inside the project, following a plan written down first, and
project.json is replaced last: until then the project counts as version 1, and doing it all
again carries on where an interrupted attempt stopped. The project.json of before stays beside
it as `project.v1.json`.

There is no way back in the app. An earlier version does not open an upgraded project, not even
with `project.v1.json` in place of project.json: that one names the files where they were. Whoever
may want to go back copies the project's folder before the upgrade."""

from __future__ import annotations

import os
import shutil
from pathlib import Path

from irodori_tts.desktop.messages import BusinessError, fmt, t

from . import PROJECT_VERSION
from .file_names import recording_path
from .latent_cache import SHORT, LatentCache
from .storage import (
    CACHE,
    PREPROCESSED,
    RECORDINGS,
    free_folder,
    project_lock,
    read_json,
    read_project,
    save_project,
    within,
    write_json,
)

OLD_VERSION = 1
BACKUP = "project.v1.json"
OLD_RECORDINGS, OLD_PREPROCESSED, OLD_CACHE = "source", "initialized", "temp/cache"
# {path below the project before: path after}, for every recording; there while the files move.
# Not in temp/, which people empty by hand.
PLAN = "upgrade-plan.json"


def needs_upgrade(root: Path) -> bool:
    return read_project(root)["format_version"] == OLD_VERSION


def upgrade_project(root: Path) -> None:
    """Upgrade the project in root when it is of an earlier version. Raises BusinessError,
    leaving the project to be tried again, when it is in use or a file cannot be moved."""
    if not needs_upgrade(root):
        return
    with project_lock(root):
        if not needs_upgrade(root):
            return
        if not os.access(root / "project.json", os.W_OK):
            # It is what the upgrade writes last: nothing is moved that would wait for it.
            raise BusinessError(t("storage.project_file_read_only"))
        try:
            _upgrade(root)
        except OSError as exc:
            raise BusinessError(
                t(
                    "storage.project_upgrade_failed",
                    file=fmt(Path(exc.filename).name if exc.filename else root.name, "", -1),
                    reason=fmt(exc.strerror or exc, "", -1),
                )
            ) from exc


def _upgrade(root: Path) -> None:
    backup = root / BACKUP
    if not backup.exists():
        temporary = root / f".{BACKUP}.tmp"
        shutil.copyfile(root / "project.json", temporary)
        temporary.replace(backup)
    project = read_project(root)
    plan = _plan(root, project)
    _move_recordings(root, plan)
    _move_preprocessed(root)
    _move_caches(root)
    for item in project["materials"]:
        item["path"] = plan.get(item["path"], item["path"])
    project["format_version"] = PROJECT_VERSION
    save_project(root, project)
    # The project is upgraded; what is left over does not matter to it.
    try:
        (root / PLAN).unlink(missing_ok=True)
        (root / OLD_RECORDINGS).rmdir()
    except OSError:
        # Files the project does not know stay where they are.
        pass


def _plan(root: Path, project: dict) -> dict[str, str]:
    """Where every recording goes: under its own name, a number after a name that is taken. A
    plan an interrupted attempt left is kept, with the recordings it does not have yet."""
    path = root / PLAN
    try:
        plan = read_json(path, {}) or {}
    except ValueError:
        plan = {}
    folder = root / RECORDINGS
    folder.mkdir(exist_ok=True)
    taken = {Path(value).name for value in plan.values()}
    known = len(plan)
    for item in project["materials"]:
        old = item["path"]
        if old in plan or not old.startswith(f"{OLD_RECORDINGS}/"):
            continue
        within(root, old)
        new = recording_path(folder, item.get("file_name") or old, Path(old).suffix, taken)
        taken.add(new.name)
        plan[old] = f"{RECORDINGS}/{new.name}"
    if len(plan) != known:
        write_json(path, plan)
    return plan


def _move_recordings(root: Path, plan: dict[str, str]) -> None:
    for old, new in plan.items():
        source, target = within(root, old), within(root, new)
        if not source.is_file():
            continue
        if target.exists():
            # Something took the name since the plan was made.
            taken = {Path(value).name for value in plan.values()}
            target = recording_path(root / RECORDINGS, target.name, target.suffix, taken)
            plan[old] = f"{RECORDINGS}/{target.name}"
            write_json(root / PLAN, plan)
        source.rename(target)


def _move_preprocessed(root: Path) -> None:
    source, target = root / OLD_PREPROCESSED, root / PREPROCESSED
    if not source.is_dir():
        return
    if target.exists():
        target.rename(free_folder(root, PREPROCESSED))
    source.rename(target)


def _move_caches(root: Path) -> None:
    source = root / OLD_CACHE
    if not source.is_dir():
        return
    latents = source / "latents"
    if latents.is_dir():
        for folder in latents.iterdir():
            cache = LatentCache(root, folder.name) if len(folder.name) == 40 else None
            for path in folder.iterdir() if folder.is_dir() and cache else ():
                if path.suffix == ".pt" and len(path.stem) == 64:
                    if cache.find(path.stem) is None and cache.known.get(path.stem[:SHORT]) in {
                        None,
                        path.stem,
                    }:
                        cache.keep(path.stem, path, move=True)
        shutil.rmtree(latents)
    target = root / CACHE
    target.mkdir(exist_ok=True)
    for path in source.iterdir():
        if (target / path.name).exists():
            # Drawn again since an interrupted attempt; the older one is only a cache.
            shutil.rmtree(path) if path.is_dir() else path.unlink()
        else:
            path.rename(target / path.name)
    source.rmdir()


def moved_recording(path: Path) -> Path | None:
    """Where a recording is now that something written before the upgrade (a sample's record, a
    task's request) names by its old path; None for any other path."""
    if path.parent.name != OLD_RECORDINGS:
        return None
    root = path.parent.parent
    try:
        materials = read_project(root)["materials"]
    except (OSError, ValueError):
        return None
    for item in materials:
        if item["id"] == path.stem:
            found = root / item["path"]
            return found if found.is_file() else None
    return None
