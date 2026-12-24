"""Generation requests and task payloads, built the same way for the Generate page and the
local API. Pure functions of plain settings: no widgets are read here."""

from __future__ import annotations

from pathlib import Path

from irodori_tts.desktop.messages import BusinessError, t

from . import MAX_CLIP_SECONDS, base_models, model_files
from .batch_input import TEXT_LIMIT

# A voice's generation settings, as the Generate page saves them, and what an unset one is.
NUMBER_DEFAULTS = {
    "steps": 40,
    "seed": -1,
    "num_candidates": 1,
    "seconds": 0.0,
    "duration_scale": 1.0,
    "cfg_text": 3.0,
    "cfg_voice": 3.0,
    "cfg_style": 5.0,
    "cfg_tag": 5.0,
    "cfg_speaker": 5.0,
    # 1 leaves the reference voice as the model hears it; above 1 pulls the speech toward it.
    "speaker_strength": 1.0,
}
# The fixed settings of a training sample, so that checkpoints are heard side by side.
PREVIEW_SEED = 42
PREVIEW_STEPS = 40
PREVIEW_REF_SECONDS = 10.0


def caption(value) -> str | None:
    """A caption setting as the request takes it: stripped text, None when there is none."""
    value = value.strip() if isinstance(value, str) else ""
    return value or None


def check_voice_source(references, voice_caption) -> None:
    """The voice comes from reference audio or from a voice caption, never from both."""
    if references and caption(voice_caption):
        raise BusinessError(t("page_generate.voice_caption_with_reference"))


def preview_request(
    adapter: str, text: str, *, reference: str | None = None, voice_caption: str | None = None
) -> dict:
    """The request of a training sample: it takes the voice from the reference recording when
    there is one, else from the voice caption."""
    request = {
        "text": text,
        "seed": PREVIEW_SEED,
        "num_steps": PREVIEW_STEPS,
        "lora_adapter": adapter,
    }
    if reference:
        request.update(ref_wavs=[reference], max_ref_seconds=PREVIEW_REF_SECONDS)
    elif caption(voice_caption):
        request["voice_caption"] = caption(voice_caption)
    return request


def check_text(text: str) -> str:
    """The text to generate, stripped; it must be there and fit one generation."""
    text = text.strip()
    if not text:
        raise BusinessError(t("page_generate.enter_japanese_text_to_read"))
    if len(text) > TEXT_LIMIT:
        raise BusinessError(t("page_generate.maximum_5000_characters_per_generation"))
    return text


def resolve_base(voice: dict | None, bases: list, chosen: str | None) -> str | None:
    """The id of the base a voice speaks with, None when it is not installed: the chosen base
    where the voice can run on it, else the one it was made on (the default voice: the first)."""
    installed = next((base for base in bases if base.id == chosen), None)
    if voice:
        if installed and base_models.runs_on(voice.get("base"), installed):
            return installed.id
        return voice.get("base_id")
    installed = installed or (bases[0] if bases else None)
    return installed.id if installed else None


def resolve_model(
    wanted: str | None, bases: list, base_id: str | None, memory_gb: int | None = None
) -> str | None:
    """The variant the settings choose, when the voice's base has it installed; None is the
    base's standard checkpoint. A base installed with variants only uses one of them. Unless
    the standard checkpoint was asked for by name, the installed low video memory variant takes
    the place of a checkpoint that does not fit on a card of memory_gb, when that one fits."""
    base = next((base for base in bases if base.id == base_id), None)
    if base is None:
        return None
    model = base_models.generation_model(wanted, base.variants, base.has_standard)
    low = model_files.LOW_VRAM
    if (
        model != low
        and not (wanted == model_files.STANDARD and base.has_standard)
        and low in base.variants
        and not model_files.checkpoint_fits(base.id, model, memory_gb)
        and model_files.checkpoint_fits(base.id, low, memory_gb)
    ):
        return low
    return model


def fast_steps(bases: list, base_id: str | None, default: int) -> int:
    base = next((base for base in bases if base.id == base_id), None)
    entry = base.catalog if base else None
    variant = entry.variant(model_files.FAST) if entry else None
    return variant.steps if variant and variant.steps else default


def check_ready(speech_ready: bool, voice: dict | None) -> None:
    """Refuse a generation the installed models cannot make."""
    if not speech_ready:
        raise BusinessError(t("models.speech_needed"))
    if voice and voice.get("base_id") is None:
        raise BusinessError(voice["base_problem"])


def number(value, default):
    """A setting that is a plain number; anything else takes the default."""
    ok = isinstance(value, int | float) and not isinstance(value, bool)
    return value if ok else default


def build_request(
    settings: dict,
    *,
    text: str,
    voice: dict | None,
    model: str | None,
    steps_when_fast: int,
) -> dict:
    """The generation request for these settings (the page's saved-parameter shape). `text`
    is already checked, or empty for a batch, whose items bring their own."""
    references = [
        item["path"] if isinstance(item, dict) else item for item in settings.get("references", [])
    ]
    if any(not Path(path).is_file() for path in references):
        raise BusinessError(t("page_generate.remove_missing_references"))
    values = {
        name: number(settings.get(name), default) for name, default in NUMBER_DEFAULTS.items()
    }
    if not 0 <= values["seconds"] <= MAX_CLIP_SECONDS:
        raise BusinessError(t("page_generate.length_out_of_range", seconds=MAX_CLIP_SECONDS))
    fast = model == model_files.FAST
    check_voice_source(references, settings.get("voice_caption"))
    # 1 means off; it is then left out so the runtime skips the scaling entirely.
    strength = values["speaker_strength"]
    return {
        "text": text,
        "voice_caption": caption(settings.get("voice_caption")),
        "style_caption": caption(settings.get("style_caption")),
        "ref_wavs": references or None,
        "num_steps": steps_when_fast if fast else values["steps"],
        "num_candidates": values["num_candidates"],
        "seed": values["seed"] if values["seed"] >= 0 else None,
        "seconds": values["seconds"] or None,
        "duration_scale": values["duration_scale"],
        "cfg_scale_text": values["cfg_text"],
        "cfg_scale_voice": values["cfg_voice"],
        "cfg_scale_style": values["cfg_style"],
        "cfg_scale_tag": values["cfg_tag"],
        "cfg_scale_speaker": values["cfg_speaker"],
        "speaker_kv_scale": strength if strength > 1 and not fast else None,
        "trim_tail": settings.get("trim_tail", True) is not False,
        "lora_adapter": voice["adapter"] if voice else None,
    }


def task_payload(
    kind: str,
    request: dict,
    *,
    voice_id: str | None,
    voice_name: str,
    base: str | None,
    model: str | None,
    output: Path,
    batch: str | None = None,
    items: list | None = None,
) -> dict:
    """The payload TaskManager starts a `generate` or `batch` task with."""
    payload = {
        "kind": kind,
        "request": request,
        "voice": voice_name,
        "voice_id": voice_id,
        "base": base,
        "model": model,
        "output": str(output),
    }
    if kind == "batch":
        for item in items or ():
            check_voice_source(request.get("ref_wavs"), item.get("voice_caption"))
        payload.update(batch=batch, items=items)
    return payload


def voice_label(voice: dict | None) -> str:
    return voice["name"] if voice else str(t("page_generate.default_voice"))
