"""The diagnostics bundle and the frontend's error reports."""

from __future__ import annotations

import json
from datetime import datetime
from pathlib import Path

from fastapi import APIRouter
from pydantic import BaseModel, Field

from irodori_tts.desktop.exports import export_diagnostics, redact

from ..common import Accepted, State

router = APIRouter(tags=["diagnostics"])
CLIENT_LOG = "client-errors.log"
# A client error log that grows past this starts over, keeping its previous part.
CLIENT_LOG_LIMIT = 2 * 1024**2


class ExportRequest(BaseModel):
    destination: str
    include_logs: bool = False


class ExportResponse(BaseModel):
    path: str


@router.post("/v1/diagnostics/export", response_model=ExportResponse)
def export(state: State, body: ExportRequest):
    """A zip of the environment, the task records and the crash logs and dumps (with the
    running logs when asked). No recordings, transcripts or weights."""
    destination = Path(body.destination)
    export_diagnostics(state.store, destination, include_logs=body.include_logs)
    return {"path": str(destination)}


class ClientError(BaseModel):
    message: str = Field(max_length=20_000)
    stack: str = Field("", max_length=100_000)
    url: str = Field("", max_length=4_000)
    kind: str = Field("", max_length=100)


@router.post("/v1/diagnostics/client-error", response_model=Accepted)
def client_error(state: State, body: ClientError):
    """An uncaught frontend error, kept in `<data>/logs/client-errors.log`."""
    logs = state.root / "logs"
    logs.mkdir(parents=True, exist_ok=True)
    path = logs / CLIENT_LOG
    if path.is_file() and path.stat().st_size > CLIENT_LOG_LIMIT:
        path.replace(path.with_suffix(".log.1"))
    entry = {"time": datetime.now().isoformat(timespec="seconds"), **redact(body.model_dump())}
    with path.open("a", encoding="utf-8") as stream:
        stream.write(json.dumps(entry, ensure_ascii=False) + "\n")
    state.log(f"Frontend error ({body.kind}): {body.message}")
    return {}
