"""The routes scripts and AI clients use; also served without a token on 127.0.0.1:7863 while
the local API setting is on. There, messages are English text."""

from __future__ import annotations

import re
from typing import Annotated

from fastapi import APIRouter, Request
from fastapi.responses import FileResponse
from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictFloat, StrictInt, StrictStr

from irodori_tts.api_changes import API_VERSION, RENAMED_PARAMETERS, RENAMED_PATHS, renamed
from irodori_tts.desktop import APP_VERSION, MAX_CLIP_SECONDS, batch_input, model_files
from irodori_tts.desktop.generation_request import (
    NUMBER_DEFAULTS,
    build_request,
    check_ready,
    check_text,
    fast_steps,
    resolve_base,
    resolve_model,
    task_payload,
)
from irodori_tts.desktop.generation_settings import saved_parameters
from irodori_tts.desktop.messages import t
from irodori_tts.desktop.storage import stamp

from ..common import State, TaskStarted, text_of
from ..errors import ApiError
from ..state import ServerState
from ..tasks import ACTIVE

router = APIRouter(tags=["external"])
# Only the external app has these: under /v1/lora-models the app's own API lists the same models
# with everything the pages show, and it never had the old paths.
external_only = APIRouter(tags=["external"])
RECORD_ID = r"[A-Za-z0-9_-]+"

Number = StrictInt | StrictFloat


class TaskSummary(BaseModel):
    id: str
    kind: str
    status: str
    step: int | float
    total: int | float
    progress: float
    message: str | dict


class StatusResponse(BaseModel):
    app: str
    version: str
    # Clients refuse to work with another version than theirs.
    api_version: int
    ready: bool
    busy: bool
    speech_ready: bool
    task: TaskSummary | None


class LoraModelSummary(BaseModel):
    id: str
    name: str
    # The project it was trained in, which tells two of the same name apart.
    project_name: str | None
    step: int | None
    # The base model it runs on, None when none that fits is installed.
    base_id: str | None
    base_name: str | None
    ready: bool


class LoraModelsResponse(BaseModel):
    lora_models: list[LoraModelSummary]


class BaseModelSummary(BaseModel):
    id: str
    name: str
    # The one that speaks without a LoRA model, as chosen in the app's settings.
    selected: bool


class BaseModelsResponse(BaseModel):
    base_models: list[BaseModelSummary]


class GenerationOverrides(BaseModel):
    """Values over the LoRA model's (or the base model's) saved generation settings; null fields
    keep the saved ones. Any other field is refused: a misspelled one would change nothing."""

    model_config = ConfigDict(extra="forbid")

    lora_model_id: StrictStr | None = None
    voice_caption: StrictStr | None = None
    style_caption: StrictStr | None = None
    seed: Annotated[StrictInt, Field(ge=-1, le=2147483647)] | None = None
    steps: Annotated[StrictInt, Field(ge=1, le=200)] | None = None
    num_steps: Annotated[StrictInt, Field(ge=1, le=200)] | None = None
    num_candidates: Annotated[StrictInt, Field(ge=1, le=4)] | None = None
    seconds: Annotated[Number, Field(ge=0, le=MAX_CLIP_SECONDS, allow_inf_nan=False)] | None = None
    duration_scale: Annotated[Number, Field(ge=0.3, le=3, allow_inf_nan=False)] | None = None
    cfg_text: Annotated[Number, Field(ge=0, le=15, allow_inf_nan=False)] | None = None
    cfg_voice: Annotated[Number, Field(ge=0, le=15, allow_inf_nan=False)] | None = None
    cfg_style: Annotated[Number, Field(ge=0, le=15, allow_inf_nan=False)] | None = None
    cfg_tag: Annotated[Number, Field(ge=0, le=15, allow_inf_nan=False)] | None = None
    cfg_speaker: Annotated[Number, Field(ge=0, le=15, allow_inf_nan=False)] | None = None
    speaker_strength: Annotated[Number, Field(ge=1, le=1.5, allow_inf_nan=False)] | None = None
    trim_tail: StrictBool | None = None


class GenerateRequest(GenerationOverrides):
    text: StrictStr


class BatchItemInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    text: StrictStr
    voice_caption: StrictStr | None = None
    style_caption: StrictStr | None = None
    file_name: StrictStr | None = None


class BatchRequest(GenerationOverrides):
    items: Annotated[list[StrictStr | BatchItemInput], Field(min_length=1)]


