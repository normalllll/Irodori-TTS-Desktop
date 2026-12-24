"""Automatic transcription: backend registry, isolated add-ons, cross-check and the import task.

Workers import this module. Heavy packages are imported inside the
loaders, after the worker was launched with the add-on directories in front of its path."""

from __future__ import annotations

import difflib
import gc
import json
import math
import os
import queue
import re
import shutil
import subprocess
import sys
import threading
import time
import traceback
import types
import unicodedata
from collections.abc import Callable, Iterable, Mapping
from concurrent.futures import Future, ThreadPoolExecutor
from dataclasses import dataclass
from pathlib import Path

import numpy as np
import soundfile as sf

from irodori_tts.desktop.messages import BusinessError, Message, error_message, fmt, t
from irodori_tts.task_control import check_cancel

from . import ASR_DEFAULT_CHECK, ASR_DEFAULT_MAIN
from .materials import (
    AUDIO_SUFFIXES,
    clean_field,
    discard_transcribing,
    import_transcribed,
    place_transcribing,
    record_transcripts,
)
from .resources import ModelSpec, cache_root, cached_snapshot, fetch_snapshot
from .splitting import split_points
from .storage import clean_project, digest, identity, load_project, within

SAMPLE_RATE = 16000
GB = 1000**3


@dataclass(frozen=True)
class Addon:
    """Packages installed on demand into their own directory, in front of the app's own.
    Nothing is installed over the application environment, and torch always comes from it."""

    key: str
    packages: tuple[str, ...]
    size: int  # installed size in bytes, shown before the user agrees
    # True when it replaces packages the app itself ships (a different transformers).
    replaces: bool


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
    recommended: bool = False

    @property
    def size(self) -> int:
        return sum(model.size for model in self.models)


ADDONS = {
    # qwen-asr's model code needs transformers 4.57 (its decorators and configs predate 5.x),
    # which in turn needs huggingface_hub 0.x: the app ships transformers 5 and hub 1.x.
    # transformers 4.57 refuses tokenizers past 0.23.0 at import, and the app's transformers 5
    # may bring a newer one, so the add-on carries its own.
    "qwen3-asr": Addon(
        "qwen3-asr",
        (
            "transformers==4.57.6",
            "huggingface-hub==0.36.2",
            "tokenizers==0.22.2",
            "qwen-asr==0.0.6",
        ),
        61 * 1024**2,
        replaces=True,
    ),
    # funasr runs on the app's transformers 5; it only brings packages the app lacks.
    "funasr": Addon(
        "funasr",
        (
            "funasr==1.4.16",
            "hydra-core==1.3.8",
            "omegaconf==2.3.1",
            "antlr4-python3-runtime==4.9.3",
            "kaldiio==2.18.1",
            "jieba==0.42.1",
            "jaconv==0.5.0",
            "jamo==0.4.1",
            "torch-complex==0.4.4",
            "tiktoken==0.14.0",
            "rapidfuzz==3.14.5",
        ),
        55 * 1024**2,
        replaces=False,
    ),
}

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
        32,
        t("asr.hint_whisper_large_v3"),
        recommended=True,
    ),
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


def backend_for(key: str) -> Backend:
    try:
        return BACKEND_BY_KEY[key]
    except KeyError:
        raise BusinessError(t("asr.unknown_backend", name=fmt(key, "", -1))) from None


def choice(settings: Mapping | None) -> tuple[str, str]:
    """(main, check) from the saved settings; an unknown value falls back to the default."""
    saved = (settings or {}).get("asr")
    saved = saved if isinstance(saved, dict) else {}
    main = saved.get("main")
    check = saved.get("check")
    main = main if main in BACKEND_BY_KEY else DEFAULT_MAIN
    check = check if check in BACKEND_BY_KEY or check == NO_CHECK else DEFAULT_CHECK
    return main, NO_CHECK if check == main else check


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
    addons = [
        {"key": key, "title": key, "size": ADDONS[key].size} for key in missing_addons(backends)
    ]
    return models + addons


def selection(main: str, check: str | None) -> list[Backend]:
    """The backends a run uses, main first; the check must be a different one."""
    backends = [backend_for(main)]
    if check and check != NO_CHECK:
        if check == main:
            raise BusinessError(t("asr.check_must_differ"))
        backends.append(backend_for(check))
    return backends


# ----- add-ons -----


def addons_root() -> Path:
    return cache_root() / "addons"


_addon_sizes: dict[Path, tuple[int | None, int]] = {}


def python_tag() -> str:
    return f"{sys.version_info.major}.{sys.version_info.minor}"


