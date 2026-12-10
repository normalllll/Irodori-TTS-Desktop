"""What a generation request holds and which combinations are refused."""

from __future__ import annotations

import dataclasses
import tempfile
import unittest
from pathlib import Path

from irodori_tts.desktop.generation_request import (
    build_request,
    preview_request,
    task_payload,
)
from irodori_tts.desktop.messages import BusinessError
from irodori_tts.inference_runtime import SamplingRequest

UPSTREAM_DEFAULTS = {field.name: field.default for field in dataclasses.fields(SamplingRequest)}


def build(**settings):
    return build_request(settings, text="こんにちは。", voice=None, model=None, steps_when_fast=0)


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
            "generation_page.voice_caption_with_reference",
            lambda: build(references=references, voice_caption="若い声"),
        )
        request = build(references=references, voice_caption="  ", style_caption="明るく")
        self.assertEqual(request["ref_wavs"], references)
        self.assertEqual(request["style_caption"], "明るく")

    def test_a_batch_item_cannot_add_a_voice_caption_to_a_reference(self):
        self.assert_refused(
            "generation_page.voice_caption_with_reference",
            lambda: task_payload(
                "batch",
                build(references=[str(self.reference)]),
                voice_id=None,
                voice_name="voice",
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
                    "generation_page.length_out_of_range",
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
