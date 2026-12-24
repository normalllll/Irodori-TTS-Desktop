"""What a generation request holds and which combinations are refused."""

from __future__ import annotations

import dataclasses
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from irodori_tts.desktop.base_models import (
    CATALOG,
    SMALL_ARCHITECTURE,
    InstalledBase,
    base_record,
)
from irodori_tts.desktop.generation_request import (
    build_request,
    preview_request,
    resolve_base,
    resolve_model,
    task_payload,
)
from irodori_tts.desktop.messages import BusinessError
from irodori_tts.inference_runtime import SamplingRequest

UPSTREAM_DEFAULTS = {field.name: field.default for field in dataclasses.fields(SamplingRequest)}


def build(**settings):
    return build_request(
        settings, text="こんにちは。", lora_model=None, model=None, steps_when_fast=0
    )


def installed(base_id, *, source="imported", dim=1024, standard=True, variants=()):
    return InstalledBase(
        id=base_id,
        name=base_id,
        source=source,
        repo=None,
        revision="r",
        checkpoint=Path("model.safetensors") if standard else None,
        architecture={**SMALL_ARCHITECTURE, "model_dim": dim},
        variants={key: Path(f"{key}.safetensors") for key in variants},
    )


class ChosenBaseTests(unittest.TestCase):
    """The base and checkpoint a generation uses, from what the settings choose."""

    def test_a_trained_lora_model_takes_the_chosen_base_only_where_it_fits(self):
        bases = [installed("made-on"), installed("same-shape"), installed("other", dim=2048)]
        lora_model = {"base_id": "made-on", "base": base_record(bases[0])}
        self.assertEqual(resolve_base(lora_model, bases, None), "made-on")
        self.assertEqual(resolve_base(lora_model, bases, "same-shape"), "same-shape")
        self.assertEqual(resolve_base(lora_model, bases, "other"), "made-on")
        self.assertEqual(resolve_base(lora_model, bases, "deleted"), "made-on")
        self.assertEqual(resolve_base({"base_id": "made-on"}, bases, "same-shape"), "made-on")
        self.assertEqual(resolve_base(None, bases, "other"), "other")
        self.assertEqual(resolve_base(None, bases, "deleted"), "made-on")

    def test_a_chosen_checkpoint_is_not_swapped_for_a_smaller_one(self):
        entry = CATALOG[0]
        bases = [installed(entry.id, source="catalog", variants=("low_vram",))]
        fits = patch(
            "irodori_tts.desktop.model_files.checkpoint_fits",
            side_effect=lambda _base, variant, _memory: variant == "low_vram",
        )
        with fits:
            self.assertEqual(resolve_model(None, bases, entry.id, 4), "low_vram")
            self.assertIsNone(resolve_model("standard", bases, entry.id, 4))
            self.assertEqual(resolve_model("low_vram", bases, entry.id, 24), "low_vram")
        # What is chosen but not installed gives way to what is.
        light = [installed(entry.id, standard=False, variants=("low_vram",))]
        self.assertEqual(resolve_model("standard", light, entry.id, 24), "low_vram")


class GenerationRequestTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.reference = Path(self.temp.name) / "reference.wav"
        self.reference.write_bytes(b"audio")

    def tearDown(self):
        self.temp.cleanup()

    def assert_refused(self, key, call):
        with self.assertRaises(BusinessError) as raised:
            call()
        self.assertEqual(raised.exception.message.key, key)

    def test_the_request_uses_the_runtimes_field_names(self):
        self.assertLessEqual(set(build()), set(UPSTREAM_DEFAULTS))

    def test_unset_guidance_matches_the_runtime(self):
        request = build()
        for name in ("text", "speaker", "voice", "style", "tag"):
            with self.subTest(name=name):
                self.assertEqual(
                    request[f"cfg_scale_{name}"], UPSTREAM_DEFAULTS[f"cfg_scale_{name}"]
                )

    def test_captions_are_stripped_and_blank_ones_left_out(self):
        request = build(voice_caption="  若い声 ", style_caption=" \n ")
        self.assertEqual(request["voice_caption"], "若い声")
        self.assertIsNone(request["style_caption"])

    def test_the_voice_comes_from_a_reference_or_a_caption_never_both(self):
        references = [str(self.reference)]
        self.assert_refused(
            "page_generate.voice_caption_with_reference",
            lambda: build(references=references, voice_caption="若い声"),
        )
        request = build(references=references, voice_caption="  ", style_caption="明るく")
        self.assertEqual(request["ref_wavs"], references)
        self.assertEqual(request["style_caption"], "明るく")

    def test_a_batch_item_cannot_add_a_voice_caption_to_a_reference(self):
        self.assert_refused(
            "page_generate.voice_caption_with_reference",
            lambda: task_payload(
                "batch",
                build(references=[str(self.reference)]),
                lora_model=None,
                base=None,
                model=None,
                output=Path(self.temp.name),
                batch="b",
                items=[{"text": "はい。", "voice_caption": "若い声"}],
            ),
        )

    def test_the_length_is_limited_to_one_clip(self):
        self.assertEqual(build(seconds=60)["seconds"], 60)
        self.assertIsNone(build(seconds=0)["seconds"])
        for seconds in (60.5, -1):
            with self.subTest(seconds=seconds):
                self.assert_refused(
                    "page_generate.length_out_of_range",
                    lambda value=seconds: build(seconds=value),
                )

    def test_a_preview_takes_the_reference_over_the_voice_caption(self):
        referenced = preview_request("a", "はい。", reference="r.wav", voice_caption="若い声")
        self.assertEqual(referenced["ref_wavs"], ["r.wav"])
        self.assertNotIn("voice_caption", referenced)
        captioned = preview_request("a", "はい。", voice_caption=" 若い声 ")
        self.assertEqual(captioned["voice_caption"], "若い声")
        self.assertNotIn("ref_wavs", captioned)
        self.assertLessEqual(set(referenced) | set(captioned), set(UPSTREAM_DEFAULTS))


if __name__ == "__main__":
    unittest.main()
