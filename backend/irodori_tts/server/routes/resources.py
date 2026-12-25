"""Model downloads: the codec and shared files, base models and their variants, speech
recognition add-ons and models, and model packs for machines without a connection."""

from __future__ import annotations

from pathlib import Path
from typing import Literal

from fastapi import APIRouter
from fastapi.concurrency import run_in_threadpool
from pydantic import BaseModel

from irodori_tts.desktop import asr, base_models, model_files, pytorch_layer
from irodori_tts.desktop.messages import BusinessError, t
from irodori_tts.desktop.resources import resource_state

from ..common import Accepted, State, TaskStarted, json_value, started
from ..errors import ApiError

router = APIRouter(tags=["resources"])


class InstalledBaseView(BaseModel):
    # What deleting it frees.
    bytes: int
    id: str
    name: str
    source: str
    repo: str | None
    revision: str | None
    has_standard: bool
    variants: list[str]


class DownloadView(BaseModel):
    key: str
    title: str | dict
    tier: str
    reason: str | dict
    backend: str | None
    base: str | None
    variant: str | None
    size: int
    missing_size: int
    installed: bool


class PytorchSourceView(BaseModel):
    key: str
    host: str


class ResourcesResponse(BaseModel):
    ready: bool
    speech_ready: bool
    # Workers can import torch: the compute environment is in place (always in a checkout).
    compute_ready: bool
    # The sites PyTorch can download from, in the order they are tried after the chosen one.
    pytorch_sources: list[PytorchSourceView]
    size_gb: float | None
    bases: list[InstalledBaseView]
    downloads: list[DownloadView]
    disk_free: int


def base_view(base) -> dict:
    return {
        "id": base.id,
        "bytes": base_models.installed_size(base),
        "name": base.name,
        "source": base.source,
        "repo": base.repo,
        "revision": base.revision,
        "has_standard": base.has_standard,
        "variants": sorted(base.variants),
    }


PYTORCH_KEY = "pytorch"


def pytorch_view() -> dict:
    """The compute environment as the first required download."""
    status = pytorch_layer.status()
    return {
        "key": PYTORCH_KEY,
        "title": json_value(t("pytorch.title")),
        "tier": "speech",
        "reason": json_value(t("pytorch.reason", label=status["label"])),
        "backend": None,
        "base": None,
        "variant": None,
        "size": status["size"],
        "missing_size": status["missing_size"],
        "installed": status["ready"],
    }


@router.get("/v1/resources", response_model=ResourcesResponse)
def resources(state: State):
    root = state.resource_root
    ready, size = resource_state(root)
    items = model_files.downloads(root)
    compute = pytorch_view()
    return {
        "ready": ready,
        "speech_ready": model_files.speech_ready(root),
        "compute_ready": compute["installed"],
        "pytorch_sources": pytorch_layer.sources(),
        "size_gb": size,
        "bases": [base_view(base) for base in state.bases()],
        "downloads": [compute]
        + [
            {
                "key": item.key,
                "title": json_value(item.title),
                "tier": item.tier,
                "reason": json_value(item.reason),
                "backend": item.backend,
                "base": item.base,
                "variant": item.variant,
                "size": item.size,
                "missing_size": item.missing_size(),
                "installed": item.ready(),
            }
            for item in items
        ],
        "disk_free": model_files.disk_free(state.root),
    }


class DownloadRequest(BaseModel):
    """Keys of `downloads`: bases, variants and speech recognition backends."""

    keys: list[str]


def pytorch_payload(settings: dict, **extra) -> dict:
    layer = pytorch_layer.layer_root()
    if layer is None:
        raise BusinessError(t("api.nothing_to_download"))
    return {
        "kind": "pytorch",
        "layer": str(layer),
        "order": pytorch_layer.source_order(pytorch_layer.chosen_source(settings)),
        **extra,
    }


