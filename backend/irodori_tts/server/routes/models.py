"""Voices: trained runs with a complete checkpoint and imported models; importing,
exporting, renaming and deleting them, and their samples."""

from __future__ import annotations

from pathlib import Path

from fastapi import APIRouter
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from irodori_tts.desktop.avatars import avatar_version, remove_avatar, write_avatar
from irodori_tts.desktop.exports import export_voice, import_voice, voice_candidates
from irodori_tts.desktop.messages import BusinessError, t
from irodori_tts.desktop.storage import project_lock, read_json, remove_tree, write_json
from irodori_tts.desktop.voices import model_sample_payload

from ..common import Accepted, Record, State, TaskStarted, json_value, started
from ..errors import ApiError
from ..state import ServerState
from .projects import AvatarState, SetAvatar, avatar_response

router = APIRouter(tags=["models"])


class Voice(Record):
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


class VoiceList(BaseModel):
    voices: list[Voice]


def voice_view(voice: dict) -> dict:
    view = json_value(voice)
    # Locations the page has no use for stay in the backend.
    view["avatar"] = avatar_version(Path(voice["avatar_folder"]))
    for key in ("adapter", "folder", "avatar_folder", "metadata", "project_root", "base"):
        view.pop(key, None)
    step = view.get("step")
    view["step"] = step if isinstance(step, int) else None
    return view


@router.get("/v1/models", response_model=VoiceList)
def list_voices(state: State):
    return {"voices": [voice_view(voice) for voice in state.voice_entries().values()]}


@router.get("/v1/models/{voice_id}", response_model=Voice)
def get_voice(state: State, voice_id: str):
    return voice_view(state.voice(voice_id))


def imported(state: ServerState, voice_id: str) -> dict:
    voice = state.voice(voice_id)
    if voice["source"] != "imported":
        raise ApiError(409, t("api.not_an_imported_voice"))
    return voice


class RenameVoice(BaseModel):
    name: str = Field(min_length=1, max_length=200)


@router.patch("/v1/models/{voice_id}", response_model=Voice)
def rename(state: State, voice_id: str, body: RenameVoice):
    """Rename an imported voice (a trained one takes its run's name)."""
    voice = imported(state, voice_id)
    record = read_json(Path(voice["metadata"])) or {}
    record["name"] = body.name.strip()
    write_json(Path(voice["metadata"]), record)
    return voice_view(state.voice(voice_id))


class ExportVoice(BaseModel):
    destination: str


@router.post("/v1/models/{voice_id}/export", response_model=Accepted)
def export(state: State, voice_id: str, body: ExportVoice):
    """Package the voice's adapter and settings as a .irovoice file."""
    voice = state.voice(voice_id)
    adapter = Path(voice["adapter"])
    run = {**(read_json(Path(voice["metadata"])) or {}), "checkpoint": adapter.name}
    export_voice(
        adapter.parent,
        run,
        Path(body.destination),
        Path(voice["folder"]),
        avatar=Path(voice["avatar_folder"]),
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


@router.post("/v1/models/import/candidates", response_model=CandidateList)
def candidates(state: State, body: ImportSource):
    """The voices a package or folder holds, and why any of them cannot be used here."""
    found = voice_candidates(Path(body.source), state.root / "voices", state.bases())
    return {"candidates": json_value(found)}


class ImportVoice(BaseModel):
    source: str
    folder: str | None = None


@router.post("/v1/models/import", response_model=Voice)
def import_one(state: State, body: ImportVoice):
    """Import one voice of a package (`folder` names which, when it holds several)."""
    folder = import_voice(Path(body.source), state.root / "voices", body.folder, state.bases())
    return voice_view(state.voice(Path(folder).name))


@router.delete("/v1/models/{voice_id}", response_model=Accepted)
async def delete(state: State, voice_id: str):
    """Delete an imported voice's files. A trained voice goes with its run."""
    voice = imported(state, voice_id)
    root = state.root
    directory = Path(voice["adapter"])

    def remove():
        with project_lock(root):
            remove_tree(root, directory)

    # No task starts until the files are gone; the resident worker lets go of the adapter.
    async with state.tasks.exclusive() as released:
        if not released:
            raise BusinessError(t("library_page.compute_process_still_holds_the_files"))
        await run_in_threadpool(remove)
    return {}


@router.post("/v1/models/{voice_id}/sample", response_model=TaskStarted)
def sample(state: State, voice_id: str):
    """A new sample of an imported voice, kept in its folder."""
    voice = imported(state, voice_id)
    if state.tasks.busy:
        raise BusinessError(t("library_page.sample_waits_for_the_current_task"))
    return started(state.start(model_sample_payload(voice, state.bases())))


@router.get(
    "/v1/models/{voice_id}/preview",
    response_class=FileResponse,
    responses={200: {"content": {"audio/wav": {}}}},
)
def preview(state: State, voice_id: str):
    """The voice's sample audio."""
    voice = state.voice(voice_id)
    path = Path(voice["preview"]) if voice.get("preview") else None
    if path is None or not path.is_file():
        raise ApiError(404, t("api.unknown_audio"))
    return FileResponse(path)


@router.get(
    "/v1/models/{voice_id}/avatar",
    response_class=FileResponse,
    responses={200: {"content": {"image/png": {}}}},
)
def voice_avatar(state: State, voice_id: str):
    """The model's picture; a trained model's is its project's."""
    return avatar_response(Path(state.voice(voice_id)["avatar_folder"]))


@router.put("/v1/models/{voice_id}/avatar", response_model=AvatarState)
def set_voice_avatar(state: State, voice_id: str, body: SetAvatar):
    """An imported model's picture; a trained model takes its project's."""
    folder = Path(imported(state, voice_id)["folder"])
    write_avatar(Path(body.path), (body.left, body.top, body.width, body.height), folder)
    return {"avatar": avatar_version(folder)}


@router.delete("/v1/models/{voice_id}/avatar", response_model=AvatarState)
def remove_voice_avatar(state: State, voice_id: str):
    remove_avatar(Path(imported(state, voice_id)["folder"]))
    return {"avatar": None}
