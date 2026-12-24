"""LoRA models: trained runs with a complete checkpoint and imported models; importing,
exporting, renaming and deleting them, and their samples."""

from __future__ import annotations

from pathlib import Path

from fastapi import APIRouter
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from irodori_tts.desktop.avatars import avatar_version, remove_avatar, write_avatar
from irodori_tts.desktop.exports import export_lora_model, import_lora_model, lora_model_candidates
from irodori_tts.desktop.lora_models import model_sample_payload
from irodori_tts.desktop.messages import BusinessError, t
from irodori_tts.desktop.storage import project_lock, read_json, remove_tree, write_json

from ..common import Accepted, Record, State, TaskStarted, json_value, started
from ..errors import ApiError
from ..state import ServerState
from .projects import AvatarState, SetAvatar, avatar_response

router = APIRouter(tags=["lora-models"])


class LoraModel(Record):
    id: str
    source: str
    name: str
    created: str
    step: int | None = None
    project_id: str | None = None
    project_name: str | None = None
    run_root: str | None = None
    preview: str | None = None
    preview_status: str | None = None
    state: str
    base_id: str | None = None
    base_name: str | None = None
    base_problem: str | dict | None = None
    base_note: str | dict | None = None
    # Changes with the model's picture (a trained model's is its project's); None without one.
    avatar: str | None = None


class LoraModelList(BaseModel):
    lora_models: list[LoraModel]


def lora_model_view(lora_model: dict) -> dict:
    view = json_value(lora_model)
    # Locations the page has no use for stay in the backend.
    view["avatar"] = avatar_version(Path(lora_model["avatar_folder"]))
    for key in ("adapter", "folder", "avatar_folder", "metadata", "project_root", "base"):
        view.pop(key, None)
    step = view.get("step")
    view["step"] = step if isinstance(step, int) else None
    return view


@router.get("/v1/lora-models", response_model=LoraModelList)
def list_lora_models(state: State):
    return {
        "lora_models": [
            lora_model_view(lora_model) for lora_model in state.lora_model_entries().values()
        ]
    }


@router.get("/v1/lora-models/{lora_model_id}", response_model=LoraModel)
def get_lora_model(state: State, lora_model_id: str):
    return lora_model_view(state.lora_model(lora_model_id))


def imported(state: ServerState, lora_model_id: str) -> dict:
    lora_model = state.lora_model(lora_model_id)
    if lora_model["source"] != "imported":
        raise ApiError(409, t("api.not_an_imported_lora_model"))
    return lora_model


class RenameLoraModel(BaseModel):
    name: str = Field(min_length=1, max_length=200)


@router.patch("/v1/lora-models/{lora_model_id}", response_model=LoraModel)
def rename(state: State, lora_model_id: str, body: RenameLoraModel):
    """Rename an imported LoRA model (a trained one takes its run's name)."""
    lora_model = imported(state, lora_model_id)
    if not body.name.strip():
        raise BusinessError(t("training.enter_a_name"))
    record = read_json(Path(lora_model["metadata"])) or {}
    record["name"] = body.name.strip()
    write_json(Path(lora_model["metadata"]), record)
    return lora_model_view(state.lora_model(lora_model_id))


class ExportLoraModel(BaseModel):
    destination: str


@router.post("/v1/lora-models/{lora_model_id}/export", response_model=Accepted)
def export(state: State, lora_model_id: str, body: ExportLoraModel):
    """Package the LoRA model's adapter and settings as a zip file."""
    lora_model = state.lora_model(lora_model_id)
    adapter = Path(lora_model["adapter"])
    run = {**(read_json(Path(lora_model["metadata"])) or {}), "checkpoint": adapter.name}
    export_lora_model(
        adapter.parent,
        run,
        Path(body.destination),
        Path(lora_model["folder"]),
        avatar=Path(lora_model["avatar_folder"]),
    )
    return {}


class ImportSource(BaseModel):
    source: str


class Candidate(Record):
    folder: str
    name: str
    problem: str | dict | None = None


class CandidateList(BaseModel):
    candidates: list[Candidate]


@router.post("/v1/lora-models/import/candidates", response_model=CandidateList)
def candidates(state: State, body: ImportSource):
    """The LoRA models a package or folder holds, and why any of them cannot be used here."""
    found = lora_model_candidates(Path(body.source), state.root / "lora_models", state.bases())
    return {"candidates": json_value(found)}


class ImportLoraModel(BaseModel):
    source: str
    folder: str | None = None


@router.post("/v1/lora-models/import", response_model=LoraModel)
def import_one(state: State, body: ImportLoraModel):
    """Import one LoRA model of a package (`folder` names which, when it holds several)."""
    folder = import_lora_model(
        Path(body.source), state.root / "lora_models", body.folder, state.bases()
    )
    return lora_model_view(state.lora_model(Path(folder).name))


@router.delete("/v1/lora-models/{lora_model_id}", response_model=Accepted)
async def delete(state: State, lora_model_id: str):
    """Delete an imported LoRA model's files. A trained LoRA model goes with its run."""
    lora_model = imported(state, lora_model_id)
    root = state.root
    directory = Path(lora_model["adapter"])

    def remove():
        with project_lock(root):
            remove_tree(root, directory)

    # No task starts until the files are gone; the resident worker lets go of the adapter.
    async with state.tasks.exclusive() as released:
        if not released:
            raise BusinessError(t("models.compute_process_still_holds_the_files"))
        await run_in_threadpool(remove)
    return {}


@router.post("/v1/lora-models/{lora_model_id}/sample", response_model=TaskStarted)
def sample(state: State, lora_model_id: str):
    """A new sample of an imported LoRA model, kept in its folder."""
    lora_model = imported(state, lora_model_id)
    if state.tasks.busy:
        raise BusinessError(t("models.sample_waits_for_the_current_task"))
    return started(state.start(model_sample_payload(lora_model, state.bases())))


@router.get(
    "/v1/lora-models/{lora_model_id}/preview",
    response_class=FileResponse,
    responses={200: {"content": {"audio/wav": {}}}},
)
def preview(state: State, lora_model_id: str):
    """The LoRA model's sample audio."""
    lora_model = state.lora_model(lora_model_id)
    path = Path(lora_model["preview"]) if lora_model.get("preview") else None
    if path is None or not path.is_file():
        raise ApiError(404, t("api.unknown_audio"))
    return FileResponse(path)


@router.get(
    "/v1/lora-models/{lora_model_id}/avatar",
    response_class=FileResponse,
    responses={200: {"content": {"image/png": {}}}},
)
def lora_model_avatar(state: State, lora_model_id: str):
    """The model's picture; a trained model's is its project's."""
    return avatar_response(Path(state.lora_model(lora_model_id)["avatar_folder"]))


@router.put("/v1/lora-models/{lora_model_id}/avatar", response_model=AvatarState)
def set_lora_model_avatar(state: State, lora_model_id: str, body: SetAvatar):
    """An imported model's picture; a trained model takes its project's."""
    folder = Path(imported(state, lora_model_id)["folder"])
    write_avatar(Path(body.path), (body.left, body.top, body.width, body.height), folder)
    return {"avatar": avatar_version(folder)}


@router.delete("/v1/lora-models/{lora_model_id}/avatar", response_model=AvatarState)
def remove_lora_model_avatar(state: State, lora_model_id: str):
    remove_avatar(Path(imported(state, lora_model_id)["folder"]))
    return {"avatar": None}
