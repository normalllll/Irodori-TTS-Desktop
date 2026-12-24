"""The routes scripts and AI clients use; also served without a token on 127.0.0.1:7863 while
the local API setting is on. There, messages are English text."""

from __future__ import annotations

import re
from typing import Annotated

from fastapi import APIRouter, Request
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field, StrictBool, StrictFloat, StrictInt, StrictStr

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
    voice_label,
)
from irodori_tts.desktop.generation_settings import saved_parameters
from irodori_tts.desktop.messages import english, t
from irodori_tts.desktop.storage import stamp

from ..common import State, TaskStarted, external, text_of
from ..errors import ApiError
from ..state import ServerState
from ..tasks import ACTIVE

router = APIRouter(tags=["external"])
# Paths the app's own API gives another shape under the same name: only the external app has
# these.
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
    ready: bool
    busy: bool
    speech_ready: bool
    task: TaskSummary | None


class VoiceSummary(BaseModel):
    id: str | None
    name: str
    base: str | None
    ready: bool


class VoicesResponse(BaseModel):
    voices: list[VoiceSummary]


class GenerationOverrides(BaseModel):
    """Values over the voice's saved generation settings; null fields keep the saved ones."""

    voice_id: StrictStr | None = None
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
        "ready": True,
        "busy": busy,
        "speech_ready": ready,
        "task": summary,
    }


def default_base_name(state: ServerState) -> str | None:
    bases = state.bases()
    base_id = resolve_base(None, bases, state.store.settings.get("generation_base"))
    return next((base.name for base in bases if base.id == base_id), None)


@external_only.get("/v1/voices", response_model=VoicesResponse)
def voices(state: State, request: Request):
    bases = {base.id: base.name for base in state.bases()}
    default_name = (
        english(t("generation_page.default_voice")) if external(request) else (voice_label(None))
    )
    result = [{"id": None, "name": default_name, "base": default_base_name(state), "ready": True}]
    for key, voice in state.voice_entries().items():
        base_id = voice.get("base_id")
        result.append(
            {
                "id": key,
                "name": voice["name"],
                "base": bases.get(base_id) if base_id else None,
                "ready": base_id is not None,
            }
        )
    return {"voices": result}


FIELDS = {"num_steps": "steps"}


def settings_for(state: ServerState, voice: dict | None, body: GenerationOverrides) -> dict:
    """The voice's saved generation settings with the request's own values over them."""
    from irodori_tts.desktop.generation_settings import located_references

    saved = saved_parameters(state.store, voice) or {}
    settings = {
        "voice_caption": saved.get("voice_caption", ""),
        "style_caption": saved.get("style_caption", ""),
        "references": located_references(state.store, saved.get("references", [])),
        "trim_tail": saved.get("trim_tail", True),
        **{name: saved.get(name, default) for name, default in NUMBER_DEFAULTS.items()},
    }
    for field, value in body.model_dump(exclude={"voice_id", "text", "items"}).items():
        if value is not None:
            settings[FIELDS.get(field, field)] = value
    return settings


def start_generation(state: ServerState, kind: str, body, *, text="", items=None) -> dict:
    with state.tasks.lock:
        state.require_idle()
        voice_id = body.voice_id
        voices = state.voice_entries() if voice_id is not None else {}
        if voice_id is not None and voice_id not in voices:
            raise ApiError(400, t("api.unknown_voice", voice=str(voice_id)))
        voice = voices.get(voice_id) if voice_id is not None else None
        check_ready(model_files.speech_ready(state.resource_root), voice)
        settings = settings_for(state, voice, body)
        bases = state.bases()
        base = resolve_base(voice, bases, state.store.settings.get("generation_base"))
        wanted = state.store.settings.get("generation_model")
        model = resolve_model(wanted, bases, base, state.card_memory())
        request = build_request(
            settings,
            text=text,
            voice=voice,
            model=model,
            steps_when_fast=fast_steps(bases, base, settings["steps"]),
        )
        if kind == "batch":
            request["num_candidates"] = 1
        batch_id = stamp() if kind == "batch" else None
        payload = task_payload(
            kind,
            request,
            voice_id=voice_id,
            voice_name=voice_label(voice),
            base=base,
            model=model,
            output=state.root / "generations" / (batch_id or stamp()),
            batch=batch_id,
            items=items,
        )
        return state.tasks.start(payload)


@router.post("/v1/generate", response_model=TaskStarted)
def generate(state: State, body: GenerateRequest):
    """Generate speech for one text with a voice's saved settings and these values over them."""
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
