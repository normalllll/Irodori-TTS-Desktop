"""Projects (a model being trained) and their recordings, transcription and preprocessing."""

from __future__ import annotations

from datetime import UTC, datetime
from pathlib import Path

import soundfile as sf
from fastapi import APIRouter
from fastapi.responses import FileResponse, Response
from pydantic import BaseModel, Field

from irodori_tts.desktop import asr
from irodori_tts.desktop.avatars import (
    AVATAR_FILE,
    avatar_version,
    preview_png,
    remove_avatar,
    write_avatar,
)
from irodori_tts.desktop.exports import export_project, import_project
from irodori_tts.desktop.materials import (
    AUDIO_SUFFIXES,
    PEAK_COUNT,
    adopt_check,
    check_text,
    edit_material,
    import_materials,
    include_materials,
    mark_reviewed,
    material_issues,
    needs_review,
    not_japanese,
    project_peaks,
    remove_materials,
    set_voice_captions,
    text_edited,
    text_protected,
    transcript_state,
    transcript_template,
)
from irodori_tts.desktop.messages import BusinessError, fmt, t
from irodori_tts.desktop.splitting import MAX_SEGMENT
from irodori_tts.desktop.storage import (
    PREPROCESSED,
    UnconfirmedProject,
    create_project,
    delete_project,
    load_project,
    project_lock,
    save_project,
    within,
)
from irodori_tts.desktop.training import initialization_current

from ..common import Accepted, Record, State, TaskStarted, json_value, project_root, started
from ..errors import ApiError
from ..state import ServerState

router = APIRouter(tags=["projects"])


class Material(Record):
    id: str
    file_name: str
    path: str
    text: str
    style_captions: list[str]
    included: bool
    duration: float | None = None
    error: str | dict | None = None
    needs_review: bool = False
    # What the second recognizer heard, when it differs from the text.
    check_text: str | None = None
    # Speech recognition heard another language; the speech model only speaks Japanese.
    not_japanese: bool = False
    # The audio's content hash; its waveform outline is drawn from it.
    sha256: str | None = None
    # A person wrote, changed or checked the text; null when that was never recorded.
    edited: bool | None = None
    # Transcribing it again would, or might, replace a person's words.
    protected: bool = False
    # Listed by a transcription that is still running: the text is not final (or not there).
    transcribing: bool = False


class ProjectSummary(BaseModel):
    id: str
    name: str
    root: str
    created: str
    count: int
    included: int
    duration: float
    needs_review: int
    initialized: bool
    busy: bool
    # When the project or one of its training runs last changed.
    updated: str
    # Changes with the project's own picture; None when it has none.
    avatar: str | None = None


class Project(Record):
    id: str
    name: str
    root: str
    created: str
    revision: int
    voice_captions: list[str]
    materials: list[Material]
    initialization: dict | None = None
    initialized: bool
    busy: bool
    avatar: str | None = None


class UnavailableProject(BaseModel):
    """A listed project that cannot be opened."""

    # The place in the list it is addressed by.
    location: str
    root: str
    id: str | None
    name: str
    # "missing": its folder is not there; "unreadable": it is, and `error` says what is wrong.
    reason: str
    error: str | dict | None = None


class UnlistedProject(BaseModel):
    """A project in the project folder that is not on the list."""

    id: str
    name: str
    root: str


class ProjectList(BaseModel):
    projects: list[ProjectSummary]
    unavailable: list[UnavailableProject]
    unlisted: list[UnlistedProject]


def is_busy(state: ServerState, root: Path) -> bool:
    return state.project_busy(root)


def last_change(root: Path) -> str:
    """The latest change to the project file or a run's record, as an ISO time."""
    times = []
    for path in (root / "project.json", *(root / "runs").glob("*/run.json")):
        try:
            times.append(path.stat().st_mtime)
        except OSError:
            continue
    return datetime.fromtimestamp(max(times, default=0), UTC).isoformat()