def download_payload(keys: list[str], root: Path, settings: dict | None = None) -> dict | None:
    """The chain of tasks that brings these downloads: the compute environment first, then
    add-ons, then the shared files and bases, then models and variants."""
    pytorch = PYTORCH_KEY in keys and not pytorch_layer.ready()
    keys = [key for key in keys if key != PYTORCH_KEY]
    payload = _model_payload(keys, root)
    if pytorch:
        payload = pytorch_payload(settings or {}, **({"then": payload} if payload else {}))
    return payload


def _model_payload(keys: list[str], root: Path) -> dict | None:
    known = {item.key: item for item in model_files.downloads(root)}
    items = []
    for key in keys:
        if key not in known:
            raise ApiError(404, t("api.unknown_download", download=key))
        items.append(known[key])
    backends = [asr.backend_for(item.backend) for item in items if item.backend]
    payload = None
    model_keys = [backend.key for backend in backends]
    # An installed variant chosen to bring back the shared files is not fetched again.
    model_keys += [item.key for item in items if item.variant and not item.base_installed()]
    if model_keys:
        payload = {"kind": "models", "backends": model_keys}
    # A variant installs with or without its base; the resources task brings the shared
    # files every base needs, before any base or variant.
    bases = []
    for item in items:
        if item.base and not item.variant and item.base not in bases:
            bases.append(item.base)
    if bases or (any(item.variant for item in items) and not model_files.shared_ready()):
        payload = {"kind": "resources", "bases": bases, **({"then": payload} if payload else {})}
    if missing := asr.missing_addons(backends):
        payload = {"kind": "addon", "keys": missing, **({"then": payload} if payload else {})}
    return payload


@router.post("/v1/resources/downloads", response_model=TaskStarted)
def download(state: State, body: DownloadRequest):
    payload = download_payload(body.keys, state.resource_root, state.store.settings)
    if payload is None:
        raise BusinessError(t("api.nothing_to_download"))
    return started(state.start(payload))


class PytorchImportRequest(BaseModel):
    """Wheel files of the compute environment on this machine."""

    files: list[str]


@router.post("/v1/resources/pytorch/import", response_model=TaskStarted)
def import_pytorch(state: State, body: PytorchImportRequest):
    if not body.files:
        raise BusinessError(t("api.nothing_to_download"))
    return started(state.start(pytorch_payload(state.store.settings, files=body.files)))


@router.post("/v1/resources/verify", response_model=TaskStarted)
def verify(state: State):
    """Check every downloaded file against its recorded hash."""
    return started(state.start({"kind": "resources", "verify": True}))


@router.post("/v1/resources/repair", response_model=TaskStarted)
def repair(state: State):
    """Download again what the check found damaged."""
    return started(state.start({"kind": "resources", "repair": True}))


@router.post("/v1/resources/bases/{base_id}/update", response_model=TaskStarted)
def update_base(state: State, base_id: str):
    """Move a catalog base to the newest revision of its repository."""
    return started(state.start({"kind": "resources", "bases": [base_id], "update": True}))


@router.delete("/v1/resources/bases/{base_id}", response_model=Accepted)
async def remove_base(state: State, base_id: str):
    base = next((b for b in state.bases() if b.id == base_id), None)
    if base is None:
        raise ApiError(404, t("api.unknown_base"))
    root = state.resource_root

    def remove():
        if base.source == "imported":
            base_models.delete_imported(root, base)
        else:
            base_models.remove_catalog_files(root, base)

    # No task starts until the files are gone; the resident worker lets go of the checkpoint.
    async with state.exclusive_files() as released:
        if not released:
            raise BusinessError(t("models.compute_process_still_holds_the_files"))
        await run_in_threadpool(remove)
    return {}


class AddonView(BaseModel):
    key: str
    ready: bool
    size: int
    download_size: int
    replaces: bool


class NeededDownload(BaseModel):
    key: str
    title: str | dict
    size: int


