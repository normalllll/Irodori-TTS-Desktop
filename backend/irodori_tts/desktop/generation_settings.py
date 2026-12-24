"""Each LoRA model's saved generation settings and the reference recordings they point at.

The base model keeps its settings in the data folder; a trained or imported LoRA model in its
own folder, so they travel with an exported model."""

from __future__ import annotations

import shutil
from pathlib import Path

from irodori_tts.desktop.messages import BusinessError, fmt, t

from .generation_request import NUMBER_DEFAULTS, number
from .storage import AppStore, digest, identity, read_json, write_json

SETTINGS_FILE = "inference_settings.json"
FORMAT_VERSION = 1
AUDIO_SUFFIXES = {".wav", ".flac", ".mp3", ".ogg", ".aiff", ".aif"}


def inspect_audio(path: Path):
    """(seconds, error) of a reference clip from its header only, so a long file is never
    decoded (only its first 120 seconds are used anyway)."""
    import soundfile as sf

    try:
        info = sf.info(str(path))
        duration = info.frames / info.samplerate if info.samplerate else 0
    except Exception as exc:
        return 0, t("materials.cannot_read_the_recording_replace_it", p1=fmt(exc, "", -1))
    if duration < 0.3:
        return duration, t("materials.recording_is_shorter_than_0_3_seconds")
    return duration, ""


def reference_duration(path: Path) -> float:
    duration, error = inspect_audio(path)
    if error:
        raise BusinessError(error)
    return duration


def add_reference(store: AppStore, source: Path) -> dict:
    """Copy a reference recording into the data folder (once per content) and describe it."""
    source = Path(source)
    if source.suffix.lower() not in AUDIO_SUFFIXES or not source.is_file():
        raise BusinessError(t("page_generate.audio_wav_flac_mp3_ogg_aiff"))
    duration = reference_duration(source)
    directory = store.root / "references"
    directory.mkdir(exist_ok=True)
    destination = directory / (digest(source) + source.suffix.lower())
    if not destination.exists():
        shutil.copyfile(source, destination)
    return {
        "id": identity(),
        "path": str(destination),
        "name": source.name,
        "duration": duration,
    }


def settings_path(store: AppStore, lora_model: dict | None) -> Path | None:
    """Where a LoRA model keeps its settings: None for one without a folder of its own."""
    if lora_model is None:
        return store.root / SETTINGS_FILE
    return Path(lora_model["folder"]) / SETTINGS_FILE if lora_model.get("folder") else None


def located_references(store: AppStore, items) -> list[dict]:
    """Saved references with their current location: a data folder that moved still finds
    its reference copies."""
    references = []
    for item in items if isinstance(items, list) else []:
        if isinstance(item, dict) and item.get("path"):
            located = store.locate(item["path"])
            references.append(
                {
                    **item,
                    "id": item.get("id") or identity(),
                    "path": str(located or item["path"]),
                    "name": item.get("name") or Path(item["path"]).name,
                    "duration": item.get("duration") or 0,
                    "missing": located is None,
                }
            )
    return references


def normalized(store: AppStore, values) -> dict:
    """A LoRA model's settings with every field present: anything missing or malformed takes its
    default, and the references are located."""
    values = values if isinstance(values, dict) else {}
    result = {
        "voice_caption": values.get("voice_caption")
        if isinstance(values.get("voice_caption"), str)
        else "",
        "style_caption": values.get("style_caption")
        if isinstance(values.get("style_caption"), str)
        else "",
        "references": located_references(store, values.get("references", [])),
        "trim_tail": values.get("trim_tail", True) is not False,
    }
    for name, default in NUMBER_DEFAULTS.items():
        result[name] = number(values.get(name, default), default)
    return result


def saved_parameters(store: AppStore, lora_model: dict | None) -> dict | None:
    """The LoRA model's saved settings as written, None when it has none."""
    path = settings_path(store, lora_model)
    if path is None or not path.is_file():
        return None
    try:
        value = read_json(path)
    except (OSError, ValueError):
        return None
    return value if isinstance(value, dict) else None


def load_parameters(store: AppStore, lora_model: dict | None) -> dict:
    return normalized(store, saved_parameters(store, lora_model))


def save_parameters(store: AppStore, lora_model: dict | None, values: dict) -> dict:
    """Write the LoRA model's settings; references are kept relative to the data folder when they
    are inside it, so the folder can move."""
    path = settings_path(store, lora_model)
    if path is None or not path.parent.is_dir():
        raise BusinessError(t("api.unknown_lora_model", id=str((lora_model or {}).get("id"))))
    settings = normalized(store, values)
    stored = {
        "format_version": FORMAT_VERSION,
        **settings,
        "references": [
            {
                "name": item.get("name"),
                "path": store.portable(item["path"]),
                "duration": item.get("duration") or 0,
            }
            for item in settings["references"]
        ],
    }
    write_json(path, stored)
    return settings