def summary(state: ServerState, root: Path, project: dict) -> dict:
    materials = project.get("materials") or []
    included = [item for item in materials if item.get("included")]
    return {
        "id": project["id"],
        "name": project["name"],
        "root": str(root),
        "created": project.get("created", ""),
        "count": len(materials),
        "included": len(included),
        "duration": sum(item.get("duration") or 0 for item in included),
        "needs_review": sum(1 for item in materials if needs_review(item)),
        "initialized": initialization_current(project),
        "busy": is_busy(state, root),
        "updated": last_change(root),
        "avatar": avatar_version(root),
    }


def project_view(state: ServerState, root: Path, project: dict | None = None) -> dict:
    project = project or load_project(root)
    busy = is_busy(state, root)
    view = json_value(project)
    view["root"] = str(root)
    view["voice_captions"] = project.get("voice_captions") or []
    view["materials"] = [
        {
            **json_value(item),
            "text": item.get("text") or "",
            "style_captions": item.get("style_captions") or [],
            "needs_review": needs_review(item),
            "check_text": check_text(item) or None,
            "not_japanese": not_japanese(item),
            "edited": text_edited(item),
            "protected": text_protected(item),
            # A mark left by a transcription that no longer runs means nothing.
            "transcribing": busy and bool(item.get("transcribing")),
        }
        for item in project.get("materials") or []
    ]
    view["initialized"] = initialization_current(project)
    view["busy"] = busy
    view["avatar"] = avatar_version(root)
    return view


def editable(state: ServerState, root: Path) -> None:
    """Recordings do not change under a task that reads them."""
    if is_busy(state, root):
        raise BusinessError(t("asr.wait_for_the_running_task"))


@router.get("/v1/projects", response_model=ProjectList)
def list_projects(state: State):
    return {
        "projects": [summary(state, root, project) for root, project in state.store.projects()],
        "unavailable": json_value(state.store.unavailable_projects()),
        "unlisted": state.store.unlisted_projects(),
    }


class RelocateProject(BaseModel):
    """`location` as the list of unavailable projects names it, and where the project is now."""

    location: str
    folder: str
    # The user says it is the project, although its name is another one and the list does not
    # know the ID to tell.
    confirmed: bool = False


@router.post("/v1/projects/unavailable/relocate", response_model=Project)
def relocate(state: State, body: RelocateProject):
    """Point the list at the folder a project was moved to. Refused when that folder holds
    another project."""
    folder = Path(body.folder)
    if not (folder / "project.json").is_file():
        raise BusinessError(t("api.no_projects_found"))
    try:
        project = state.store.relocate(body.location, folder, confirmed=body.confirmed)
    except UnconfirmedProject as exc:
        raise ApiError(409, exc.message, unconfirmed=True) from exc
    return project_view(state, folder.resolve(), project)


class ProjectLocation(BaseModel):
    location: str


@router.post("/v1/projects/unavailable/remove", response_model=Accepted)
def remove_unavailable(state: State, body: ProjectLocation):
    """Take a project that cannot be opened off the list; nothing on disk is touched."""
    state.store.drop(body.location)
    return {}


class ProjectIds(BaseModel):
    ids: list[str]


@router.post("/v1/projects/unlisted/ignore", response_model=Accepted)
def ignore_unlisted(state: State, body: ProjectIds):
    """Leave these projects unlisted and do not mention them again."""
    state.store.ignore_projects(body.ids)
    return {}


class CreateProject(BaseModel):
    name: str = Field(min_length=1, max_length=200)


@router.post("/v1/projects", response_model=Project)
def create(state: State, body: CreateProject):
    root = create_project(state.store.project_root(), body.name)
    project = state.store.register(root)
    return project_view(state, root.resolve(), project)


class ImportProject(BaseModel):
    archive: str


@router.post("/v1/projects/import", response_model=Project)
def import_package(state: State, body: ImportProject):
    """Unpack a project package; IDs already in use here are replaced."""
    projects = {project["id"] for _root, project in state.store.projects()}
    runs = {run["id"] for _root, _project, _run_root, run in state.store.runs()}
    root = import_project(
        Path(body.archive), state.store.project_root(), taken_projects=projects, taken_runs=runs
    )
    project = state.store.register(root)
    return project_view(state, root.resolve(), project)


class AddProjects(BaseModel):
    folder: str


