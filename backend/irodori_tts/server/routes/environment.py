"""The machine the app runs on, the data folder and what it holds, and the settings."""

from __future__ import annotations

from pathlib import Path
from typing import Literal

from fastapi import APIRouter
from pydantic import BaseModel, Field, StrictBool, StrictInt, StrictStr

from irodori_tts.desktop import APP_VERSION, asr, messages, pytorch_layer
from irodori_tts.desktop.exports import cuda_of, storage_entries
from irodori_tts.desktop.messages import BusinessError, t
from irodori_tts.desktop.paths import REPO
from irodori_tts.desktop.resources import (
    cache_root,
    hf_home,
    long_paths_enabled,
    paths_too_long,
)
from irodori_tts.desktop.storage import project_lock, remove_tree

from ..common import Accepted, Record, State, json_value
from ..errors import ApiError
from ..external import sync_external

router = APIRouter(tags=["environment"])


class Gpu(BaseModel):
    name: str
    driver: str
    total_mib: int
    used_mib: int
    compute_cap: float | None = None


class DeviceReport(BaseModel):
    gpu: Gpu | None = None
    gpu_error: dict | str | None = None
    torch: str | None = None
    cuda: str | None = None
    python: str
    system: str
    cpu: str | None = None
    memory: int | None = None


class EnvironmentResponse(BaseModel):
    version: str
    device: DeviceReport
    card_memory_gb: int | None
    data_root: str
    cache_root: str
    long_paths: bool
    paths_too_long: list[str]
    settings_notice: dict | str | None = None
    # What could not be converted from an earlier version's data folder at this start.
    data_notice: dict | str | None = None


@router.get("/v1/environment", response_model=EnvironmentResponse)
def environment(state: State, refresh: bool = False):
    """GPU and card memory, versions and folders. The device is looked at once and kept;
    `refresh` looks again."""
    report = dict(state.device_info(refresh=refresh))
    report["cuda"] = cuda_of(report.get("torch"))
    cache, models = cache_root(REPO), hf_home()
    return {
        "version": APP_VERSION,
        "device": json_value(report),
        "card_memory_gb": state.card_memory(),
        "data_root": str(state.root),
        # HF_HOME can keep the models outside the cache folder.
        "cache_root": str(cache if models.is_relative_to(cache) else models),
        "long_paths": long_paths_enabled(),
        "paths_too_long": [str(path) for path in paths_too_long(state.root, cache)],
        "settings_notice": json_value(state.store.notice),
        "data_notice": json_value(state.data_notice),
    }


class StorageEntry(Record):
    id: str
    path: str
    kind_id: str
    project: str | dict
    bytes: int
    referenced: bool = False


class StorageList(BaseModel):
    entries: list[StorageEntry]
    total: int


@router.get("/v1/storage", response_model=StorageList)
def storage(state: State):
    """Files the app can clean up: partial downloads, temporary files, old checkpoints."""
    entries = [json_value(entry) for entry in storage_entries(state.store)]
    for entry in entries:
        entry.pop("kind", None)
    return {"entries": entries, "total": sum(entry["bytes"] for entry in entries)}


class CleanRequest(BaseModel):
    ids: list[str]


@router.post("/v1/storage/clean", response_model=Accepted)
def clean(state: State, body: CleanRequest):
    entries = {entry["id"]: entry for entry in storage_entries(state.store)}
    for entry_id in body.ids:
        entry = entries.get(entry_id)
        if entry is None:
            continue
        root = Path(entry["root"])
        if entry["kind_id"] == "partial_downloads" and state.downloads.busy:
            raise BusinessError(t("page_settings.wait_for_compute_or_download_tasks_before"))
        if state.project_busy(root):
            raise BusinessError(t("page_settings.a_project_task_is_running_wait_before"))
        if entry.get("referenced"):
            raise BusinessError(t("page_settings.this_is_the_recovery_checkpoint_used_by"))
        path = root / entry["relative"]
        if entry["kind_id"] == "partial_downloads":
            path.unlink(missing_ok=True)
        else:
            with project_lock(root):
                remove_tree(root, path)
    return {}


class AsrChoice(BaseModel):
    main: str
    check: str


class Settings(Record):
    theme: str
    accent: str
    reduce_motion: bool
    watermark: bool
    download_source: str
    download_endpoint: str
    # The site PyTorch downloads from first, the language's default until one is chosen.
    pytorch_source: str
    api_enabled: bool
    api_port: int
    project_root: str
    asr: AsrChoice
    ui: dict
    language: str | None = None
    generation_base: str | None = None
    generation_model: str | None = None
    export_line_names: bool = False
    unload_after_minutes: int = 0


class SettingsResponse(BaseModel):
    settings: Settings
    api_running: bool
    api_problem: dict | str | None = None


class SettingsPatch(BaseModel):
    """The settings to change; fields left out keep their values."""

    theme: Literal["system", "light", "dark"] | None = None
    accent: Literal["aqua", "pink"] | None = None
    language: Literal["en", "zh_CN"] | None = None
    reduce_motion: StrictBool | None = None
    watermark: StrictBool | None = None
    download_source: Literal["huggingface", "hf_mirror", "modelscope", "custom"] | None = None
    download_endpoint: StrictStr | None = None
    # A mirror key of the PyTorch manifest.
    pytorch_source: StrictStr | None = None
    api_enabled: StrictBool | None = None
    api_port: StrictInt | None = Field(None, ge=1024, le=65535)
    project_root: StrictStr | None = None
    # The base speech is generated on where a LoRA model can run on it, and its variant; null lets
    # the app choose.
    generation_base: StrictStr | None = None
    generation_model: Literal["standard", "low_vram", "fast"] | None = None
    export_line_names: StrictBool | None = None
    unload_after_minutes: Literal[0, 5, 15, 30] | None = None
    asr: AsrChoice | None = None
    ui: dict | None = None
    tour_done: StrictBool | None = None


def settings_view(state) -> dict:
    settings = {
        key: value
        for key, value in json_value(state.store.settings).items()
        if key not in {"projects", "presets", "project_records", "ignored_projects", "model_groups"}
    }
    settings["pytorch_source"] = pytorch_layer.chosen_source(state.store.settings)
    return {
        "settings": settings,
        "api_running": state.external is not None,
        "api_problem": json_value(state.external_problem),
    }


@router.get("/v1/settings", response_model=SettingsResponse)
def get_settings(state: State):
    return settings_view(state)


@router.patch("/v1/settings", response_model=SettingsResponse)
async def patch_settings(state: State, body: SettingsPatch):
    changes = body.model_dump(exclude_unset=True)
    if changes.get("pytorch_source") not in (None, *pytorch_layer.load_requirement().mirrors):
        raise ApiError(422, t("api.invalid_field", field="pytorch_source"))
    if changes.get("asr"):
        main, check = changes["asr"]["main"], changes["asr"]["check"]
        if main not in asr.BACKEND_BY_KEY or check not in (*asr.BACKEND_KEYS, asr.NO_CHECK):
            raise ApiError(422, t("api.invalid_field", field="asr"))
        changes["asr"]["chosen"] = True
    state.store.settings.update(changes)
    state.store.save()
    if changes.get("language"):
        messages.set_language(changes["language"])
    if {"api_enabled", "api_port"} & set(changes):
        await sync_external(state)
    return settings_view(state)