class RecordSummary(BaseModel):
    id: str
    text: str
    duration: float | None = None
    seed: int | None = None
    sample_rate: int | None = None
    audio_url: str
    batch: dict | None = None


class TaskResponse(TaskSummary):
    records: list[RecordSummary] | None = None


def task_summary(request: Request, task: dict) -> dict:
    total = task.get("total") or 0
    step = task.get("step") or 0
    return {
        "id": task["id"],
        "kind": task["kind"],
        "status": str(task["status"]),
        "step": step,
        "total": total,
        "progress": round(min(step / total, 1.0), 3) if total else 0.0,
        "message": text_of(request, task.get("message", "")),
    }


def record_summary(record: dict) -> dict:
    summary = {
        "id": record["id"],
        "text": (record.get("request") or {}).get("text", ""),
        "duration": record.get("duration"),
        "seed": record.get("seed"),
        "sample_rate": record.get("sample_rate"),
        "audio_url": f"/v1/audio/{record['id']}",
    }
    if record.get("batch"):
        summary["batch"] = record["batch"]
    return summary


@router.get("/v1/status", response_model=StatusResponse)
def status(state: State, request: Request):
    tasks = state.tasks
    with tasks.lock:
        current = tasks.current if tasks.busy else None
        summary = task_summary(request, current) if current else None
        busy = tasks.busy
    ready = model_files.speech_ready(state.resource_root)
    return {
        "app": "Irodori TTS Desktop",
        "version": APP_VERSION,
        "api_version": API_VERSION,
        "ready": True,
        "busy": busy,
        "speech_ready": ready,
        "task": summary,
    }


@external_only.get("/v1/lora-models", response_model=LoraModelsResponse)
def lora_models(state: State):
    """The trained and imported LoRA models. Base models are under /v1/base-models."""
    return {
        "lora_models": [
            {
                "id": key,
                "name": model["name"],
                "project_name": model.get("project_name"),
                "step": model["step"] if isinstance(model.get("step"), int) else None,
                "base_id": model.get("base_id"),
                "base_name": model.get("base_name"),
                "ready": model.get("base_id") is not None,
            }
            for key, model in state.lora_model_entries().items()
        ]
    }


@external_only.get("/v1/base-models", response_model=BaseModelsResponse)
def base_models(state: State):
    """The installed base models; the selected one speaks when no LoRA model is given."""
    bases = state.bases()
    selected = resolve_base(None, bases, state.store.settings.get("generation_base"))
    return {
        "base_models": [
            {"id": base.id, "name": base.name, "selected": base.id == selected} for base in bases
        ]
    }


def known_parameters(request: Request) -> None:
    """Refuse a query parameter the route does not have, before anything runs: like a misspelled
    field of the body it would silently change nothing. The paths that moved answer for
    themselves."""
    route = request.scope["route"]
    if not route.include_in_schema:
        return
    known = {field.alias for field in route.dependant.query_params}
    for name in request.query_params:
        if name in RENAMED_PARAMETERS:
            raise ApiError(400, renamed("parameter", name, RENAMED_PARAMETERS[name]))
        if name not in known:
            raise ApiError(400, t("api.unknown_parameter", name=name))


METHODS = ["GET", "POST", "PUT", "PATCH", "DELETE"]


@external_only.api_route("/v1/voices", methods=METHODS, include_in_schema=False)
@external_only.api_route("/v1/voices/{rest:path}", methods=METHODS, include_in_schema=False)
def moved():
    old = "/v1/voices"
    raise ApiError(410, renamed("path", old, RENAMED_PATHS[old]))


FIELDS = {"num_steps": "steps"}


def settings_for(state: ServerState, lora_model: dict | None, body: GenerationOverrides) -> dict:
    """The LoRA model's saved generation settings with the request's own values over them."""
    from irodori_tts.desktop.generation_settings import located_references

    saved = saved_parameters(state.store, lora_model) or {}
    settings = {
        "voice_caption": saved.get("voice_caption", ""),
        "style_caption": saved.get("style_caption", ""),
        "references": located_references(state.store, saved.get("references", [])),
        "trim_tail": saved.get("trim_tail", True),
        **{name: saved.get(name, default) for name, default in NUMBER_DEFAULTS.items()},
    }
    for field, value in body.model_dump(exclude={"lora_model_id", "text", "items"}).items():
        if value is not None:
            settings[FIELDS.get(field, field)] = value
    return settings