class AsrBackendView(BaseModel):
    key: str
    title: str
    addon: str | None
    vram: float
    size: int
    models_ready: bool
    # Its models are downloaded and its add-on installed.
    ready: bool
    # What it still needs before it can be used.
    missing: list[NeededDownload]
    # What deleting it frees, with an add-on nothing else needs then.
    frees: int
    # Whether that add-on, a whole folder, goes with it.
    removes_addon: bool
    recommended: bool
    # The part it is recommended for; null for a model that is not recommended.
    recommended_as: Literal["main", "check"] | None
    hint: str | dict


class AsrResponse(BaseModel):
    # The saved choice; `check` may be "none".
    main: str
    check: str
    # What a transcription uses now: the saved choice as far as it is installed. Null when no
    # model is.
    use_main: str | None
    use_check: str
    addons: list[AddonView]
    backends: list[AsrBackendView]


@router.get("/v1/asr", response_model=AsrResponse)
def speech_recognition(state: State):
    main, check = asr.choice(state.store.settings)
    use_main, use_check = asr.usable_choice(state.store.settings)
    return {
        "use_main": use_main,
        "use_check": use_check,
        "main": main,
        "check": check,
        "addons": [
            {
                "key": key,
                **asr.addon_state(key),
                "download_size": spec.size,
                "replaces": spec.replaces,
            }
            for key, spec in asr.ADDONS.items()
        ],
        "backends": [
            {
                "key": backend.key,
                "title": backend.title,
                "addon": backend.addon,
                "vram": backend.vram,
                "size": backend.size,
                "models_ready": not asr.missing_models([backend]),
                "ready": asr.installed(backend),
                "missing": json_value(asr.missing_downloads([backend])),
                "frees": asr.removal_size(backend),
                "removes_addon": asr.spare_addon(backend) is not None,
                "recommended": backend.recommended_as is not None,
                "recommended_as": backend.recommended_as,
                "hint": json_value(backend.hint),
            }
            for backend in asr.BACKENDS
        ],
    }


def require_files_free(state: State) -> None:
    """Before speech recognition files go: nothing downloads, and no transcription runs."""
    if state.downloads.busy or (state.tasks.busy and state.tasks.current["kind"] == "transcribe"):
        state.require_all_idle()


@router.delete("/v1/asr/addons/{key}", response_model=Accepted)
def remove_addon(state: State, key: str):
    if key not in asr.ADDONS:
        raise ApiError(404, t("api.not_found"))
    # No task starts until the files are gone.
    with state.tasks.lock:
        require_files_free(state)
        asr.remove_addon(key)
    return {}


@router.delete("/v1/asr/models/{key}", response_model=Accepted)
def remove_asr_models(state: State, key: str):
    """Delete a speech recognition model, and its add-on when no other installed one needs it."""
    if key not in asr.BACKEND_BY_KEY:
        raise ApiError(404, t("api.not_found"))
    with state.tasks.lock:
        require_files_free(state)
        asr.remove_backend(asr.backend_for(key))
    return {}


class PackImportRequest(BaseModel):
    source: str


@router.post("/v1/model-packs/import", response_model=TaskStarted)
def import_pack(state: State, body: PackImportRequest):
    """Import model files on this machine: an Irodori TTS base model (folder or checkpoint),
    or the files of the models the app downloads (a folder, a zip or 7z, or one file), as
    downloaded from their repositories or exported by another copy of the app."""
    return started(state.start({"kind": "import_models", "source": body.source}))


class PackExportRequest(BaseModel):
    destination: str


@router.post("/v1/model-packs/export", response_model=TaskStarted)
def export_pack(state: State, body: PackExportRequest):
    """Every downloaded model into one zip, for someone who cannot download."""
    items = [item for item in model_files.downloads(state.resource_root) if item.installed()]
    imported = [
        base
        for base in state.bases()
        if base.source == "imported" and base.checkpoint and Path(base.checkpoint).is_file()
    ]
    if not items and not imported:
        raise BusinessError(t("models.nothing_to_export"))
    keys = [item.key for item in items] + [f"imported:{base.id}" for base in imported]
    return started(
        state.start({"kind": "export_models", "keys": keys, "destination": body.destination})
    )
