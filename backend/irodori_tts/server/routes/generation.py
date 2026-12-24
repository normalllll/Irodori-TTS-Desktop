"""Generating speech from the Generate page, its history, each voice's saved settings and
reference recordings, and batch input."""

from __future__ import annotations

from pathlib import Path
from typing import Literal

from fastapi import APIRouter
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from irodori_tts.desktop import batch_input, model_files
from irodori_tts.desktop.exports import export_audio_file, export_records, record_path
from irodori_tts.desktop.generation_request import (
    build_request,
    check_ready,
    check_text,
    fast_steps,
    resolve_base,
    resolve_model,
    task_payload,
    voice_label,
)
from irodori_tts.desktop.generation_settings import add_reference, load_parameters
from irodori_tts.desktop.generation_settings import save_parameters as write_parameters
from irodori_tts.desktop.messages import BusinessError, t
from irodori_tts.desktop.storage import removable, stamp

from ..common import Accepted, Record, State, TaskStarted, json_value, started
from ..errors import ApiError
from ..state import ServerState

router = APIRouter(tags=["generation"])


class Reference(BaseModel):
    id: str | None = None
    path: str
    name: str | None = None
    duration: float = 0
    missing: bool = False


class GenerationSettings(BaseModel):
    """A voice's generation settings, as saved and as a generation takes them."""

    voice_caption: str = ""
    style_caption: str = ""
    references: list[Reference] = []
    trim_tail: bool = True
    steps: int = Field(40, ge=1, le=200)
    seed: int = Field(-1, ge=-1, le=2147483647)
    num_candidates: int = Field(1, ge=1, le=4)
    seconds: float = Field(0.0, ge=0, le=60)
    duration_scale: float = Field(1.0, ge=0.3, le=3)
    cfg_text: float = Field(3.0, ge=0, le=15)
    cfg_voice: float = Field(3.0, ge=0, le=15)
    cfg_style: float = Field(5.0, ge=0, le=15)
    cfg_tag: float = Field(5.0, ge=0, le=15)
    cfg_speaker: float = Field(5.0, ge=0, le=15)
    speaker_strength: float = Field(1.0, ge=1, le=1.5)


def voice_or_default(state: ServerState, voice_id: str | None) -> dict | None:
    return None if voice_id in (None, "", "default") else state.voice(voice_id)


@router.get("/v1/generation/parameters", response_model=GenerationSettings)
def parameters(state: State, voice_id: str | None = None):
    """The voice's saved settings (the default voice's without `voice_id`)."""
    return load_parameters(state.store, voice_or_default(state, voice_id))


@router.put("/v1/generation/parameters", response_model=GenerationSettings)
def save_parameters(state: State, body: GenerationSettings, voice_id: str | None = None):
    voice = voice_or_default(state, voice_id)
    return write_parameters(state.store, voice, body.model_dump())


class ReferenceRequest(BaseModel):
    path: str


@router.post("/v1/generation/references", response_model=Reference)
def reference(state: State, body: ReferenceRequest):
    """Copy a reference recording into the data folder and describe it."""
    return add_reference(state.store, Path(body.path))


REFERENCE_TYPES = {
    ".wav": "audio/wav",
    ".flac": "audio/flac",
    ".mp3": "audio/mpeg",
    ".ogg": "audio/ogg",
    ".aiff": "audio/aiff",
    ".aif": "audio/aiff",
}


@router.get(
    "/v1/generation/references/{name}/audio",
    response_class=FileResponse,
    responses={200: {"content": {media: {} for media in sorted(set(REFERENCE_TYPES.values()))}}},
)
def reference_audio(state: State, name: str):
    """A reference recording's copy in the data folder, by its file name (the last part of a
    reference's `path`). Range requests are answered."""
    media = REFERENCE_TYPES.get(Path(name).suffix.lower())
    path = state.root / "references" / name
    if media is None or Path(name).name != name or not path.is_file():
        raise ApiError(404, t("api.unknown_audio"))
    return FileResponse(path, media_type=media)


class GenerateRequest(BaseModel):
    text: str
    voice_id: str | None = None
    settings: GenerationSettings


class BatchItem(BaseModel):
    text: str
    voice_caption: str | None = None
    style_caption: str | None = None
    file_name: str | None = None


class BatchStart(BaseModel):
    voice_id: str | None = None
    settings: GenerationSettings
    items: list[BatchItem] = Field(min_length=1)


def start(state: ServerState, kind, voice_id, settings: GenerationSettings, *, text="", items=None):
    with state.tasks.lock:
        state.require_idle()
        voice = voice_or_default(state, voice_id)
        check_ready(model_files.speech_ready(state.resource_root), voice)
        values = settings.model_dump()
        bases = state.bases()
        base = resolve_base(voice, bases, state.store.settings.get("generation_base"))
        wanted = state.store.settings.get("generation_model")
        model = resolve_model(wanted, bases, base, state.card_memory())
        request = build_request(
            values,
            text=text,
            voice=voice,
            model=model,
            steps_when_fast=fast_steps(bases, base, values["steps"]),
        )
        if kind == "batch":
            request["num_candidates"] = 1
        batch_id = stamp() if kind == "batch" else None
        payload = task_payload(
            kind,
            request,
            voice_id=voice["id"] if voice else None,
            voice_name=voice_label(voice),
            base=base,
            model=model,
            output=state.root / "generations" / (batch_id or stamp()),
            batch=batch_id,
            items=items,
        )
        return state.tasks.start(payload)


@router.post("/v1/generation", response_model=TaskStarted)
def generate(state: State, body: GenerateRequest):
    """Generate with the settings given (the page sends what it shows)."""
    return started(
        start(state, "generate", body.voice_id, body.settings, text=check_text(body.text))
    )