def start_generation(state: ServerState, kind: str, body, *, text="", items=None) -> dict:
    with state.tasks.lock:
        state.require_idle()
        lora_model_id = body.lora_model_id
        lora_models = state.lora_model_entries() if lora_model_id is not None else {}
        if lora_model_id is not None and lora_model_id not in lora_models:
            raise ApiError(400, t("api.unknown_lora_model", id=str(lora_model_id)))
        lora_model = lora_models.get(lora_model_id) if lora_model_id is not None else None
        check_ready(model_files.speech_ready(state.resource_root), lora_model)
        settings = settings_for(state, lora_model, body)
        bases = state.bases()
        base = resolve_base(lora_model, bases, state.store.settings.get("generation_base"))
        wanted = state.store.settings.get("generation_model")
        model = resolve_model(wanted, bases, base, state.card_memory())
        request = build_request(
            settings,
            text=text,
            lora_model=lora_model,
            model=model,
            steps_when_fast=fast_steps(bases, base, settings["steps"]),
        )
        if kind == "batch":
            request["num_candidates"] = 1
        batch_id = stamp() if kind == "batch" else None
        payload = task_payload(
            kind,
            request,
            lora_model=lora_model,
            base=base,
            model=model,
            output=state.root / "generations" / (batch_id or stamp()),
            batch=batch_id,
            items=items,
        )
        return state.tasks.start(payload)


@router.post("/v1/generate", response_model=TaskStarted)
def generate(state: State, body: GenerateRequest):
    """Generate speech for one text with a LoRA model's saved settings and these values over them."""
    task = start_generation(state, "generate", body, text=check_text(body.text))
    return {"task_id": task["id"]}


@router.post("/v1/batch", response_model=TaskStarted)
def batch(state: State, body: BatchRequest):
    """Generate several texts, one file each."""
    items = []
    for index, entry in enumerate(body.items, 1):
        fields = {"text": entry} if isinstance(entry, str) else entry.model_dump()
        items.append(
            batch_input.item(index, *[fields.get(key) or "" for key in batch_input.COLUMNS])
        )
    for number, problem in enumerate(batch_input.validate_items(items), 1):
        if problem:
            raise ApiError(400, t("api.item_problem", index=number, problem=problem))
    values = [{key: entry[key] for key in batch_input.COLUMNS} for entry in items]
    task = start_generation(state, "batch", body, items=values)
    return {"task_id": task["id"]}


@router.get("/v1/tasks/{task_id}", response_model=TaskResponse, response_model_exclude_none=True)
def task(state: State, request: Request, task_id: str):
    _lane, found = state.find_task(task_id)
    if found is None:
        raise ApiError(404, t("api.unknown_task"))
    body = task_summary(request, found)
    result = found.get("result")
    if isinstance(result, dict) and found["status"] == "completed":
        records = result["records"] if "records" in result else [result]
        body["records"] = [record_summary(record) for record in records if "id" in record]
    elif found["kind"] == "batch" and found.get("batch") and found["status"] not in ACTIVE:
        # A batch that ended early still saved the items before the stop.
        records = [
            record
            for record in state.store.history()
            if (record.get("batch") or {}).get("id") == found["batch"]
        ]
        records.sort(key=lambda record: record["batch"].get("index") or 0)
        body["records"] = [record_summary(record) for record in records]
    return body


@router.post("/v1/tasks/{task_id}/cancel", response_model=TaskSummary)
def cancel(state: State, request: Request, task_id: str):
    """Stop the running task at its next safe point."""
    with state.tasks.lock:
        tasks, found = state.find_task(task_id)
        if found is None:
            raise ApiError(404, t("api.unknown_task"))
        current = tasks.current
        if not current or current["id"] != task_id or not tasks.busy:
            raise ApiError(409, t("api.not_running"))
        tasks.stop()
        return task_summary(request, current)


@router.get(
    "/v1/audio/{record_id}",
    response_class=FileResponse,
    responses={200: {"content": {"audio/wav": {}}}},
)
def audio(state: State, record_id: str):
    """A generation's audio. Range requests are answered, for players that seek."""
    if not re.fullmatch(RECORD_ID, record_id):
        raise ApiError(404, t("api.unknown_audio"))
    root = (state.root / "generations").resolve()
    path = (root / record_id / "audio.wav").resolve()
    if not path.is_relative_to(root) or not path.is_file():
        raise ApiError(404, t("api.unknown_audio"))
    return FileResponse(path, media_type="audio/wav", headers={"Cache-Control": "no-store"})
