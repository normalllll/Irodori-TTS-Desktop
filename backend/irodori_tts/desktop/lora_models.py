"""The LoRA models Generate can speak with, and the samples that let a user hear them."""

from __future__ import annotations

from pathlib import Path

from irodori_tts.desktop.messages import BusinessError, t

from . import base_models
from .generation_request import preview_request
from .storage import AppStore, load_project, read_json, stamp, write_json
from .training import complete_checkpoint

# What a training sample and a model sample say: the same line, so they compare.
SAMPLE_TEXT = "こんにちは。今日はとてもいい天気ですね。ゆっくりお話ししましょう。"
MODEL_SAMPLE_TEXT = "こんにちは。今日はとてもいい天気ですね。"


def run_models(store: AppStore) -> dict:
    """Training runs with a complete checkpoint (their latest), by run id."""
    result = {}
    for root, project, run_root, run in store.runs():
        if not run.get("checkpoint"):
            continue
        adapter = root / run["checkpoint"]
        if not complete_checkpoint(adapter):
            continue
        result[run["id"]] = {
            "id": run["id"],
            "source": "trained",
            "base": run.get("base"),
            "name": run["name"],
            "adapter": str(adapter),
            "project_id": project.get("id"),
            "project_name": project["name"],
            "project_root": str(root),
            "run_root": str(run_root),
            # Where the model keeps what belongs to it, such as its inference settings.
            "folder": str(run_root),
            # A trained model shows its project's picture.
            "avatar_folder": str(root),
            "step": run["step"],
            "metadata": str(run_root / "run.json"),
            "created": run["created"],
            "preview": str(run_root / run["preview"]) if run.get("preview") else None,
            "preview_status": run.get("preview_status"),
            "preview_error": run.get("preview_error", ""),
            "state": "completed" if run["status"] == "completed" else "intermediate",
        }
    return result


def imported_models(store: AppStore) -> dict:
    """The LoRA models with a folder of their own: imported packages and checkpoints saved apart."""
    result = {}
    for path in sorted((store.root / "lora_models").glob("*/lora_model.json")):
        try:
            lora_model = read_json(path)
        except (OSError, ValueError):
            continue
        if isinstance(lora_model, dict) and lora_model.get("registered", True):
            sample = path.parent / lora_model["preview"] if lora_model.get("preview") else None
            result[path.parent.name] = {
                **lora_model,
                "id": path.parent.name,
                "source": "imported",
                "name": lora_model.get("name") or path.parent.name,
                "step": lora_model.get("step"),
                "adapter": str(path.parent),
                "folder": str(path.parent),
                "avatar_folder": str(path.parent),
                "project_name": lora_model.get("project_name"),
                "metadata": str(path),
                "created": lora_model.get("created", ""),
                "preview": str(sample) if sample else None,
                "state": "available",
            }
    return result


def lora_model_entries(store: AppStore, bases: list) -> dict:
    """Every model Generate can speak with: each training run with a complete checkpoint,
    then the imported models. Each names the installed base it runs on ("base_id", None when
    none has its architecture) and why not ("base_problem")."""
    entries = {**run_models(store), **imported_models(store)}
    for entry in entries.values():
        entry.update(base_models.lora_base(entry.get("base"), bases))
    return entries


def preview_reference(root: Path) -> str | None:
    """A clean included recording of the project's speaker, closest to 7.5 s: training
    conditions on a same-speaker reference, so samples should too. None without one."""
    try:
        materials = load_project(root)["materials"]
    except (OSError, ValueError, KeyError):
        return None
    best = None
    for item in materials:
        duration = item.get("duration") or 0
        if not item.get("included") or item.get("error") or not 3 <= duration <= 12:
            continue
        path = root / item["path"]
        if path.is_file() and (best is None or abs(duration - 7.5) < best[0]):
            best = (abs(duration - 7.5), path)
    return str(best[1]) if best else None


def preview_voice_caption(root: Path) -> str | None:
    try:
        captions = load_project(root).get("voice_captions") or []
    except (OSError, ValueError):
        return None
    return next((caption for caption in captions if isinstance(caption, str) and caption), None)


def training_preview_payload(root: Path, run_root: Path, bases: list, checkpoint=None) -> dict:
    """The `preview` payload of a sample of a training run, from `checkpoint` (its latest
    saved one when None)."""
    run = read_json(run_root / "run.json")
    base = base_models.lora_base(run.get("base"), bases)
    if base["base_id"] is None:
        raise BusinessError(base["base_problem"])
    if checkpoint is None:
        if not run.get("checkpoint"):
            raise BusinessError(t("page_models.select_a_complete_checkpoint"))
        checkpoint = root / run["checkpoint"]
    request = preview_request(
        str(checkpoint),
        SAMPLE_TEXT,
        reference=preview_reference(root),
        voice_caption=preview_voice_caption(root),
    )
    return {
        "kind": "preview",
        "project": str(root),
        "run": str(run_root),
        "lora_model": run["name"],
        "lora_model_id": run["id"],
        "base": base["base_id"],
        "output": str(run_root / "samples" / stamp()),
        "request": request,
    }


def model_sample_payload(lora_model: dict, bases: list) -> dict:
    """A new sample for a model without a training run, kept in the model's own folder."""
    base = base_models.lora_base(lora_model.get("base"), bases)
    if base["base_id"] is None:
        raise BusinessError(base["base_problem"])
    caption = next(
        (value for value in lora_model.get("voice_captions") or [] if isinstance(value, str)), None
    )
    return {
        "kind": "generate",
        "lora_model": lora_model["name"],
        "lora_model_id": lora_model["id"],
        "base": base["base_id"],
        "output": str(Path(lora_model["adapter"]) / "samples" / stamp()),
        "request": preview_request(lora_model["adapter"], MODEL_SAMPLE_TEXT, voice_caption=caption),
    }


def model_sample_finished(store: AppStore, task: dict) -> bool:
    """Record a finished sample of a model in its lora_model.json; True if it was one."""
    audio = Path((task.get("result") or {}).get("audio") or "")
    lora_models = (store.root / "lora_models").resolve()
    try:
        relative = audio.resolve().relative_to(lora_models)
    except (ValueError, OSError):
        return False
    if not relative.parts:
        return False
    folder = lora_models / relative.parts[0]
    record = read_json(folder / "lora_model.json")
    if isinstance(record, dict):
        record["preview"] = audio.resolve().relative_to(folder).as_posix()
        write_json(folder / "lora_model.json", record)
    return True