class ParseRequest(BaseModel):
    """Batch input as text (one item per line, or a table) or a file on this machine."""

    text: str | None = None
    format: Literal["lines", "csv", "tsv"] = "lines"
    path: str | None = None


class ParsedItem(BatchItem):
    row: int
    problem: str | dict | None = None


class ParseResponse(BaseModel):
    items: list[ParsedItem]
    valid: bool


@router.post("/v1/batch/parse", response_model=ParseResponse)
def parse(state: State, body: ParseRequest):
    """Read batch input and check every item, all problems at once."""
    if body.path:
        items = batch_input.read_batch_file(Path(body.path))
    elif body.format == "lines":
        items = batch_input.parse_lines(body.text or "")
    else:
        items = batch_input.parse_table(body.text or "", "," if body.format == "csv" else "\t")
    problems = batch_input.validate_items(items)
    return {
        "items": [
            {**json_value(item), "problem": json_value(problem)}
            for item, problem in zip(items, problems, strict=True)
        ],
        "valid": bool(items) and not any(problems),
    }


@router.post("/v1/generation/batch", response_model=TaskStarted)
def batch(state: State, body: BatchStart):
    items = [
        batch_input.item(
            index, entry.text, entry.voice_caption, entry.style_caption, entry.file_name
        )
        for index, entry in enumerate(body.items, 1)
    ]
    for number, problem in enumerate(batch_input.validate_items(items), 1):
        if problem:
            raise BusinessError(t("api.item_problem", index=number, problem=problem))
    values = [{key: entry[key] for key in batch_input.COLUMNS} for entry in items]
    return started(start(state, "batch", body.voice_id, body.settings, items=values))


class HistoryRecord(Record):
    id: str
    created: str
    voice: str | dict
    voice_id: str | None = None
    audio: str
    duration: float
    seed: int | None = None
    candidates: list[str] | None = None
    batch: dict | None = None


class HistoryList(BaseModel):
    records: list[HistoryRecord]


@router.get("/v1/history", response_model=HistoryList)
def history(state: State, limit: int | None = None):
    """Generations, newest first."""
    records = state.store.history()
    return {"records": json_value(records[:limit] if limit else records)}


@router.delete("/v1/history/{record_id}", response_model=Accepted)
def delete_record(state: State, record_id: str):
    state.store.delete_history(record_id)
    return {}


class RecordIds(BaseModel):
    record_ids: list[str]


class Removed(BaseModel):
    count: int
    # The records left in place, such as one whose audio another program still holds open.
    failed: list[str]


@router.post("/v1/history/remove", response_model=Removed)
def remove_records(state: State, body: RecordIds):
    """Delete these generations; one that cannot be deleted does not stop the others."""
    count, failed = 0, []
    for record_id in dict.fromkeys(body.record_ids):
        try:
            state.store.delete_history(record_id)
            count += 1
        except (BusinessError, OSError):
            failed.append(record_id)
    return {"count": count, "failed": failed}


def record_of(state: ServerState, record_id: str) -> dict:
    path = state.root / "generations" / record_id / "generation.json"
    try:
        removable(state.root / "generations", record_id)
        return state.store.history_entry(path)
    except (BusinessError, OSError, ValueError, AttributeError):
        raise ApiError(404, t("api.unknown_audio")) from None


@router.get(
    "/v1/history/{record_id}/audio",
    response_class=FileResponse,
    responses={200: {"content": {"audio/wav": {}}}},
)
def record_audio(state: State, record_id: str, candidate: int | None = None):
    """A generation's audio, or one of its candidates (from 0). Range requests are answered,
    for the waveform player."""
    record = record_of(state, record_id)
    candidates = record.get("candidates") or []
    if candidate is None:
        path = Path(record["audio"])
    elif 0 <= candidate < len(candidates):
        path = Path(candidates[candidate])
    else:
        raise ApiError(404, t("api.unknown_audio"))
    if not path.is_file():
        raise ApiError(404, t("api.unknown_audio"))
    return FileResponse(path, media_type="audio/wav")


class ExportAudio(BaseModel):
    destination: str
    candidate: int | None = None


class ExportName(BaseModel):
    name: str


@router.get("/v1/history/{record_id}/export-name", response_model=ExportName)
def export_name(state: State, record_id: str, candidate: int = 0):
    """The file name to offer when a generation (or one of its candidates) is saved."""
    with_line = state.store.settings["export_line_names"]
    path = record_path(record_of(state, record_id), Path("export"), with_line=with_line)
    return {"name": f"{path.stem} {candidate + 1}{path.suffix}" if candidate else path.name}


@router.post("/v1/history/{record_id}/export", response_model=Accepted)
def export_record(state: State, record_id: str, body: ExportAudio):
    record = record_of(state, record_id)
    candidates = record.get("candidates") or []
    source = (
        Path(candidates[body.candidate])
        if body.candidate is not None and 0 <= body.candidate < len(candidates)
        else Path(record["audio"])
    )
    export_audio_file(source, Path(body.destination))
    return {}


class ExportBatch(BaseModel):
    record_ids: list[str]
    folder: str


class ExportedFiles(BaseModel):
    files: list[str]


@router.post("/v1/history/export", response_model=ExportedFiles)
def export_several(state: State, body: ExportBatch):
    """Several generations into a folder, under the file names of their batch or named after
    their voice, line and time."""
    records = [record_of(state, record_id) for record_id in dict.fromkeys(body.record_ids)]
    with_line = state.store.settings["export_line_names"]
    files = export_records(records, Path(body.folder), with_line=with_line)
    return {"files": [str(path) for path in files]}
