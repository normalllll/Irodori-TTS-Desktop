"""Training runs: recommendation, creating and starting, stopping, resuming and extending,
the loss series, checkpoints and their samples."""

from __future__ import annotations

from pathlib import Path

from fastapi import APIRouter
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from irodori_tts.desktop import base_models
from irodori_tts.desktop.checkpoints import run_checkpoints
from irodori_tts.desktop.exports import register_checkpoint_lora_model
from irodori_tts.desktop.lora_models import training_preview_payload
from irodori_tts.desktop.messages import BusinessError, t
from irodori_tts.desktop.storage import load_project, project_lock, remove_tree, within
from irodori_tts.desktop.training import (
    complete_checkpoint,
    create_run,
    delete_run,
    extend_run,
    resume_eligibility,
)

from ..common import (
    Accepted,
    Record,
    State,
    TaskStarted,
    json_value,
    project_root,
    run_entry,
    started,
    task_view,
)
from ..errors import ApiError
from ..state import ServerState
from .tasks import TaskView

router = APIRouter(tags=["training"])


class RecommendRequest(BaseModel):
    """The new-run form's values (0 or null where the recommendation decides)."""

    settings: dict
    base: str | None = None


@router.post("/v1/projects/{project_id}/recommend", response_model=TaskStarted)
def recommend(state: State, project_id: str, body: RecommendRequest):
    """Plan steps and batch size for the included recordings and this card; the task's
    result carries the values."""
    root = project_root(state, project_id)
    project = load_project(root)
    if not any(item["included"] for item in project["materials"]):
        raise BusinessError(t("page_models.nothing_included"))
    base = next((b for b in state.bases() if b.id == body.base and b.has_standard), None)
    payload = {
        "kind": "recommend",
        "project": str(root),
        "settings": body.settings,
        "base": base_models.base_record(base) if base else None,
    }
    return started(state.start(payload))


class Run(Record):
    id: str
    name: str
    created: str
    status: str
    step: int
    checkpoint: str | None = None
    run_root: str
    project_id: str
    max_steps: int | None = None
    training: bool = False
    can_extend: bool = False
    base_id: str | None = None
    base_problem: str | dict | None = None


class RunList(BaseModel):
    runs: list[Run]


def run_view(state: ServerState, root: Path, project: dict, run_root: Path, run: dict) -> dict:
    view = json_value(run)
    train = (run.get("config") or {}).get("train") or {}
    current = state.tasks.current
    init = project.get("initialization")
    base = base_models.lora_base(run.get("base"), state.bases())
    view.update(
        run_root=str(run_root),
        project_id=project["id"],
        max_steps=train.get("max_steps"),
        training=bool(
            state.tasks.busy
            and current
            and current["kind"] == "train"
            and current.get("run") == str(run_root)
        ),
        can_extend=bool(
            run.get("status") == "completed"
            and run.get("checkpoint")
            and init
            and run.get("initialization_id") == init["id"]
            and complete_checkpoint(root / run["checkpoint"], require_trainer=True)
        ),
        base_id=base["base_id"],
        base_problem=json_value(base.get("base_problem")),
    )
    return view


@router.get("/v1/projects/{project_id}/runs", response_model=RunList)
def list_runs(state: State, project_id: str):
    root = project_root(state, project_id)
    return {
        "runs": [
            run_view(state, found, project, run_root, run)
            for found, project, run_root, run in state.store.runs(root)
        ]
    }


class CreateRun(BaseModel):
    name: str = Field(min_length=1, max_length=200)
    values: dict
    base: str | None = None
    start: bool = True


class CreatedRun(BaseModel):
    run: Run
    task_id: str | None = None


@router.post("/v1/projects/{project_id}/runs", response_model=CreatedRun)
def create(state: State, project_id: str, body: CreateRun):
    """Create a run on a base (the generation base by default) and, with `start`, train it."""
    root = project_root(state, project_id)
    if body.start:
        state.require_idle()
    base = state.training_base(body.base)
    with project_lock(root):
        run_root = create_run(root, body.name, body.values, base, state.resource_root)
    task = None
    if body.start:
        with state.tasks.lock:
            try:
                state.require_idle()
            except ApiError:
                # A task started meanwhile: the run that was never trained goes, so it
                # neither lingers as interrupted nor takes the name.
                with project_lock(root):
                    remove_tree(run_root.parent, run_root)
                raise
            task = state.tasks.start({"kind": "train", "project": str(root), "run": str(run_root)})
    _root, run_root, run = run_entry(state, project_id, _run_id(run_root))
    project = load_project(root)
    return {"run": run_view(state, root, project, run_root, run), "task_id": task and task["id"]}


def _run_id(run_root: Path) -> str:
    from irodori_tts.desktop.storage import read_json

    return read_json(run_root / "run.json")["id"]


@router.get("/v1/projects/{project_id}/runs/{run_id}", response_model=Run)
def get_run(state: State, project_id: str, run_id: str):
    root, run_root, run = run_entry(state, project_id, run_id)
    return run_view(state, root, load_project(root), run_root, run)


@router.post("/v1/projects/{project_id}/runs/{run_id}/resume", response_model=TaskStarted)
def resume(state: State, project_id: str, run_id: str):
    """Continue a stopped or interrupted run from its latest saved checkpoint."""
    root, run_root, run = run_entry(state, project_id, run_id)
    state.require_idle()
    resume_eligibility(root, {**run, "run_root": str(run_root)}, state.bases())
    payload = {"kind": "train", "project": str(root), "run": str(run_root), "resume": True}
    return started(state.start(payload))


