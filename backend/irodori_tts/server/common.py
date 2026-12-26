"""Helpers the route modules share."""

from __future__ import annotations

from pathlib import Path
from typing import Annotated, Any

from fastapi import Depends, Request
from pydantic import BaseModel, ConfigDict

from irodori_tts.desktop.messages import english, message_json, plain_json, t
from irodori_tts.desktop.storage import load_project

from .errors import ApiError
from .state import ServerState
from .tasks import TaskManager


def get_state(request: Request) -> ServerState:
    return request.app.state.server


State = Annotated[ServerState, Depends(get_state)]


def external(request: Request) -> bool:
    """Whether the request came through the external API, which answers in English text."""
    return bool(getattr(request.app.state, "external", False))


def text_of(request: Request, value):
    """A message as the caller reads it: English text for the external API, `{key, params}`
    for the app."""
    if external(request):
        return english(value) if value is not None else ""
    return message_json(value) if value is not None else ""


class Record(BaseModel):
    """A record with the fields its model names and any others the backend keeps."""

    model_config = ConfigDict(extra="allow")


class Accepted(BaseModel):
    ok: bool = True


class TaskStarted(BaseModel):
    task_id: str


def started(task: dict) -> TaskStarted:
    return TaskStarted(task_id=task["id"])


def json_value(value) -> Any:
    return plain_json(value)


def project_entry(state: ServerState, project_id: str) -> tuple[Path, dict]:
    for root, project in state.store.projects():
        if project.get("id") == project_id:
            return root, project
    raise ApiError(404, t("api.unknown_project"))


def project_root(state: ServerState, project_id: str) -> Path:
    return project_entry(state, project_id)[0]


def reload_project(root: Path) -> dict:
    return load_project(root)


def run_entry(state: ServerState, project_id: str, run_id: str) -> tuple[Path, Path, dict]:
    root = project_root(state, project_id)
    for found_root, _project, run_root, run in state.store.runs(root):
        if found_root == root and run.get("id") == run_id:
            return root, run_root, run
    raise ApiError(404, t("api.unknown_run"))


def task_view(manager: TaskManager, task: dict, *, render=json_value) -> dict:
    """A task as the pages show it: the record, its rate and the remaining time."""
    total = task.get("total") or 0
    step = task.get("step") or 0
    view = {
        "id": task["id"],
        "kind": task["kind"],
        "status": str(task["status"]),
        "created": task.get("created") or "",
        "ended": task.get("ended"),
        "step": step,
        "total": total,
        "progress": round(min(step / total, 1.0), 3) if total else 0.0,
        "message": render(task.get("message", "")),
        "project": task.get("project"),
        "run": task.get("run"),
        "lora_model_id": task.get("lora_model_id"),
        "batch": task.get("batch"),
        "action": task.get("action"),
        "loss": task.get("loss"),
        "phase": task.get("phase"),
        "item": render(task.get("item")),
        "items": render(task.get("items")),
        "continuing": manager.continuing is task,
        "preview_pause": bool(task.get("preview_pause")),
        "preview_error": render(task.get("preview_error")),
        "result": render(task.get("result")),
        "eta_seconds": manager.eta_seconds(task),
        "rate": manager.rate(task),
    }
    if manager.current is task:
        view["preview_phase"] = manager.preview_phase()
    return view