@router.post("/v1/projects/open", response_model=ProjectList)
def open_projects(state: State, body: AddProjects):
    """Register an existing project folder, or every project folder inside a folder."""
    folder = Path(body.folder)
    candidates = (
        [folder]
        if (folder / "project.json").is_file()
        else sorted(path.parent for path in folder.glob("*/project.json"))
    )
    added = []
    for root in candidates:
        try:
            state.store.register(root)
            added.append(root.resolve())
        except (OSError, ValueError, BusinessError):
            continue
    if not added:
        raise BusinessError(t("api.no_projects_found"))
    return list_projects(state)


@router.get("/v1/projects/{project_id}", response_model=Project)
def get_project(state: State, project_id: str):
    return project_view(state, project_root(state, project_id))


class RenameProject(BaseModel):
    name: str = Field(min_length=1, max_length=200)


@router.patch("/v1/projects/{project_id}", response_model=Project)
def rename(state: State, project_id: str, body: RenameProject):
    root = project_root(state, project_id)
    if not body.name.strip():
        raise BusinessError(t("storage.enter_a_project_name"))
    with project_lock(root):
        project = load_project(root)
        project["name"] = body.name.strip()
        save_project(root, project)
    return project_view(state, root, project)


@router.delete("/v1/projects/{project_id}", response_model=Accepted)
def delete(state: State, project_id: str, files: bool = False):
    """Take a project off the list; with `files`, delete its folder too. A project whose
    files cannot all be deleted stays on the list, to be deleted again."""
    root = project_root(state, project_id)
    editable(state, root)
    try:
        if files:
            delete_project(root)
    finally:
        if not files or not (root / "project.json").exists():
            state.store.forget(root)
    return {}


class ExportRequest(BaseModel):
    destination: str


@router.post("/v1/projects/{project_id}/export", response_model=Accepted)
def export(state: State, project_id: str, body: ExportRequest):
    root = project_root(state, project_id)
    # The export holds the project lock while it packs; a task writing the project needs it.
    editable(state, root)
    export_project(root, Path(body.destination))
    return {}


# Recordings


class ImportRecordings(BaseModel):
    """With `split`, recordings longer than a clip are cut after the import: their
    transcripts are divided among the clips where speech recognition finds the boundaries."""

    folder: str
    csv: str | None = None
    split: bool = False
    # Cutting needs a transcription model: allows downloading one when none is installed.
    download: bool = False
    # Recordings with a person's words the user agreed to lose, from the refusal's
    # `removes_edited`.
    remove_edited: list[str] = []


class ImportResult(Project):
    imported: list[Material]
    task_id: str | None = None


@router.post("/v1/projects/{project_id}/materials/import", response_model=ImportResult)
def import_recordings(state: State, project_id: str, body: ImportRecordings):
    """Copy the audio of a folder into the project, with transcripts from a CSV (or from
    text files beside the audio)."""
    root = project_root(state, project_id)
    editable(state, root)
    folder = Path(body.folder)
    long = long_recordings(folder) if body.split else []
    # The recognizer only locates the boundaries, so any model will do, and there is nothing
    # to cross-check.
    cutting = {"check": asr.NO_CHECK, "download": body.download}
    if long:
        # Refused before anything is imported, so the recordings never stay uncut.
        state.check_start({"kind": "transcribe"})
        sources = {str(path.resolve()) for path in long}
        replaceable = agreed_losses(
            root, folder, body.remove_edited, split=True, only=sources, divided=True
        )
        state.check_start(transcription_payload(state, root, {"folder": str(folder)}, **cutting))
    items = import_materials(root, folder, Path(body.csv) if body.csv else None)
    task = None
    if long:
        given = {
            item["source"]: {"text": item["text"], "style_captions": item["style_captions"]}
            for item in items
            if item.get("source") in sources
        }
        fields = {
            "folder": str(folder),
            "split": True,
            "only": sorted(sources),
            "given": given,
            # The texts of the whole recordings move on to their clips.
            "replaceable": replaceable
            | {item["id"]: transcript_state(item) for item in items if item["source"] in given},
        }
        task = state.start(transcription_payload(state, root, fields, **cutting))
    view = project_view(state, root)
    ids = {item["id"] for item in items}
    view["imported"] = [item for item in view["materials"] if item["id"] in ids]
    view["task_id"] = task and task["id"]
    return view