class ExtendRequest(BaseModel):
    total: int = Field(gt=0)
    save_every: int = Field(gt=0)


@router.post("/v1/projects/{project_id}/runs/{run_id}/extend", response_model=TaskStarted)
def extend(state: State, project_id: str, run_id: str, body: ExtendRequest):
    """Let a finished run train on to `total` steps."""
    root, run_root, _run = run_entry(state, project_id, run_id)
    state.require_idle()
    with project_lock(root):
        extend_run(root, run_root, body.total, body.save_every, state.bases())
    payload = {"kind": "train", "project": str(root), "run": str(run_root), "resume": True}
    return started(state.start(payload))


@router.post("/v1/projects/{project_id}/runs/{run_id}/stop", response_model=Accepted)
def stop(state: State, project_id: str, run_id: str):
    """Save a checkpoint and stop the run's training (or the sample made during it)."""
    _root, run_root, _run = run_entry(state, project_id, run_id)
    with state.tasks.lock:
        current = state.tasks.current
        if not state.tasks.busy or not current or current.get("run") != str(run_root):
            raise ApiError(409, t("api.not_running"))
        state.tasks.stop()
    return {}


class SeriesResponse(BaseModel):
    points: list[tuple[int, float]]
    elapsed_seconds: float
    tasks: list[TaskView]


@router.get("/v1/projects/{project_id}/runs/{run_id}/series", response_model=SeriesResponse)
def series(state: State, project_id: str, run_id: str):
    """Loss by step over every task that trained the run, and the time spent."""
    _root, run_root, _run = run_entry(state, project_id, run_id)
    tasks = state.tasks
    with tasks.lock:
        return {
            "points": tasks.run_series(run_root),
            "elapsed_seconds": tasks.run_elapsed(run_root),
            "tasks": [task_view(tasks, task) for task in tasks.run_tasks(run_root)],
        }


class Checkpoint(BaseModel):
    step: int
    path: str
    name: str
    resumable: bool
    sample: str | None
    sample_text: str | None
    source: str | None


class CheckpointList(BaseModel):
    checkpoints: list[Checkpoint]
    can_sample_during_training: bool


@router.get("/v1/projects/{project_id}/runs/{run_id}/checkpoints", response_model=CheckpointList)
def checkpoints(state: State, project_id: str, run_id: str):
    _root, run_root, _run = run_entry(state, project_id, run_id)
    return {
        "checkpoints": run_checkpoints(run_root),
        "can_sample_during_training": state.tasks.can_preview_training(run_root),
    }


def checkpoint_in_run(run_root: Path, value: str) -> Path:
    path = Path(value)
    try:
        relative = path.resolve().relative_to(run_root.resolve())
    except ValueError:
        raise ApiError(400, t("page_models.select_a_complete_checkpoint")) from None
    return within(run_root.resolve(), relative)


class SampleRequest(BaseModel):
    """A checkpoint of the run (its path); the latest saved one when left out."""

    checkpoint: str | None = None


@router.post("/v1/projects/{project_id}/runs/{run_id}/sample", response_model=TaskStarted)
def sample(state: State, project_id: str, run_id: str, body: SampleRequest):
    """Generate a sample of a checkpoint. While the run trains, training saves and pauses
    for it and resumes afterwards."""
    root, run_root, _run = run_entry(state, project_id, run_id)
    checkpoint = checkpoint_in_run(run_root, body.checkpoint) if body.checkpoint else None
    payload = training_preview_payload(root, run_root, state.bases(), checkpoint)
    # Checked before: the sample copies its checkpoint outside the lock.
    state.check_conflicts(payload)
    return started(state.tasks.preview(payload))


@router.get(
    "/v1/projects/{project_id}/runs/{run_id}/files/{path:path}",
    response_class=FileResponse,
    responses={200: {"content": {"audio/wav": {}}}},
)
def run_file(state: State, project_id: str, run_id: str, path: str):
    """A file in the run's folder, such as a sample's audio."""
    _root, run_root, _run = run_entry(state, project_id, run_id)
    try:
        target = within(run_root, path)
    except (BusinessError, ValueError):
        raise ApiError(404, t("api.not_found")) from None
    if not target.is_file():
        raise ApiError(404, t("api.not_found"))
    return FileResponse(target)


class RegisterRequest(BaseModel):
    checkpoint: str
    name: str = Field(min_length=1, max_length=200)


class RegisteredLoraModel(BaseModel):
    lora_model_id: str


@router.post("/v1/projects/{project_id}/runs/{run_id}/register", response_model=RegisteredLoraModel)
def register(state: State, project_id: str, run_id: str, body: RegisterRequest):
    """Keep a checkpoint as a LoRA model of its own, apart from the run's checkpoint retention."""
    root, run_root, run = run_entry(state, project_id, run_id)
    checkpoint = checkpoint_in_run(run_root, body.checkpoint)
    folder = register_checkpoint_lora_model(
        root, run, checkpoint, state.root / "lora_models", body.name
    )
    return {"lora_model_id": Path(folder).name}


@router.delete("/v1/projects/{project_id}/runs/{run_id}", response_model=Accepted)
async def delete(state: State, project_id: str, run_id: str):
    """Delete a run with its checkpoints and samples."""
    root, run_root, _run = run_entry(state, project_id, run_id)
    # No task starts until the files are gone; the resident worker lets go of the adapters.
    async with state.tasks.exclusive() as released:
        if not released:
            raise BusinessError(t("models.compute_process_still_holds_the_files"))
        await run_in_threadpool(delete_run, root, run_root)
    return {}
