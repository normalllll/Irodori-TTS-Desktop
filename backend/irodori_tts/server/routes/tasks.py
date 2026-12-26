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
    # Completed, with the training that follows it about to start.
    continuing: bool = False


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
        return {
            "tasks": [
                task_view(state.lane_for(task["kind"]), task) for task in state.all_tasks()[:limit]
            ]
        }


@router.get("/v1/tasks/busy", response_model=BusyState)
def busy(state: State):
    """Whether either lane runs a task; the compute task is the one described."""
    with state.tasks.lock:
        running = state.running()
        lane, current = running[0] if running else (None, None)
        return {
            "busy": bool(running),
            "task": task_view(lane, current) if current else None,
            # A training run saves a checkpoint before it stops.
            "saves_on_stop": any(task["kind"] == "train" for _lane, task in running),
        }


@router.post("/v1/tasks/stop", response_model=BusyState)
def stop_current(state: State):
    """Stop whatever runs, in both lanes, at its next safe point (training saves first)."""
    for lane in state.lanes:
        lane.stop()
    return busy(state)


class ComputeState(BaseModel):
    # The compute process keeps a speech model loaded between generations.
    model_loaded: bool


@router.get("/v1/compute", response_model=ComputeState)
def compute(state: State):
    return {"model_loaded": state.tasks.model_loaded}


@router.post("/v1/compute/unload", response_model=ComputeState)
async def unload(state: State):
    """End the idle compute process, which gives all of its memory back; the next generation
    starts it again. Refused while compute work runs; downloads go on."""
    if not await state.tasks.released():
        raise ApiError(409, t("api.busy"))
    return {"model_loaded": state.tasks.model_loaded}


@router.get("/v1/tasks/{task_id}/detail", response_model=TaskView)
def detail(state: State, task_id: str):
    lane, task = state.find_task(task_id)
    if task is None:
        raise ApiError(404, t("api.unknown_task"))
    with state.tasks.lock:
        return task_view(lane, task)


@router.get("/v1/tasks/{task_id}/log", response_model=TaskLog)
def log(state: State, task_id: str, tail: int = 200_000):
    """The end of the worker's output (prints and tracebacks)."""
    lane, task = state.find_task(task_id)
    if task is None:
        raise ApiError(404, t("api.unknown_task"))
    path = lane.task_dir(task) / "worker.log"
    if not path.is_file():
        return {"text": ""}
    with path.open("rb") as stream:
        size = path.stat().st_size
        stream.seek(max(0, size - max(0, tail)))
        return {"text": stream.read().decode("utf-8", "replace")}


@router.post("/v1/tasks/{task_id}/force-stop", response_model=Accepted)
def force_stop(state: State, task_id: str):
    """End the task's process now; what it has not saved is lost."""
    with state.tasks.lock:
        tasks, task = state.find_task(task_id)
        if task is None:
            raise ApiError(404, t("api.unknown_task"))
        if not tasks.current or tasks.current["id"] != task_id or not tasks.busy:
            raise ApiError(409, t("api.not_running"))
        tasks.force_stop()
    return {}


@router.post("/v1/tasks/{task_id}/retry", response_model=TaskStarted)
def retry(state: State, task_id: str):
    """Start a task that failed or stopped again, with fresh output folders."""
    with state.tasks.lock:
        lane, task = state.find_task(task_id)
        if task is None:
            raise ApiError(404, t("api.unknown_task"))
        if task["status"] == "completed":
            raise BusinessError(t("tasks.finished_start_a_new_task"))
        payload = read_json(lane.task_dir(task) / "request.json")
        payload.pop("resource_root", None)
        payload.pop("watermark", None)
        # The recordings it names may have moved since.
        request = payload.get("request")
        if isinstance(request, dict) and request.get("ref_wavs"):
            request["ref_wavs"] = [
                str(state.store.locate(path) or path) for path in request["ref_wavs"]
            ]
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
        return started(state.start(payload))