def agreed_losses(root: Path, folder: Path, agreed: list[str], **options) -> dict[str, str]:
    """The `transcript_state` of the recordings with a person's words that transcribing the
    folder removes or writes over, once the user agreed to lose every one of them. Refused with
    their ids otherwise."""
    lost = asr.edited_losses(root, folder, **options)
    if {item["id"] for item in lost} - set(agreed):
        raise ApiError(
            409,
            t("asr.removes_edited_recordings", count=len(lost)),
            removes_edited=[item["id"] for item in lost],
        )
    return {item["id"]: transcript_state(item) for item in lost}


def long_recordings(folder: Path) -> list[Path]:
    """The audio files in folder longer than a training clip."""
    found = []
    for path in sorted(folder.rglob("*")):
        if path.suffix.lower() not in AUDIO_SUFFIXES or not path.is_file():
            continue
        try:
            info = sf.info(path)
        except Exception:
            continue
        if info.frames / info.samplerate > MAX_SEGMENT:
            found.append(path)
    return found


def transcription_payload(
    state: ServerState, root: Path, fields: dict, *, main=None, check=None, download=False
) -> dict:
    """A transcription task for the project. Models that are not named are the saved ones as
    far as they are installed. What is still missing is downloaded first when `download` says
    the user agreed to it; otherwise the request is refused with the list."""
    usable_main, usable_check = asr.usable_choice(state.store.settings)
    if main is None:
        main = usable_main or asr.choice(state.store.settings)[0]
        if main == check:
            check = None
    if check is None:
        check = usable_check if usable_check != main else asr.NO_CHECK
    backends = asr.selection(main, check)
    missing = asr.missing_downloads(backends)
    if missing and not download:
        names = ", ".join(dict.fromkeys(str(item["title"]) for item in missing))
        raise ApiError(
            409,
            t("asr.needs_download", names=fmt(names, "", -1)),
            needs_download=json_value(missing),
        )
    payload = {
        "kind": "transcribe",
        "project": str(root),
        "folder": None,
        "materials": None,
        "main": main,
        "check": None if check == asr.NO_CHECK else check,
        "split": False,
        "addons": asr.required_addons(backends),
        **fields,
    }
    # Each step that is needed runs first and queues the next: add-on, models, transcription.
    if missing := [b.key for b in backends if asr.missing_models([b])]:
        payload = {"kind": "models", "project": str(root), "backends": missing, "then": payload}
    if missing := asr.missing_addons(backends):
        payload = {"kind": "addon", "project": str(root), "keys": missing, "then": payload}
    return payload


class EditRecording(BaseModel):
    """Fields left out keep their values."""

    text: str | None = None
    style_captions: list[str] | None = None
    included: bool | None = None
    reviewed: bool = False


@router.patch("/v1/projects/{project_id}/materials/{material_id}", response_model=Material)
def edit(state: State, project_id: str, material_id: str, body: EditRecording):
    root = project_root(state, project_id)
    editable(state, root)
    item = next((m for m in load_project(root)["materials"] if m["id"] == material_id), None)
    if item is None:
        raise ApiError(404, t("api.unknown_material"))
    edit_material(
        root,
        material_id,
        text=body.text if body.text is not None else item.get("text", ""),
        style_captions=body.style_captions
        if body.style_captions is not None
        else item.get("style_captions") or [],
        included=body.included if body.included is not None else item["included"],
        reviewed=body.reviewed,
    )
    view = project_view(state, root)
    return next(m for m in view["materials"] if m["id"] == material_id)


class RecordingIds(BaseModel):
    ids: list[str]


class Count(BaseModel):
    count: int


@router.post("/v1/projects/{project_id}/materials/remove", response_model=Count)
def remove(state: State, project_id: str, body: RecordingIds):
    root = project_root(state, project_id)
    editable(state, root)
    return {"count": remove_materials(root, body.ids)}


