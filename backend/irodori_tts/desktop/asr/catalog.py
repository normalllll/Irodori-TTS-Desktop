"""The speech recognition models the app offers, and which of them are installed."""

from __future__ import annotations

from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass
from pathlib import Path

from irodori_tts.desktop import ASR_DEFAULT_CHECK, ASR_DEFAULT_MAIN
from irodori_tts.desktop.messages import BusinessError, Message, fmt, t
from irodori_tts.desktop.resources import (
    ModelSpec,
    cached_snapshot,
    fetch_snapshot,
    remove_snapshot,
    snapshot_size,
)

from .addons import ADDONS, addon_state, missing_addons, remove_addon


@dataclass(frozen=True)
class Backend:
    key: str
    title: str
    models: tuple[ModelSpec, ...]
    addon: str | None
    # Peak GB the process holds with one clip at a time, the CUDA context included; larger
    # batches only grow into free memory.
    vram: float
    batch: int
    hint: Message
    # The part it is recommended for: "main", "check", or None for a model that is only offered.
    recommended_as: str | None = None

    @property
    def size(self) -> int:
        return sum(model.size for model in self.models)


WHISPER_FILES = (
    "added_tokens.json",
    "config.json",
    "generation_config.json",
    "merges.txt",
    "model.safetensors",
    "normalizer.json",
    "preprocessor_config.json",
    "special_tokens_map.json",
    "vocab.json",
)

BACKENDS = (
    Backend(
        "qwen3-asr",
        "Qwen3-ASR-1.7B",
        (
            ModelSpec(
                "Qwen/Qwen3-ASR-1.7B",
                "7278e1e70fe206f11671096ffdd38061171dd6e5",
                (
                    "chat_template.json",
                    "config.json",
                    "generation_config.json",
                    "merges.txt",
                    "model-00001-of-00002.safetensors",
                    "model-00002-of-00002.safetensors",
                    "model.safetensors.index.json",
                    "preprocessor_config.json",
                    "tokenizer_config.json",
                    "vocab.json",
                ),
                4703055333,
            ),
        ),
        "qwen3-asr",
        4.5,
        32,
        t("asr.hint_qwen3_asr"),
        recommended_as="main",
    ),
    Backend(
        "whisper-large-v3",
        "whisper-large-v3",
        (
            ModelSpec(
                "openai/whisper-large-v3",
                "06f233fe06e710322aca913c1bc4249a0d71fce1",
                (*WHISPER_FILES, "tokenizer.json", "tokenizer_config.json"),
                3091519764,
            ),
        ),
        None,
        5.5,
        # Every clip is padded to 30 s and costs about 0.25 GB; 32 at a time are only about
        # 4 % faster than 16.
        16,
        t("asr.hint_whisper_large_v3"),
        recommended_as="check",
    ),
    Backend(
        "anime-whisper",
        "anime-whisper",
        (
            ModelSpec(
                "litagin/anime-whisper",
                "22e2008a8182b357da3922a6308d095008f72973",
                (*WHISPER_FILES, "tokenizer_config.json"),
                3027594672,
            ),
        ),
        None,
        2.4,
        32,
        t("asr.hint_anime_whisper"),
    ),
    Backend(
        "fun-asr-nano",
        "Fun-ASR-Nano",
        (
            ModelSpec(
                "FunAudioLLM/Fun-ASR-Nano-2512",
                "272c57b82523ada6fd87095e955f8e29100979ab",
                (
                    "Qwen3-0.6B/config.json",
                    "Qwen3-0.6B/generation_config.json",
                    "Qwen3-0.6B/merges.txt",
                    "Qwen3-0.6B/tokenizer.json",
                    "Qwen3-0.6B/tokenizer_config.json",
                    "Qwen3-0.6B/vocab.json",
                    "config.yaml",
                    "configuration.json",
                    "model.pt",
                    "multilingual.tiktoken",
                ),
                1987942401,
            ),
            # Speech activity detection in front of the recognizer, as GPT-SoVITS runs it.
            ModelSpec(
                "funasr/fsmn-vad",
                "df20e6b30c653645fa4ff125cacfcabd1020a669",
                ("am.mvn", "config.yaml", "configuration.json", "model.pt"),
                1730979,
            ),
        ),
        "funasr",
        4.0,
        1,
        t("asr.hint_fun_asr_nano"),
    ),
)
BACKEND_KEYS = tuple(backend.key for backend in BACKENDS)
BACKEND_BY_KEY = {backend.key: backend for backend in BACKENDS}
DEFAULT_MAIN = ASR_DEFAULT_MAIN
DEFAULT_CHECK = ASR_DEFAULT_CHECK
NO_CHECK = "none"
# The defaults of earlier versions, which wrote them to every settings file.
EARLIER_DEFAULTS = ("whisper-large-v3", "qwen3-asr")