def addon_state(key: str, root: Path | None = None) -> dict:
    """{'ready': bool, 'size': installed bytes or 0} read from the add-on's own record."""
    folder = (root or addons_root()) / key
    record = None
    try:
        record = json.loads((folder / "addon.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        pass
    spec = ADDONS[key]
    ready = (
        isinstance(record, dict)
        and record.get("packages") == list(spec.packages)
        and record.get("python") == python_tag()
    )
    return {"ready": bool(ready), "size": addon_size(folder)}


def addon_size(folder: Path) -> int:
    """Installed bytes. Thousands of files are measured once per installation (the record is
    written last), since pages ask whenever they refresh."""
    if not folder.is_dir():
        return 0
    try:
        installed = (folder / "addon.json").stat().st_mtime_ns
    except OSError:
        installed = None
    known = _addon_sizes.get(folder)
    if installed is not None and known and known[0] == installed:
        return known[1]
    size = sum(path.stat().st_size for path in folder.rglob("*") if path.is_file())
    _addon_sizes[folder] = (installed, size)
    return size


def required_addons(backends: Iterable[Backend]) -> list[str]:
    keys = []
    for backend in backends:
        if backend.addon and backend.addon not in keys:
            keys.append(backend.addon)
    return keys


def missing_addons(backends: Iterable[Backend], root: Path | None = None) -> list[str]:
    return [key for key in required_addons(backends) if not addon_state(key, root)["ready"]]


def missing_models(backends: Iterable[Backend]) -> list[ModelSpec]:
    return [
        model for backend in backends for model in backend.models if cached_snapshot(model) is None
    ]


def isolation_environment(
    keys: Iterable[str], base: Mapping[str, str], root: Path | None = None
) -> dict[str, str]:
    """Environment overrides that layer the add-ons over the application's packages.

    The worker is the application's own interpreter, so torch and everything else the add-on
    does not carry come from the application environment; PYTHONPATH puts the add-ons in
    front of it before anything is imported. User site-packages stay out of it."""
    folders = [str((root or addons_root()) / key) for key in keys]
    if not folders:
        return {}
    inherited = base.get("PYTHONPATH")
    return {
        "PYTHONPATH": os.pathsep.join(folders + ([inherited] if inherited else [])),
        "PYTHONNOUSERSITE": "1",
    }


def launch_environment(payload: Mapping, base: Mapping[str, str]) -> dict[str, str]:
    """What a task's worker needs on top of the inherited environment (usually nothing)."""
    return isolation_environment(payload.get("addons") or [], base)


def find_installer() -> list[str]:
    """The command that installs wheels into a directory: uv, else the interpreter's pip."""
    python = Path(sys.executable)
    names = ("uv.exe", "uv") if os.name == "nt" else ("uv",)
    candidates = [python.parent / name for name in names]
    # A checkout keeps uv in its own runtime/; an installed copy beside its backend folder.
    here = Path(__file__).resolve()
    candidates += [here.parents[i] / "runtime" / name for i in (2, 3) for name in names]
    found = next((str(path) for path in candidates if path.is_file()), None) or shutil.which("uv")
    if found:
        return [found, "pip", "install", "--python", str(python), "--link-mode", "copy"]
    import importlib.util

    if importlib.util.find_spec("pip"):
        return [str(python), "-m", "pip", "install", "--disable-pip-version-check", "--no-input"]
    raise BusinessError(t("asr.no_installer"))


def install_addon(
    key: str,
    *,
    root: Path | None = None,
    progress: Callable[[str], None] | None = None,
    cancel: Callable[[], bool] | None = None,
) -> Path:
    """Install an add-on into <root>/<key>; the previous one stays until the new one is whole."""
    check_cancel(cancel)
    spec = ADDONS[key]
    root = root or addons_root()
    root.mkdir(parents=True, exist_ok=True)
    partial, final = root / f"{key}.partial", root / key
    shutil.rmtree(partial, ignore_errors=True)
    command = [*find_installer(), "--target", str(partial), "--no-deps", *spec.packages]
    process = subprocess.Popen(
        command,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        stdin=subprocess.DEVNULL,
        text=True,
        encoding="utf-8",
        errors="replace",
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )
    lines: queue.Queue[str | None] = queue.Queue()

    def pump():
        for line in process.stdout:
            lines.put(line.rstrip())
        lines.put(None)

    reader = threading.Thread(target=pump, daemon=True)
    reader.start()
    tail: list[str] = []
    try:
        while True:
            try:
                line = lines.get(timeout=0.2)
            except queue.Empty:
                line = ""
            else:
                if line is None:
                    break
                tail = [*tail, line][-8:]
                print(line, flush=True)
                if progress and line:
                    progress(line)
            check_cancel(cancel)
        code = process.wait()
    except BaseException:
        process.kill()
        process.wait()
        shutil.rmtree(partial, ignore_errors=True)
        raise
    finally:
        reader.join(timeout=5)
        process.stdout.close()
    if code != 0:
        shutil.rmtree(partial, ignore_errors=True)
        raise BusinessError(
            t("asr.addon_install_failed", name=fmt(key, "", -1), output=fmt("\n".join(tail)))
        )
    for package in spec.packages:
        name, version = package.split("==")
        if not any(partial.glob(f"{name.replace('-', '_')}-{version}.dist-info")):
            shutil.rmtree(partial, ignore_errors=True)
            raise BusinessError(t("asr.addon_incomplete", name=fmt(package, "", -1)))
    (partial / "addon.json").write_text(
        json.dumps({"key": key, "packages": list(spec.packages), "python": python_tag()}),
        encoding="utf-8",
    )
    shutil.rmtree(final, ignore_errors=True)
    partial.replace(final)
    return final


def remove_addon(key: str, root: Path | None = None) -> None:
    folder = (root or addons_root()) / key
    if folder.is_dir():
        shutil.rmtree(folder)


# ----- cross-check -----

PUNCTUATION = re.compile(r"[\s\W_]+", re.UNICODE)


def surface(text: str | None) -> str:
    """Characters only: width-normalized, punctuation and spaces removed. ー is kept."""
    text = unicodedata.normalize("NFKC", text or "")
    return "".join(PUNCTUATION.sub("", part) for part in re.split(r"(ー)", text))


def reading(text: str | None) -> str:
    """Katakana pronunciation, so kana and kanji spellings of the same words compare equal.
    Without the pronunciation dictionary it is the normalized surface text."""
    try:
        import pyopenjtalk

        return surface(pyopenjtalk.g2p(unicodedata.normalize("NFKC", text or ""), kana=True))
    except Exception:
        return surface(text)


def readings_differ(main_text: str, check_text: str) -> bool:
    return reading(main_text) != reading(check_text)


# ----- dividing a given transcript among the clips of its recording -----

# A clip boundary moves to a punctuation mark or space at most this many characters away.
SNAP_CHARACTERS = 8
# Below this share of matching characters the recognized text does not locate the transcript.
ALIGNED_SHARE = 0.6


def _surface_map(text: str) -> tuple[str, list[int]]:
    """The surface characters of text, and for each the index of the character it came from."""
    chars, origins = [], []
    for index, char in enumerate(text):
        for normal in surface(char):
            chars.append(normal)
            origins.append(index)
    return "".join(chars), origins


def _locate(blocks, position: int) -> float:
    """Where `position` of the first sequence falls in the second, between matching blocks."""
    previous = (0, 0)
    for first, second, size in blocks:
        if position < first:
            # Between two blocks: spread the unmatched stretch evenly.
            gap_a, gap_b = first - previous[0], second - previous[1]
            share = (position - previous[0]) / gap_a if gap_a else 0
            return previous[1] + share * gap_b
        if position <= first + size:
            return second + (position - first)
        previous = (first + size, second + size)
    return previous[1]


def divide_text(text: str, parts: list[str]) -> tuple[list[str], bool]:
    """Divide a recording's transcript among its clips, in order, using what the recognizer
    heard in each clip to find where one ends. A boundary moves to the nearest punctuation mark
    or space. The flag says whether the division can be trusted: the recognized text matches
    the transcript well, every boundary found a punctuation mark and no clip is left empty."""
    if len(parts) <= 1:
        return [text.strip()], True
    target, origins = _surface_map(text)
    heard = [surface(part) for part in parts]
    joined = "".join(heard)
    if not target or not joined:
        return [text.strip()] + [""] * (len(parts) - 1), False
    matcher = difflib.SequenceMatcher(None, joined, target, autojunk=False)
    blocks = matcher.get_matching_blocks()
    matched = sum(size for _a, _b, size in blocks)
    trusted = matched / max(len(joined), len(target)) >= ALIGNED_SHARE
    breaks = [0]
    end = 0
    for part in heard[:-1]:
        end += len(part)
        at = min(len(target) - 1, max(0, round(_locate(blocks, end))))
        cut = origins[at] if at < len(origins) else len(text)
        cut, snapped = _snap(text, cut)
        trusted = trusted and snapped
        breaks.append(max(cut, breaks[-1]))
    breaks.append(len(text))
    pieces = [text[a:b].strip() for a, b in zip(breaks, breaks[1:], strict=False)]
    return pieces, trusted and all(surface(piece) for piece in pieces)


def _snap(text: str, cut: int) -> tuple[int, bool]:
    """The boundary just after the punctuation run nearest to `cut`, and whether one was near."""
    best = None
    for distance in range(SNAP_CHARACTERS + 1):
        for index in (cut - distance, cut + distance - 1):
            if 0 <= index < len(text) and not surface(text[index]):
                best = index
                break
        if best is not None:
            break
    if best is None:
        return cut, False
    while best + 1 < len(text) and not surface(text[best + 1]):
        best += 1
    return best + 1, True


# ----- backends (run inside the worker) -----


class Heard(str):
    """A transcript that also carries the language its backend detected in the clip, as an
    ISO 639-1 code, when the backend detects one."""

    language: str | None

    def __new__(cls, text: str, language: str | None = None):
        heard = super().__new__(cls, text)
        heard.language = language
        return heard


class Recognizer:
    """A loaded backend: clips (16 kHz mono float32) in, one text per clip out."""

    def __init__(self, transcribe: Callable[[list[np.ndarray]], list[str]], unload: Callable):
        self.transcribe, self.unload = transcribe, unload


def _device():
    import torch

    return "cuda" if torch.cuda.is_available() else "cpu"


def _half():
    import torch

    return torch.float16 if torch.cuda.is_available() else torch.float32


def allow_tf32() -> None:
    """Let float32 matrix products use the card's TF32 units (convolutions already do)."""
    import torch

    torch.backends.cuda.matmul.allow_tf32 = True


def _free_gpu() -> None:
    gc.collect()
    try:
        import torch

        if torch.cuda.is_available():
            # torch keeps cuBLAS workspaces for the life of the process. One allocated while
            # a model was loaded can sit inside the large segment that held its weights, and
            # empty_cache cannot return a segment with a live block in it.
            clear = getattr(torch._C, "_cuda_clearCublasWorkspaces", None)
            if clear is not None:
                clear()
            torch.cuda.empty_cache()
    except ImportError:
        pass


# Speech needs far fewer tokens than this per second. On a clip whisper falls into a
# repetition loop on, generation otherwise runs on to the model's limit, with beam search
# and the whole batch waiting for it; on short clips that doubles the time a folder takes.
WHISPER_TOKENS_PER_SECOND = 20
# The decoder holds 448 positions, a few of them taken by the task prompt.
WHISPER_MAX_NEW_TOKENS = 440


def whisper_token_limit(clips: list[np.ndarray]) -> int:
    """How many tokens whisper may write for a batch: enough for its longest clip, which the
    pipeline cuts into pieces of at most 30 s."""
    seconds = max(len(clip) for clip in clips) / SAMPLE_RATE
    return min(WHISPER_MAX_NEW_TOKENS, math.ceil(seconds * WHISPER_TOKENS_PER_SECOND) + 16)


def whisper_generate_kwargs(settings: dict, clips: list[np.ndarray]) -> dict:
    return {**settings, "max_new_tokens": whisper_token_limit(clips)}


# Whisper hears 30 s at a time. Clips up to that length are one window each and are decoded
# together in one generate call; longer ones go through the pipeline, which cuts them into
# overlapping windows and joins the texts.
WHISPER_WINDOW = 30 * SAMPLE_RATE


def load_whisper(paths: dict[str, Path], batch: int, settings: dict) -> Recognizer:
    import torch
    from transformers import WhisperForConditionalGeneration, WhisperProcessor, pipeline

    folder = str(next(iter(paths.values())))
    device, dtype = _device(), _half()
    model = WhisperForConditionalGeneration.from_pretrained(folder, dtype=dtype).to(device)
    model.eval()
    processor = WhisperProcessor.from_pretrained(folder)
    chunked = None

    def windows(clips):
        features = processor.feature_extractor(
            clips, sampling_rate=SAMPLE_RATE, return_tensors="pt", device=device
        ).input_features.to(device, dtype)
        with torch.inference_mode():
            # One encoder pass serves both: detecting the language costs a decoder step.
            encoded = model.get_encoder()(features)
            detected = model.detect_language(encoder_outputs=encoded)
            tokens = model.generate(
                encoder_outputs=encoded, **whisper_generate_kwargs(settings, clips)
            )
        texts = processor.batch_decode(tokens, skip_special_tokens=True)
        languages = processor.tokenizer.convert_ids_to_tokens(detected.view(-1).tolist())
        return [
            Heard(text.strip(), language.strip("<|>"))
            for text, language in zip(texts, languages, strict=True)
        ]

    def long(clips):
        nonlocal chunked
        if chunked is None:
            chunked = pipeline(
                "automatic-speech-recognition",
                model=model,
                tokenizer=processor.tokenizer,
                feature_extractor=processor.feature_extractor,
                chunk_length_s=30.0,
                device=device,
            )
        outputs = chunked(
            clips,
            batch_size=len(clips),
            generate_kwargs=whisper_generate_kwargs(settings, clips),
        )
        return [output["text"] for output in outputs]

    def transcribe(clips):
        # The batch is the clips given, which run_backend sizes to the free memory.
        texts = [""] * len(clips)
        short = [i for i, clip in enumerate(clips) if len(clip) <= WHISPER_WINDOW]
        rest = [i for i, clip in enumerate(clips) if len(clip) > WHISPER_WINDOW]
        for indexes, run in ((short, windows), (rest, long)):
            if indexes:
                for index, text in zip(indexes, run([clips[i] for i in indexes]), strict=True):
                    texts[index] = text if isinstance(text, Heard) else text.strip()
        return texts

    def unload():
        nonlocal model, chunked
        del model, chunked
        _free_gpu()

    return Recognizer(transcribe, unload)


def load_anime_whisper(paths: dict[str, Path], batch: int) -> Recognizer:
    # The model card's settings; the card requires that no initial prompt is given.
    return load_whisper(
        paths,
        batch,
        {"language": "Japanese", "no_repeat_ngram_size": 5, "repetition_penalty": 1.0},
    )


WHISPER_LARGE_V3_SETTINGS = {"language": "japanese", "task": "transcribe", "num_beams": 1}


def load_whisper_large_v3(paths: dict[str, Path], batch: int) -> Recognizer:
    # Greedy decoding: on short voice lines it reads about as well as beam search, with a
    # fraction of its memory per clip, so batches grow larger and finish sooner.
    return load_whisper(paths, batch, WHISPER_LARGE_V3_SETTINGS)


def load_qwen3_asr(paths: dict[str, Path], batch: int) -> Recognizer:
    import torch

    # qwen-asr imports nagisa (which pulls in DyNet) only for its forced aligner, which
    # transcription never loads. A placeholder keeps the package importable without it.
    sys.modules.setdefault("nagisa", types.ModuleType("nagisa"))
    import transformers.modeling_utils as modeling
    from qwen_asr import Qwen3ASRModel

    # transformers reserves one block for the weights before loading them. For this model
    # about 0.6 GB of it is never filled yet stays held while the model is loaded, which
    # decides whether it fits a 6 GB card. Loading without it takes no longer.
    warmup = modeling.caching_allocator_warmup
    modeling.caching_allocator_warmup = lambda *args, **kwargs: None
    try:
        model = Qwen3ASRModel.from_pretrained(
            str(next(iter(paths.values()))),
            dtype=torch.bfloat16 if torch.cuda.is_bf16_supported() else torch.float16,
            device_map=f"{_device()}:0" if torch.cuda.is_available() else "cpu",
            attn_implementation="sdpa",
            max_inference_batch_size=batch,
            max_new_tokens=256,
        )
    finally:
        modeling.caching_allocator_warmup = warmup
    if torch.cuda.is_available():
        torch.cuda.empty_cache()

    def transcribe(clips):
        results = model.transcribe(
            audio=[(clip, SAMPLE_RATE) for clip in clips], language="Japanese"
        )
        return [result.text.strip() for result in results]

    def unload():
        nonlocal model
        del model
        _free_gpu()

    return Recognizer(transcribe, unload)


# FunASR returns a Chinese language name for Japanese.
JAPANESE = chr(0x65E5) + chr(0x6587)


def load_fun_asr_nano(paths: dict[str, Path], batch: int) -> Recognizer:
    from funasr import AutoModel

    recognizer, detector = (str(path) for path in paths.values())
    # The model class ships with funasr itself; no remote code is trusted. Its language model
    # runs in bf16, as the model's config sets; the audio encoder has float32-only operations,
    # so the model is not cast as a whole.
    model = AutoModel(
        model=recognizer,
        trust_remote_code=False,
        vad_model=detector,
        device=_device(),
        disable_update=True,
        disable_pbar=True,
    )

    def transcribe(clips):
        return [
            (model.generate(input=clip, language=JAPANESE, disable_pbar=True) or [{}])[0]
            .get("text", "")
            .strip()
            for clip in clips
        ]

    def unload():
        nonlocal model
        del model
        _free_gpu()

    return Recognizer(transcribe, unload)


LOADERS: dict[str, Callable[[dict[str, Path], int], Recognizer]] = {
    "anime-whisper": load_anime_whisper,
    "qwen3-asr": load_qwen3_asr,
    "whisper-large-v3": load_whisper_large_v3,
    "fun-asr-nano": load_fun_asr_nano,
}


# Card memory transcription leaves to Windows and other programs: on a full card the desktop
# and every other program drawing on the GPU turn sluggish. Batches grow only while
# SYSTEM_RESERVE_GB stays free. A model is offered for a card when its one-clip peak leaves
# FIT_RESERVE_GB, which is less: one clip at a time cannot shrink further, and that much keeps
# the desktop responsive.
SYSTEM_RESERVE_GB = 2
FIT_RESERVE_GB = 1.5


def out_of_memory(exc: BaseException) -> bool:
    """Whether a failure is the card running out of memory: the allocator's own error, or the
    CUDA error a kernel or library raises for it."""
    return "out of memory" in str(exc).lower()


def fitting_batch(limit: int, per_clip: int, available: int) -> int:
    """How many clips fit into `available` bytes when one costs `per_clip`, from 1 to `limit`."""
    if per_clip <= 0:
        return limit
    return max(1, min(limit, available // per_clip))


class Clips:
    """Recordings as the recognizers take them (16 kHz mono float32), decoded on first use and
    kept for the next backend. Their lengths come from the files' headers, so batches are
    planned before any audio is decoded; background threads decode ahead of the batch the
    card is working on."""

    def __init__(self, loaders: list[Callable[[], np.ndarray]], lengths: list[int]):
        self.loaders, self.lengths = loaders, lengths
        self.futures: dict[int, Future] = {}
        self.pool: ThreadPoolExecutor | None = None

    @classmethod
    def of(cls, clips: list[np.ndarray]) -> Clips:
        return cls([lambda clip=clip: clip for clip in clips], [len(clip) for clip in clips])

    def __len__(self) -> int:
        return len(self.loaders)

    def prefetch(self, indexes: Iterable[int]) -> None:
        for index in indexes:
            if index not in self.futures:
                if self.pool is None:
                    self.pool = ThreadPoolExecutor(2, thread_name_prefix="clips")
                self.futures[index] = self.pool.submit(self.loaders[index])

    def get(self, indexes: list[int]) -> list[np.ndarray]:
        self.prefetch(indexes)
        return [self.futures[index].result() for index in indexes]

    def close(self) -> None:
        if self.pool is not None:
            self.pool.shutdown(wait=True, cancel_futures=True)
            self.pool = None


def _cuda():
    """torch when it runs on a CUDA card, else None."""
    try:
        import torch
    except ImportError:
        return None
    return torch if torch.cuda.is_available() else None


def run_backend(
    backend: Backend,
    paths: dict[str, Path],
    clips: list[np.ndarray] | Clips,
    *,
    cancel: Callable[[], bool] | None = None,
    progress: Callable[[int], None] | None = None,
    finished: Callable[[list[int], list[str]], None] | None = None,
) -> list[str]:
    """Transcribe every clip with one backend, in batches; the model is released afterwards.

    Clips run longest first, so a batch holds clips of similar length and waits less for its
    slowest one. On a CUDA card the longest clip runs alone, and every batch measures what a
    clip cost it; the next batch is as large as the free memory less the system reserve holds,
    up to the backend's batch. A batch beyond the free memory either fails or, when the
    Windows driver moves it to system memory, runs many times slower. A batch that runs out of
    memory anyway is run again in halves, and batches stay below its size from then on; only
    one clip that does not fit stops the task. `finished(indexes, texts)` hears each batch."""
    torch = _cuda()
    if torch is not None:
        torch.cuda.reset_peak_memory_stats()
    owned = not isinstance(clips, Clips)
    clips = Clips.of(clips) if owned else clips
    order = sorted(range(len(clips)), key=lambda index: -clips.lengths[index])
    # The audio is decoded in this order while the model loads and the card works.
    clips.prefetch(order)
    texts: list[str] = [""] * len(clips)
    started = time.perf_counter()
    recognizer = LOADERS[backend.key](paths, backend.batch)
    loaded = time.perf_counter()
    print(f"[timing] {backend.key} model load {loaded - started:.2f} s", flush=True)
    peak = 0
    try:
        adaptive = torch is not None and backend.batch > 1
        batch = 1 if adaptive else backend.batch
        limit = backend.batch
        start = 0
        while start < len(order):
            check_cancel(cancel)
            chosen = order[start : start + batch]
            if adaptive:
                # With no blocks cached from earlier batches, the allocator's peak is what this
                # batch needs, the space lost between its blocks included.
                torch.cuda.empty_cache()
                peak = max(peak, torch.cuda.max_memory_allocated())
                torch.cuda.reset_peak_memory_stats()
                held = torch.cuda.memory_reserved()
            batch_clips = clips.get(chosen)
            try:
                outputs = recognizer.transcribe(batch_clips)
            except Exception as exc:
                if not adaptive or not out_of_memory(exc):
                    raise
                if len(chosen) == 1:
                    raise BusinessError(
                        t("asr.out_of_memory", name=fmt(backend.title, "", -1))
                    ) from exc
                # The estimate missed (a clip that needs more than the measured one, or
                # another program taking memory): half the batch, and no larger from now on.
                limit = batch = max(1, len(chosen) // 2)
                gc.collect()
                torch.cuda.empty_cache()
                print(f"[asr] {backend.key} out of memory, batch {batch}", flush=True)
                continue
            for index, text in zip(chosen, outputs, strict=True):
                texts[index] = text
            start += len(chosen)
            if finished:
                finished(chosen, outputs)
            if progress:
                progress(len(chosen))
            if adaptive and start < len(order):
                per_clip = (torch.cuda.max_memory_reserved() - held) // len(chosen)
                torch.cuda.empty_cache()
                free, _ = torch.cuda.mem_get_info()
                usable = free - SYSTEM_RESERVE_GB * 1024**3
                batch = fitting_batch(limit, per_clip, usable)
                if batch != len(chosen) or start == len(chosen):
                    print(
                        f"[asr] {backend.key} {per_clip / 1024**3:.2f} GB per clip, "
                        f"{free / 1024**3:.2f} GB free, batch {batch}",
                        flush=True,
                    )
    finally:
        if torch is not None:
            peak = max(peak, torch.cuda.max_memory_allocated())
            print(f"[asr] {backend.key} peak VRAM {peak / 1024**3:.2f} GB", flush=True)
        print(
            f"[timing] {backend.key} transcription {time.perf_counter() - loaded:.2f} s "
            f"({len(clips)} clips)",
            flush=True,
        )
        recognizer.unload()
        if owned:
            clips.close()
    return texts


# ----- the import task -----


def to_model_rate(mono: np.ndarray, rate: int) -> np.ndarray:
    if rate == SAMPLE_RATE:
        return mono.astype(np.float32)
    import librosa

    return librosa.resample(mono, orig_sr=rate, target_sr=SAMPLE_RATE).astype(np.float32)


def load_clip(path: Path) -> np.ndarray:
    """A recording as the recognizers take it."""
    data, rate = sf.read(path, dtype="float32", always_2d=True)
    return to_model_rate(data.mean(axis=1), rate)


def model_length(frames: int, rate: int) -> int:
    """Samples at the recognizers' rate, from a file's length (for planning batches)."""
    return round(frames * SAMPLE_RATE / rate)


def segment_name(relative: str, number: int) -> str:
    path = Path(relative)
    return path.with_name(f"{path.stem}_{number:02d}.flac").as_posix()


def prepare_units(
    root: Path,
    folder: Path,
    staging: Path,
    *,
    split: bool,
    only: set[str] | None = None,
    given: dict[str, dict] | None = None,
    cancel: Callable[[], bool] | None = None,
    progress: Callable[[int, int], None] | None = None,
) -> tuple[list[dict], dict]:
    """Recordings to transcribe: one per file, or one per segment of a long file.

    Segments are cut from the original samples into `staging`; short files are copied at
    commit. Recordings the project already has with a transcript are skipped, so importing the
    same folder again never overwrites edits. `only` keeps the files with these resolved paths;
    `given` holds, by resolved path, the transcript and style captions a file came with, which
    its segments divide among themselves (`given`, `piece` on each unit)."""
    given = given or {}
    project = load_project(root)
    known = {}
    for item in project["materials"]:
        key = (item.get("source"), json.dumps(item.get("segment"), sort_keys=True))
        known[key] = item
    candidates = sorted(
        p for p in folder.rglob("*") if p.suffix.lower() in AUDIO_SUFFIXES and p.is_file()
    )
    if only is not None:
        candidates = [p for p in candidates if str(p.resolve()) in only]
    if not candidates:
        raise BusinessError(t("materials.no_supported_recordings_in_the_selected_folder"))
    units: list[dict] = []
    stats = {"files": len(candidates), "split_files": 0, "segments": 0, "skipped": 0}
    # Files with nothing left to transcribe: the project has all of them already.
    present: list[str] = []
    # A file that cannot be read is left out instead of stopping the whole import.
    unreadable: list[str] = []
    replaced: list[str] = []
    problem = None
    staging.mkdir(parents=True, exist_ok=True)
    for position, original in enumerate(candidates, 1):
        check_cancel(cancel)
        if progress:
            progress(position, len(candidates))
        relative = original.relative_to(folder).as_posix()
        source = str(original.resolve())
        try:
            # Splitting looks at the samples; otherwise the header is enough, and the audio is
            # decoded while the recognizers run.
            if split:
                data, rate = sf.read(original, dtype="float32", always_2d=True)
                samples = len(data)
            else:
                info = sf.info(original)
                samples, rate = info.frames, info.samplerate
        except Exception as exc:
            unreadable.append(relative)
            problem = problem or BusinessError(
                t("materials.cannot_read_the_recording_replace_it", p1=fmt(exc, "", -1))
                + fmt(f" ({relative})")
            )
            continue
        whole = [(0.0, samples / rate)]
        cuts = split_points(data.mean(axis=1), rate) if split else whole
        checksum = digest(original)
        if cuts == whole:
            pieces = [(None, original, None, model_length(samples, rate), relative)]
        else:
            # A long recording keeps only its clips: pauses between them and stretches with
            # no speech are left out, possibly the whole file.
            stats["split_files"] += 1
            pieces = []
            for number, (start, end) in enumerate(cuts, 1):
                piece = data[round(start * rate) : round(end * rate)]
                target = staging / f"{identity()}.flac"
                sf.write(target, piece, rate, format="FLAC", subtype="PCM_16")
                pieces.append(
                    (
                        {
                            "file": relative,
                            "start": round(start, 3),
                            "end": round(end, 3),
                            "sha256": checksum,
                        },
                        target,
                        True,
                        model_length(len(piece), rate),
                        segment_name(relative, number),
                    )
                )
        # Recordings an earlier import cut from this file differently (another split, or the
        # file has changed since) are replaced by this import's cuts.
        cuts_now = {json.dumps(piece[0], sort_keys=True) for piece in pieces}
        replaced += [
            item["id"]
            for item in project["materials"]
            if item.get("source") == source
            and json.dumps(item.get("segment"), sort_keys=True) not in cuts_now
        ]
        before = len(units)
        for piece, (segment, audio, moved, length, name) in enumerate(pieces):
            existing = known.get((source, json.dumps(segment, sort_keys=True)))
            if existing and (
                (segment is not None or existing.get("sha256") == checksum)
                and clean_field(existing.get("text"))
            ):
                stats["skipped"] += 1
                if moved:
                    audio.unlink(missing_ok=True)
                continue
            if segment is not None:
                stats["segments"] += 1
            units.append(
                {
                    "name": name,
                    "audio": audio,
                    "move": bool(moved),
                    "source": source,
                    "segment": segment,
                    "length": length,
                    "existing": existing["id"] if existing else None,
                    **({"given": given[source], "piece": piece} if source in given else {}),
                }
            )
        if pieces and len(units) == before:
            present.append(relative)
    if problem is not None and not units and not stats["skipped"]:
        raise problem
    stats["unreadable"] = unreadable
    stats["present"] = present
    stats["replaced"] = replaced
    return units, stats


def project_units(
    root: Path,
    ids: list[str],
    *,
    cancel: Callable[[], bool] | None = None,
    progress: Callable[[int, int], None] | None = None,
) -> tuple[list[dict], dict]:
    """Recordings the project already has, to transcribe again in place. Their audio, name,
    origin and style captions stay; the transcript and the recognition record are replaced."""
    wanted = set(ids)
    items = [item for item in load_project(root)["materials"] if item["id"] in wanted]
    if not items:
        raise BusinessError(t("training_page.select_a_recording_first"))
    units = []
    for position, item in enumerate(items, 1):
        check_cancel(cancel)
        if progress:
            progress(position, len(items))
        audio = within(root, item["path"])
        try:
            info = sf.info(audio)
        except Exception as exc:
            raise BusinessError(
                t("materials.cannot_read_the_recording_replace_it", p1=fmt(exc, "", -1))
                + fmt(f" ({item['file_name']})")
            ) from exc
        units.append(
            {
                "name": item["file_name"],
                "audio": audio,
                "move": False,
                "source": item.get("source") or str(audio),
                "segment": item.get("segment"),
                "length": model_length(info.frames, info.samplerate),
                "existing": item["id"],
            }
        )
    return units, {"files": len(items), "split_files": 0, "segments": 0, "skipped": 0}


def transcribe_units(
    units: list[dict],
    backends: list[Backend],
    models: dict[str, dict[str, Path]],
    *,
    cancel: Callable[[], bool] | None = None,
    progress: Callable[[Backend, int, int], None] | None = None,
    first: Callable[[list[int], list[str]], None] | None = None,
) -> list[list[str]]:
    """texts[backend][unit]; progress(backend, finished clips overall, total clip passes);
    first(unit indexes, texts) hears the main backend's batches. Each unit's audio is read
    from its `audio` when the recognizers first need it."""
    clips = Clips(
        [lambda unit=unit: load_clip(Path(unit["audio"])) for unit in units],
        [unit["length"] for unit in units],
    )
    total = len(clips) * len(backends)
    done = 0
    outputs = []
    try:
        for position, backend in enumerate(backends):

            def advance(count, backend=backend):
                nonlocal done
                done += count
                if progress:
                    progress(backend, done, total)

            outputs.append(
                run_backend(
                    backend,
                    models[backend.key],
                    clips,
                    cancel=cancel,
                    progress=advance,
                    finished=first if position == 0 else None,
                )
            )
    finally:
        clips.close()
    return outputs


def entries_for(units: list[dict], backends: list[Backend], outputs: list[list[str]]) -> list[dict]:
    """Per recording: the main text, and when a check backend ran, its text and the flag."""
    main = backends[0]
    check = backends[1] if len(backends) > 1 else None
    entries = []
    for index, unit in enumerate(units):
        text = clean_field(outputs[0][index])
        asr = {"backend": main.key, "check_backend": check.key if check else None}
        language = getattr(outputs[0][index], "language", None)
        if language:
            asr["language"] = language
        # A recording in another language gets a Japanese transcript all the same (whisper
        # translates it), so it is checked even when both backends agree.
        foreign = language is not None and language != "ja"
        if check:
            check_text = clean_field(outputs[1][index])
            asr["check_text"] = check_text
            asr["needs_review"] = foreign or readings_differ(text, check_text)
        else:
            asr["check_text"] = None
            asr["needs_review"] = foreign
        entries.append({**{k: unit[k] for k in unit if k != "length"}, "text": text, "asr": asr})
    return entries


def divide_given(units: list[dict], entries: list[dict]) -> None:
    """Entries of units that came with a transcript take their share of it instead of what the
    recognizer heard, which only located the boundaries, and the style captions of their file.
    A division that cannot be trusted marks its recordings for review."""
    groups: dict[str, list[int]] = {}
    for index, unit in enumerate(units):
        if unit.get("given") and clean_field(unit["given"].get("text")):
            groups.setdefault(unit["source"], []).append(index)
    for indexes in groups.values():
        indexes.sort(key=lambda index: units[index]["piece"])
        given = units[indexes[0]]["given"]
        heard = [entries[index]["text"] for index in indexes]
        pieces, trusted = divide_text(given["text"], heard)
        for index, piece in zip(indexes, pieces, strict=True):
            entry = entries[index]
            entry["asr"] = {
                **entry["asr"],
                # On review the page shows what was heard beside the divided transcript.
                "check_backend": None if trusted else entry["asr"]["backend"],
                "check_text": None if trusted else entry["text"],
                "needs_review": entry["asr"].get("needs_review", False) or not trusted,
            }
            entry["text"] = piece
            # The words are the ones the file came with, not the recognizer's.
            entry["edited"] = True
            entry["style_captions"] = given.get("style_captions") or []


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


def run_import(
    payload: dict,
    channel,
    *,
    models: dict[str, dict[str, Path]] | None = None,
) -> dict:
    """The transcription task: split, recognize, cross-check, then add to the project. The models
    were downloaded by the task before it (or the run fails saying so).

    The recordings are listed in the project (excluded, without text, marked as being
    transcribed) as soon as they are read, and the main backend's texts appear as its batches
    finish; they are included once every recording is transcribed and cross-checked. A stop or
    failure takes the listed recordings away again and leaves the project as it was."""
    root = Path(payload["project"])
    again = payload.get("materials")
    backends = selection(payload["main"], payload.get("check"))
    staging = within(root, f"temp/asr-{channel.task_id}")
    placed = False
    try:
        allow_tf32()
    except ImportError:
        pass
    began = time.perf_counter()
    try:
        channel.emit("progress", step=0, total=0, message=t("asr.reading_recordings"))

        def reading(done, total):
            channel.emit(
                "progress",
                step=done,
                total=total,
                message=t("asr.reading_progress", step=done, total=total),
            )

        if again:
            units, stats = project_units(root, again, cancel=channel.stopped, progress=reading)
        else:
            only = payload.get("only")
            units, stats = prepare_units(
                root,
                Path(payload["folder"]),
                staging,
                split=bool(payload.get("split", True)),
                only=set(only) if only is not None else None,
                given=payload.get("given"),
                cancel=channel.stopped,
                progress=reading,
            )
        check_cancel(channel.stopped)
        print(
            f"[timing] reading {time.perf_counter() - began:.2f} s ({len(units)} recordings)",
            flush=True,
        )
        if units:
            if models is None:
                models = {b.key: model_paths(b) for b in backends}
            listed = time.perf_counter()
            placed = True
            place_transcribing(root, units, channel.task_id)
            print(f"[timing] listing {time.perf_counter() - listed:.2f} s", flush=True)
            # The page lists the recordings from here on.
            channel.emit(
                "progress",
                step=0,
                total=len(units) * len(backends),
                message=t(
                    "asr.transcribing",
                    name=fmt(backends[0].title, "", -1),
                    step=0,
                    total=len(units) * len(backends),
                ),
            )

            def first(indexes, texts):
                # A recording with its own transcript shows it once divided, not what was heard.
                found = {
                    units[i]["placed"]: text
                    for i, text in zip(indexes, texts, strict=True)
                    if not units[i].get("given")
                }
                record_transcripts(root, channel.task_id, {k: v for k, v in found.items() if k})

            for unit in units:
                unit.setdefault("placed", None)
            outputs = transcribe_units(
                units,
                backends,
                models,
                cancel=channel.stopped,
                first=first,
                progress=lambda backend, done, total: channel.emit(
                    "progress",
                    step=done,
                    total=total,
                    message=t(
                        "asr.transcribing",
                        name=fmt(backend.title, "", -1),
                        step=done,
                        total=total,
                    ),
                ),
            )
            check_cancel(channel.stopped)
            channel.emit("stage", message=t("asr.saving_recordings"))
            saving = time.perf_counter()
            entries = entries_for(units, backends, outputs)
            divide_given(units, entries)
            items = import_transcribed(root, entries, replaced=stats.get("replaced", ()))
            placed = False
            print(f"[timing] saving {time.perf_counter() - saving:.2f} s", flush=True)
        else:
            items = []
    except BaseException:
        if placed:
            try:
                discard_transcribing(root, channel.task_id)
            except Exception:
                # The server settles the listed recordings when the task has ended
                # (recovery.recover_records); the task's own failure is what it reports.
                traceback.print_exc()
        raise
    finally:
        try:
            clean_project(root, f"temp/asr-{channel.task_id}")
        except Exception as exc:
            print(error_message(exc), flush=True)
    return {
        "status": "completed",
        "project": str(root),
        "imported": len(items),
        "included": sum(item["included"] for item in items),
        "needs_review": sum(bool((item.get("asr") or {}).get("needs_review")) for item in items),
        "main": backends[0].key,
        "check": backends[1].key if len(backends) > 1 else None,
        "ids": [item["id"] for item in items],
        "again": bool(again),
        **stats,
    }


def segment_lengths(items: Iterable[dict]) -> list[float]:
    return [item["duration"] for item in items if item.get("segment")]