@router.post("/v1/projects/{project_id}/materials/reviewed", response_model=Count)
def reviewed(state: State, project_id: str, body: RecordingIds):
    """Mark transcripts as read: they no longer need review."""
    root = project_root(state, project_id)
    editable(state, root)
    return {"count": mark_reviewed(root, body.ids)}


@router.post("/v1/projects/{project_id}/materials/adopt-check", response_model=Count)
def adopt(state: State, project_id: str, body: RecordingIds):
    """Take what the second recognizer heard as the transcript of these recordings."""
    root = project_root(state, project_id)
    editable(state, root)
    return {"count": adopt_check(root, body.ids)}


class IncludeRecordings(BaseModel):
    ids: list[str]
    included: bool


@router.post("/v1/projects/{project_id}/materials/included", response_model=Count)
def include(state: State, project_id: str, body: IncludeRecordings):
    """Train on these recordings, or leave them out; one with a problem stays out."""
    root = project_root(state, project_id)
    editable(state, root)
    return {"count": include_materials(root, body.ids, body.included)}


@router.get(
    "/v1/projects/{project_id}/materials/{material_id}/audio",
    response_class=FileResponse,
    responses={200: {"content": {"audio/wav": {}}}},
)
def recording_audio(state: State, project_id: str, material_id: str):
    root = project_root(state, project_id)
    item = next((m for m in load_project(root)["materials"] if m["id"] == material_id), None)
    if item is None:
        raise ApiError(404, t("api.unknown_material"))
    path = within(root, item["path"])
    if not path.is_file():
        raise ApiError(404, t("api.unknown_audio"))
    return FileResponse(path)


class Peaks(BaseModel):
    """Waveform outlines by recording id: `count` (min, max) pairs of signed bytes (-127 to
    127 for -1 to 1), interleaved, in base64; empty when the audio cannot be read."""

    count: int
    peaks: dict[str, str]


@router.get("/v1/projects/{project_id}/peaks", response_model=Peaks)
def peaks(state: State, project_id: str):
    """The outline of every recording, for the recordings list. Ones not drawn yet (or drawn
    from audio since replaced) are drawn now."""
    root = project_root(state, project_id)
    return {"count": PEAK_COUNT, "peaks": project_peaks(root, load_project(root))}


class VoiceCaptions(BaseModel):
    captions: list[str]


@router.put("/v1/projects/{project_id}/voice-captions", response_model=VoiceCaptions)
def voice_captions(state: State, project_id: str, body: VoiceCaptions):
    """The model's voice captions, which every recording trains with."""
    root = project_root(state, project_id)
    editable(state, root)
    return {"captions": set_voice_captions(root, body.captions)}


@router.get(
    "/v1/transcript-template",
    response_class=Response,
    responses={200: {"content": {"text/csv": {}}}},
)
def template():
    """A transcript CSV to fill in (file_name, text, style_caption)."""
    return Response(
        transcript_template().encode("utf-8"),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": 'attachment; filename="transcripts.csv"'},
    )


class TranscribeRequest(BaseModel):
    """Transcribe the audio of a folder into new recordings, or `materials` again. The models
    are the saved choice as far as it is installed, unless named here."""

    folder: str | None = None
    materials: list[str] | None = None
    main: str | None = None
    # "none" runs no cross-check.
    check: str | None = None
    split: bool = False
    # The user agreed to download the models and add-ons that are missing.
    download: bool = False
    # Also replace transcripts a person wrote or checked, or that may be.
    replace_edited: bool = False
    # For a folder: recordings with a person's words the user agreed to lose, from the
    # refusal's `removes_edited`.
    remove_edited: list[str] = []


@router.post("/v1/projects/{project_id}/transcribe", response_model=TaskStarted)
def transcribe(state: State, project_id: str, body: TranscribeRequest):
    root = project_root(state, project_id)
    if not body.folder and not body.materials:
        raise BusinessError(t("page_models.select_a_recording_first"))
    materials = body.materials
    replaceable = {}
    if materials:
        wanted = set(materials)
        found = [
            item
            for item in load_project(root)["materials"]
            if item["id"] in wanted and (body.replace_edited or not text_protected(item))
        ]
        if not found and not body.replace_edited:
            raise ApiError(409, t("asr.only_edited_recordings"))
        # The texts as they are now: one edited before the task writes to it is kept.
        replaceable = {item["id"]: transcript_state(item) for item in found}
        if found:
            materials = [item["id"] for item in found]
    else:
        state.check_start({"kind": "transcribe"})
        replaceable = agreed_losses(root, Path(body.folder), body.remove_edited, split=body.split)
    fields = {
        "folder": body.folder,
        "materials": materials,
        "split": body.split if body.folder else False,
        "replaceable": replaceable,
    }
    payload = transcription_payload(
        state, root, fields, main=body.main, check=body.check, download=body.download
    )
    return started(state.start(payload))