def backend_for(key: str) -> Backend:
    try:
        return BACKEND_BY_KEY[key]
    except KeyError:
        raise BusinessError(t("asr.unknown_backend", name=fmt(key, "", -1))) from None


def choice(settings: Mapping | None) -> tuple[str, str]:
    """(main, check) from the saved settings; an unknown value falls back to the default. Until
    the user chooses, a default that is not installed gives way to a model that is, or else to
    one whose files are there and that only lacks its add-on."""
    saved = (settings or {}).get("asr")
    saved = saved if isinstance(saved, dict) else {}
    main = saved.get("main")
    check = saved.get("check")
    main = main if main in BACKEND_BY_KEY else DEFAULT_MAIN
    check = check if check in BACKEND_BY_KEY or check == NO_CHECK else DEFAULT_CHECK
    # The defaults are written to every settings file, so they alone are no choice.
    defaults = (DEFAULT_MAIN, DEFAULT_CHECK)
    if not saved.get("chosen") and (main, check) in (defaults, EARLIER_DEFAULTS):
        main, check = defaults
        if not installed(BACKEND_BY_KEY[main]):
            present = [backend for backend in BACKENDS if not missing_models([backend])]
            usable = [backend for backend in present if installed(backend)]
            main = next((backend.key for backend in usable or present), main)
    return main, NO_CHECK if check == main else check


def selection(main: str, check: str | None) -> list[Backend]:
    """The backends a run uses, main first; the check must be a different one."""
    backends = [backend_for(main)]
    if check and check != NO_CHECK:
        if check == main:
            raise BusinessError(t("asr.check_must_differ"))
        backends.append(backend_for(check))
    return backends


def installed(backend: Backend) -> bool:
    """Whether a run can use it now: its models are downloaded and its add-on installed."""
    return not missing_models([backend]) and not missing_addons([backend])


def usable_choice(settings: Mapping | None) -> tuple[str | None, str]:
    """(main, check) as a run uses them when nothing else is asked for: the saved choice as far
    as it is downloaded. A main model that is missing gives way to one that is there, a check
    that is missing is left out. (None, NO_CHECK) when no model is installed."""
    main, check = choice(settings)
    ready = [backend.key for backend in BACKENDS if installed(backend)]
    if not ready:
        return None, NO_CHECK
    if main not in ready:
        main = check if check in ready else ready[0]
    return main, check if check in ready and check != main else NO_CHECK


def missing_downloads(backends: Iterable[Backend]) -> list[dict]:
    """What a run on these backends would have to download first, with its size."""
    backends = list(backends)
    models = [
        {"key": backend.key, "title": backend.title, "size": backend.size}
        for backend in backends
        if missing_models([backend])
    ]
    addons = []
    for key in missing_addons(backends):
        needing = next(backend for backend in backends if backend.addon == key)
        title = t("asr.addon_title", name=fmt(needing.title, "", -1))
        addons.append({"key": key, "title": title, "size": ADDONS[key].size})
    return models + addons


def spare_addon(backend: Backend) -> str | None:
    """The add-on of a model that no other downloaded one needs."""
    others = [other for other in BACKENDS if other is not backend and not missing_models([other])]
    shared = any(other.addon == backend.addon for other in others)
    return None if shared else backend.addon


def removal_size(backend: Backend) -> int:
    """The bytes `remove_backend` frees, 0 when nothing of it is there."""
    size = sum(snapshot_size(model) for model in backend.models)
    addon = spare_addon(backend)
    return size + (addon_state(addon)["size"] if addon else 0)


def remove_backend(backend: Backend) -> None:
    """Delete a model's files, and its add-on when nothing else needs it."""
    addon = spare_addon(backend)
    for model in backend.models:
        remove_snapshot(model)
    if addon:
        remove_addon(addon)


def missing_models(backends: Iterable[Backend]) -> list[ModelSpec]:
    return [
        model for backend in backends for model in backend.models if cached_snapshot(model) is None
    ]


def model_paths(backend: Backend) -> dict[str, Path]:
    paths = {}
    for model in backend.models:
        found = cached_snapshot(model)
        if found is None:
            raise BusinessError(t("asr.model_missing", name=fmt(backend.title, "", -1)))
        paths[model.repo] = found
    return paths


def download_models(
    backends: list[Backend],
    *,
    cancel: Callable[[], bool] | None = None,
    progress: Callable[[Backend, int, int], None] | None = None,
) -> dict[str, dict[str, Path]]:
    """Fetch every missing pinned model file (resumable, cancellable); returns the folders."""
    result = {}
    for backend in backends:
        if progress:
            progress(backend, 0, backend.size)
        done = 0
        paths = {}
        for model in backend.models:

            def moved(amount, backend=backend):
                nonlocal done
                done += amount
                if progress:
                    progress(backend, min(done, backend.size), backend.size)

            paths[model.repo] = fetch_snapshot(model, download=True, cancel=cancel, progress=moved)
        result[backend.key] = paths
    return result
