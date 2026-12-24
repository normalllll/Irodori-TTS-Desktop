"""Turns a data folder that an earlier version wrote into the current one: what is called a
LoRA model now was called a voice. The rest of the app knows the current names only.

- settings.json: "voice_groups" is "model_groups".
- voices/<ID>/voice.json is lora_models/<ID>/lora_model.json.
- generations and tasks: "voice_id" and "voice" are "lora_model_id" and "lora_model", and paths
  into voices/ lead into lora_models/.

Every file that is rewritten is first copied to BACKUP, at its path in the data folder. Each step
finds what is left to do by itself, so an upgrade that was interrupted, or that met a file another
program held open, goes on at the next start. STATE is written once nothing is left.

To go back to an earlier version: close the app, rename lora_models to voices, copy the contents of
BACKUP over the data folder and delete STATE. That does not bring projects back: they are
upgraded on their own (project_upgrade.py), and an earlier version does not open an upgraded one.
Only a copy of the data folder, and of the projects kept elsewhere, made before the upgrade does."""

from __future__ import annotations

import json
import os
import re
import shutil
from pathlib import Path

from .storage import free_folder, identity, write_json

DATA_VERSION = 2
STATE = "data.json"
BACKUP = "backup-data-v1"
OLD_FOLDER, FOLDER = "voices", "lora_models"
OLD_RECORD, RECORD = "voice.json", "lora_model.json"


def upgrade_data(root: Path) -> int:
    """Upgrade the data folder where that is still to be done. Returns how many files could not
    be converted; they are tried again at the next start."""
    try:
        state = _read(root / STATE)
    except OSError:
        state = None
    version = state.get("version") if isinstance(state, dict) else None
    # The folder is back when an earlier version ran on this data in between.
    if version == DATA_VERSION and not (root / OLD_FOLDER).is_dir():
        return 0
    failed = _settings(root)
    ids = {
        path.name
        for name in (OLD_FOLDER, FOLDER)
        for path in (root / name).glob("*")
        if path.is_dir()
    }
    moved = _moved_paths(ids)
    failed += _lora_models(root, moved)
    for pattern in ("generations/*/generation.json", "tasks/*/task.json", "tasks/*/request.json"):
        for path in root.glob(pattern):
            failed += _convert(root, path, moved)
    if not failed:
        write_json(root / STATE, {"version": DATA_VERSION})
    return failed


def _settings(root: Path) -> int:
    path = root / "settings.json"
    try:
        settings = _read(path)
    except OSError:
        return 1
    if not isinstance(settings, dict) or "voice_groups" not in settings:
        return 0
    groups = settings.pop("voice_groups")
    settings.setdefault("model_groups", groups)
    return _replace(root, path, settings)


def _lora_models(root: Path, moved) -> int:
    source, target = root / OLD_FOLDER, root / FOLDER
    if not source.is_dir():
        return 0
    failed = 0
    for path in sorted(source.iterdir()):
        try:
            if (old := path / OLD_RECORD).is_file():
                _backup(root, old)
                record = _read(old)
                if record is None:
                    # Unreadable as it is: it keeps its content under the new name.
                    shutil.copyfile(old, path / RECORD)
                else:
                    write_json(path / RECORD, _renamed(record, moved))
                old.unlink()
            for sample in path.glob("samples/*/generation.json"):
                failed += _convert(root, sample, moved)
            target.mkdir(exist_ok=True)
            os.rename(path, free_folder(target, path.name))
        except OSError:
            failed += 1
    try:
        source.rmdir()
    except OSError:
        failed += not failed
    return failed


def _convert(root: Path, path: Path, moved) -> int:
    try:
        value = _read(path)
    except OSError:
        return 1
    renamed = _renamed(value, moved)
    return 0 if renamed == value else _replace(root, path, renamed)


def _replace(root: Path, path: Path, value) -> int:
    try:
        _backup(root, path)
        write_json(path, value)
    except OSError:
        return 1
    return 0


def _backup(root: Path, path: Path) -> None:
    copy = root / BACKUP / path.relative_to(root)
    if copy.exists():
        return
    copy.parent.mkdir(parents=True, exist_ok=True)
    temporary = copy.with_name(f".{identity()[:8]}.tmp")
    try:
        shutil.copy2(path, temporary)
        os.replace(temporary, copy)
    finally:
        temporary.unlink(missing_ok=True)


def _read(path: Path):
    """The file as written, None when it is missing or no JSON."""
    try:
        return json.loads(path.read_text(encoding="utf-8"))
    except (FileNotFoundError, ValueError):
        return None


def _moved_paths(ids: set[str]):
    """Points a path into the folder of one of these LoRA models at where it is now."""
    if not ids:
        return lambda text: text
    names = "|".join(re.escape(name) for name in sorted(ids, key=len, reverse=True))
    pattern = re.compile(rf"(^|[\\/]){OLD_FOLDER}([\\/]+)(?=(?:{names})(?:[\\/]|$))")
    return lambda text: pattern.sub(rf"\g<1>{FOLDER}\g<2>", text)


def _renamed(value, moved):
    if isinstance(value, list):
        return [_renamed(item, moved) for item in value]
    if isinstance(value, str):
        return moved(value)
    if not isinstance(value, dict):
        return value
    result = {}
    for key, item in value.items():
        if key == "voice_id":
            key = "lora_model_id"
        elif key == "voice" and ("voice_id" in value or "request" in value):
            key = "lora_model"
        result[key] = _renamed(item, moved)
    return result