# Preprocessing


class Issue(BaseModel):
    material_id: str | None
    file_name: str | None
    reason: str | dict


class IssueList(BaseModel):
    issues: list[Issue]


@router.get("/v1/projects/{project_id}/material-issues", response_model=IssueList)
def issues(state: State, project_id: str):
    """Every reason the included recordings and voice captions cannot be preprocessed, all
    at once; empty when preprocessing can start."""
    root = project_root(state, project_id)
    project = load_project(root)
    items = [item for item in project["materials"] if item["included"]]
    found = material_issues(root, items, project.get("voice_captions") or [])
    return {
        "issues": [
            {
                "material_id": item["id"] if item else None,
                "file_name": item.get("file_name") if item else None,
                "reason": json_value(reason),
            }
            for item, reason in found
        ]
    }


class TrainAfter(BaseModel):
    """The run to create and train once preprocessing completes."""

    name: str
    values: dict
    base: str | None = None


class InitializeRequest(BaseModel):
    train: TrainAfter | None = None


@router.post("/v1/projects/{project_id}/initialize", response_model=TaskStarted)
def initialize(state: State, project_id: str, body: InitializeRequest):
    """Preprocess the included recordings into training data. A project that was prepared
    before is prepared again from the current recordings."""
    root = project_root(state, project_id)
    project = load_project(root)
    rebuilding = (
        project.get("initialization") is not None
        or (root / PREPROCESSED).exists()
        or (root / "temp/initialization").exists()
    )
    payload = {"kind": "initialize", "project": str(root), "rebuild": rebuilding}
    if body.train is not None:
        payload["train"] = body.train.model_dump()
    return started(state.start(payload))


class AvatarSource(BaseModel):
    path: str


@router.post(
    "/v1/images/preview",
    response_class=Response,
    responses={200: {"content": {"image/png": {}}}},
)
def image_preview(body: AvatarSource):
    """A picture on this computer, upright and scaled down, to choose a crop from."""
    return Response(preview_png(Path(body.path)), media_type="image/png")


class SetAvatar(BaseModel):
    """A picture and the part of it to keep, each edge a fraction of its width or height."""

    path: str
    left: float = Field(ge=0, le=1)
    top: float = Field(ge=0, le=1)
    width: float = Field(gt=0, le=1)
    height: float = Field(gt=0, le=1)


class AvatarState(BaseModel):
    avatar: str | None = None


def avatar_response(folder: Path) -> FileResponse:
    path = folder / AVATAR_FILE
    if not path.is_file():
        raise ApiError(404, t("avatars.no_avatar"))
    return FileResponse(path, media_type="image/png", headers={"Cache-Control": "no-cache"})


@router.get(
    "/v1/projects/{project_id}/avatar",
    response_class=FileResponse,
    responses={200: {"content": {"image/png": {}}}},
)
def project_avatar(state: State, project_id: str):
    return avatar_response(project_root(state, project_id))


@router.put("/v1/projects/{project_id}/avatar", response_model=AvatarState)
def set_project_avatar(state: State, project_id: str, body: SetAvatar):
    """The project's picture, which every model trained in it shows."""
    root = project_root(state, project_id)
    with project_lock(root):
        write_avatar(Path(body.path), (body.left, body.top, body.width, body.height), root)
    return {"avatar": avatar_version(root)}


@router.delete("/v1/projects/{project_id}/avatar", response_model=AvatarState)
def remove_project_avatar(state: State, project_id: str):
    root = project_root(state, project_id)
    with project_lock(root):
        remove_avatar(root)
    return {"avatar": None}
