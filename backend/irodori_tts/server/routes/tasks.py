"""The task list, stopping, and the state the exit flow asks about."""

from __future__ import annotations

from pathlib import Path

from fastapi import APIRouter
from pydantic import BaseModel

from irodori_tts.desktop.messages import BusinessError, t
from irodori_tts.desktop.storage import read_json, stamp

from ..common import Accepted, Record, State, TaskStarted, started, task_view
from ..errors import ApiError

router = APIRouter(tags=["tasks"])


class TaskView(Record):
    id: str
    kind: str
    status: str
    created: str
    ended: str | None = None
    step: int | float
    total: int | float
    progress: float
    message: str | dict
    project: str | None = None
    run: str | None = None
    eta_seconds: float | None = None
    rate: float | None = None
    preview_phase: str | None = None


class TaskList(BaseModel):
    tasks: list[TaskView]


class BusyState(BaseModel):
    """Whether work is running, and what: the exit flow asks before it closes."""

    busy: bool
    task: TaskView | None = None
    saves_on_stop: bool = False


class TaskLog(BaseModel):
    text: str


@router.get("/v1/tasks", response_model=TaskList)
def list_tasks(state: State, limit: int = 50):
    with state.tasks.lock:
        return {"tasks": [task_view(state.tasks, task) for task in state.tasks.tasks[:limit]]}


@router.get("/v1/tasks/busy", response_model=BusyState)
def busy(state: State):
    tasks = state.tasks
    with tasks.lock:
        current = tasks.current if tasks.busy else None
        return {
            "busy": tasks.busy,
            "task": task_view(tasks, current) if current else None,
            # A training run saves a checkpoint before it stops.
            "saves_on_stop": bool(current and current["kind"] == "train"),
        }


@router.post("/v1/tasks/stop", response_model=BusyState)
def stop_current(state: State):
    """Stop whatever runs at its next safe point (training saves first)."""
    state.tasks.stop()
    return busy(state)


@router.get("/v1/tasks/{task_id}/detail", response_model=TaskView)
def detail(state: State, task_id: str):
    task = state.tasks.find(task_id)
    if task is None:
        raise ApiError(404, t("api.unknown_task"))
    with state.tasks.lock:
        return task_view(state.tasks, task)


@router.get("/v1/tasks/{task_id}/log", response_model=TaskLog)
def log(state: State, task_id: str, tail: int = 200_000):
    """The end of the worker's output (prints and tracebacks)."""
    task = state.tasks.find(task_id)
    if task is None:
        raise ApiError(404, t("api.unknown_task"))
    path = state.tasks.task_dir(task) / "worker.log"
    if not path.is_file():
        return {"text": ""}
    with path.open("rb") as stream:
        size = path.stat().st_size
        stream.seek(max(0, size - max(0, tail)))
        return {"text": stream.read().decode("utf-8", "replace")}


@router.post("/v1/tasks/{task_id}/force-stop", response_model=Accepted)
def force_stop(state: State, task_id: str):
    """End the compute process now; what it has not saved is lost."""
    tasks = state.tasks
    with tasks.lock:
        if not tasks.current or tasks.current["id"] != task_id or not tasks.busy:
            if tasks.find(task_id) is not None:
                raise ApiError(409, t("api.not_running"))
            raise ApiError(404, t("api.unknown_task"))
        tasks.force_stop()
    return {}


@router.post("/v1/tasks/{task_id}/retry", response_model=TaskStarted)
def retry(state: State, task_id: str):
    """Start a task that failed or stopped again, with fresh output folders."""
    with state.tasks.lock:
        state.require_idle()
        task = state.tasks.find(task_id)
        if task is None:
            raise ApiError(404, t("api.unknown_task"))
        if task["status"] == "completed":
            raise BusinessError(t("app.task_finished_start_a_new_task_on"))
        payload = read_json(state.tasks.task_dir(task) / "request.json")
        payload.pop("resource_root", None)
        payload.pop("watermark", None)
        if payload["kind"] == "train":
            run = read_json(Path(payload["run"]) / "run.json") or {}
            payload["resume"] = bool(run.get("checkpoint"))
        elif payload["kind"] == "generate":
            payload["output"] = str(state.root / "generations" / stamp())
        elif payload["kind"] == "batch":
            payload["batch"] = stamp()
            payload["output"] = str(state.root / "generations" / payload["batch"])
        elif payload["kind"] == "preview" and payload.get("run"):
            payload["output"] = str(Path(payload["run"]) / "samples" / stamp())
        return started(state.tasks.start(payload))
