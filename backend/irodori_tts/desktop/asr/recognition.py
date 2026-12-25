"""Run a recognizer over clips of audio, on the graphics card when there is one."""

from __future__ import annotations

import gc
import math
import sys
import time
import types
from collections.abc import Callable, Iterable
from concurrent.futures import Future, ThreadPoolExecutor
from pathlib import Path

import numpy as np
import soundfile as sf

from irodori_tts.desktop.messages import BusinessError, fmt, t
from irodori_tts.task_control import check_cancel

from .catalog import Backend

SAMPLE_RATE = 16000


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
                free_before, _ = torch.cuda.mem_get_info()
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
                # Large batches can also take memory the allocator does not count. It is still
                # held here, as what the card lost beyond the allocator's own growth.
                free_after, _ = torch.cuda.mem_get_info()
                grown = torch.cuda.memory_reserved() - held
                uncounted = max(0, free_before - free_after - grown)
                per_clip = (torch.cuda.max_memory_reserved() - held + uncounted) // len(chosen)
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
