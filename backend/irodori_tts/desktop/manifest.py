"""Encode a project's recordings into the manifest format the trainer reads."""

from __future__ import annotations

import json
import os
import queue
import threading
import time
from pathlib import Path

import soundfile as sf
import torch

from irodori_tts.codec import DACVAECodec
from irodori_tts.desktop.messages import BusinessError, fmt, t
from irodori_tts.task_control import check_cancel

from . import MAX_CLIP_FRAMES
from .latent_cache import LatentCache, link
from .materials import clean_captions, training_text

# Files the reader thread decodes ahead of the encoder.
READ_AHEAD = 4
PROGRESS_INTERVAL = 0.1


def _checked(latent: torch.Tensor, item: dict) -> torch.Tensor:
    if latent.ndim != 2 or not torch.isfinite(latent).all():
        raise BusinessError(
            t("prepare_manifest.invalid_encoding_result", p1=fmt(item["audio"], "", -1))
        )
    # Training stops at a longer clip, so none reaches the manifest.
    if latent.shape[0] > MAX_CLIP_FRAMES:
        raise BusinessError(t("materials.recording_exceeds_60_seconds"))
    return latent


class _Stopped(Exception):
    pass


def prepare_local_manifest(
    items,
    *,
    output_manifest: Path,
    latent_dir: Path,
    codec_path: str,
    device: str = "cuda",
    cancel=None,
    progress=None,
    cache: LatentCache | None = None,
):
    """Encode managed local audio with the same codec and manifest format as the CLI.

    With `cache`, a recording whose audio (by `sha256`) was encoded before takes that latent,
    and new latents are kept there. A reader thread decodes and resamples the next files while
    the card encodes, and a writer thread saves the latents. The manifest is written once, at
    the end. A failure carries the index of the recording it stopped at (`index`)."""
    output_manifest.parent.mkdir(parents=True, exist_ok=True)
    latent_dir.mkdir(parents=True, exist_ok=True)
    began = time.perf_counter()
    total = len(items)
    frames: list[int | None] = [None] * total
    done = 0
    reported = 0.0

    def advance(count=1):
        nonlocal done, reported
        done += count
        current = time.perf_counter()
        if progress and (done >= total or current - reported >= PROGRESS_INTERVAL):
            reported = current
            progress(done, total)

    def failing(exc: BaseException, index: int) -> BaseException:
        if not hasattr(exc, "index"):
            exc.index = index
        return exc

    misses = []
    for index, item in enumerate(items):
        check_cancel(cancel)
        source = cache.find(item.get("sha256")) if cache is not None else None
        if source is None:
            misses.append(index)
            continue
        try:
            latent = _checked(torch.load(source, map_location="cpu", weights_only=True), item)
        except Exception:
            # A damaged entry is only a cache miss.
            cache.discard(item["sha256"])
            misses.append(index)
            continue
        try:
            link(source, latent_dir / f"{item['id']}.pt")
        except Exception as exc:
            raise failing(exc, index) from None
        frames[index] = int(latent.shape[0])
        advance()
    print(
        f"[timing] cached latents {time.perf_counter() - began:.2f} s "
        f"({total - len(misses)} of {total})",
        flush=True,
    )

    if misses:
        loading = time.perf_counter()
        codec = DACVAECodec.load(repo_id=codec_path, device=device, dtype=torch.float32)
        print(f"[timing] codec load {time.perf_counter() - loading:.2f} s", flush=True)
        encoding = time.perf_counter()
        _encode(items, misses, codec, latent_dir, cache, frames, cancel, advance, failing)
        print(
            f"[timing] encoding {time.perf_counter() - encoding:.2f} s ({len(misses)} recordings)",
            flush=True,
        )
        del codec
    check_cancel(cancel)

    rows = []
    for item, count in zip(items, frames, strict=True):
        filename = latent_dir / f"{item['id']}.pt"
        rows.append(
            {
                "text": training_text(item),
                "voice_captions": clean_captions(item.get("voice_captions")),
                "style_captions": clean_captions(item.get("style_captions")),
                "speaker_id": item["speaker_id"],
                "latent_path": os.path.relpath(filename, output_manifest.parent),
                "num_frames": count,
            }
        )
    with output_manifest.open("w", encoding="utf-8") as stream:
        stream.writelines(json.dumps(row, ensure_ascii=False) + "\n" for row in rows)
    return rows


def _encode(items, misses, codec, latent_dir, cache, frames, cancel, advance, failing):
    """Encode the recordings at `misses`: read ahead in one thread, save in another."""
    rate = codec.sample_rate
    loaded: queue.Queue = queue.Queue(maxsize=READ_AHEAD)
    encoded: queue.Queue = queue.Queue(maxsize=READ_AHEAD)
    stop = threading.Event()

    def put(target: queue.Queue, value) -> None:
        while not stop.is_set():
            try:
                target.put(value, timeout=0.1)
                return
            except queue.Full:
                continue
        raise _Stopped

    def read():
        try:
            for index in misses:
                try:
                    import torchaudio

                    audio, source_rate = sf.read(
                        items[index]["audio"], dtype="float32", always_2d=True
                    )
                    waveform = torch.from_numpy(audio.T.copy())
                    # The codec would mix down and resample the same way; done here, it
                    # overlaps the card's work.
                    if waveform.shape[0] != 1:
                        waveform = waveform.mean(dim=0, keepdim=True)
                    if source_rate != rate:
                        waveform = torchaudio.functional.resample(waveform, source_rate, rate)
                except Exception as exc:
                    put(loaded, (index, failing(exc, index)))
                    return
                put(loaded, (index, waveform))
            put(loaded, None)
        except _Stopped:
            pass

    def write():
        index = misses[0]
        try:
            while True:
                try:
                    entry = encoded.get(timeout=0.1)
                except queue.Empty:
                    if stop.is_set():
                        return
                    continue
                if entry is None:
                    return
                index, latent = entry
                item = items[index]
                target = latent_dir / f"{item['id']}.pt"
                torch.save(latent, target)
                if cache is not None:
                    cache.keep(item.get("sha256"), target)
        except BaseException as exc:
            errors.append(failing(exc, index))
            stop.set()

    errors: list[BaseException] = []
    reader = threading.Thread(target=read, name="manifest-read", daemon=True)
    writer = threading.Thread(target=write, name="manifest-write", daemon=True)
    reader.start()
    writer.start()
    try:
        while True:
            check_cancel(cancel)
            if errors:
                raise errors[0]
            try:
                entry = loaded.get(timeout=0.1)
            except queue.Empty:
                continue
            if entry is None:
                break
            index, waveform = entry
            if isinstance(waveform, BaseException):
                raise waveform
            try:
                with torch.inference_mode():
                    latent = codec.encode_waveform(waveform, sample_rate=rate)[0].cpu()
                latent = _checked(latent, items[index])
            except Exception as exc:
                raise failing(exc, index) from None
            frames[index] = int(latent.shape[0])
            put(encoded, (index, latent))
            advance()
        put(encoded, None)
        writer.join()
        if errors:
            raise errors[0]
    except _Stopped:
        raise errors[0] from None
    finally:
        stop.set()
        reader.join(timeout=5)
        writer.join(timeout=5)
