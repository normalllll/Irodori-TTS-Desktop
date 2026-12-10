"""Preprocessing: what is refused up front, and the manifest the trainer reads."""

from __future__ import annotations

import json
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np
import soundfile as sf
import torch

from irodori_tts.config import SamplingConfig
from irodori_tts.dataset import LatentTextDataset
from irodori_tts.desktop import FRAMES_PER_SECOND, MAX_CLIP_SECONDS
from irodori_tts.desktop.materials import (
    MAX_CAPTION_LENGTH,
    MaterialProblems,
    edit_material,
    import_materials,
    set_voice_captions,
)
from irodori_tts.desktop.messages import BusinessError
from irodori_tts.desktop.storage import create_project, load_project, save_project
from irodori_tts.desktop.worker import initialize
from irodori_tts.task_control import TaskChannel

RATE = 8000


def tone(path, seconds):
    samples = np.arange(int(seconds * RATE)) / RATE
    sf.write(path, (0.3 * np.sin(2 * np.pi * 220 * samples)).astype("float32"), RATE)


class Codec:
    """Stands in for the audio codec: silent latents at its frame rate."""

    def encode_waveform(self, waveform, *, sample_rate):
        return torch.zeros(1, round(waveform.shape[1] / sample_rate * FRAMES_PER_SECOND), 32)


class ManifestTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        base = Path(self.temp.name)
        self.root = create_project(base / "projects", "manifest")
        folder = base / "recordings"
        folder.mkdir()
        tone(folder / "a.wav", MAX_CLIP_SECONDS)
        tone(folder / "b.wav", 1)
        (folder / "list.csv").write_text(
            "file_name,text,style_caption\n"
            'a.wav,<soft>こんにちは。</soft>[sigh],"明るく\nゆっくり"\n'
            "b.wav,はい。,\n",
            encoding="utf-8",
        )
        import_materials(self.root, folder, folder / "list.csv")

    def tearDown(self):
        self.temp.cleanup()

    def initialize(self):
        with patch("irodori_tts.codec.DACVAECodec.load", return_value=Codec()):
            return initialize({"project": str(self.root)}, TaskChannel(), {"codec": "fixture"})

    def items(self):
        return {item["file_name"]: item for item in load_project(self.root)["materials"]}

    def test_the_trainer_reads_the_captions_and_keeps_the_tags(self):
        set_voice_captions(self.root, ["若い声", " ", "落ち着いた声"])
        self.initialize()
        manifest = self.root / "initialized/manifest.jsonl"
        rows = [json.loads(line) for line in manifest.read_text(encoding="utf-8").splitlines()]
        self.assertEqual(
            set(rows[0]),
            {
                "text",
                "voice_captions",
                "style_captions",
                "speaker_id",
                "latent_path",
                "num_frames",
            },
        )
        self.assertIn("<soft>", rows[0]["text"])
        self.assertIn("[sigh]", rows[0]["text"])
        self.assertEqual([row["voice_captions"] for row in rows], [["若い声", "落ち着いた声"]] * 2)
        self.assertEqual([row["style_captions"] for row in rows], [["明るく", "ゆっくり"], []])
        self.assertEqual(rows[0]["num_frames"], MAX_CLIP_SECONDS * FRAMES_PER_SECOND)
        dataset = LatentTextDataset(manifest, latent_dim=32, sampling=SamplingConfig())
        for index in range(len(rows)):
            dataset[index]

    def test_every_violation_is_reported_at_once(self):
        long = "あ" * (MAX_CAPTION_LENGTH + 1)
        items = self.items()
        edit_material(
            self.root, items["b.wav"]["id"], text="はい。", style_captions=[long], included=True
        )
        project = load_project(self.root)
        # Saved past the checks of the editing functions, as a hand-edited project would be.
        project["voice_captions"] = [long]
        save_project(self.root, project)
        tone(self.root / items["a.wav"]["path"], MAX_CLIP_SECONDS + 1)
        with patch("irodori_tts.codec.DACVAECodec.load") as load:
            with self.assertRaises(MaterialProblems) as raised:
                initialize({"project": str(self.root)}, TaskChannel(), {"codec": "fixture"})
            load.assert_not_called()
        self.assertEqual(
            [(problem["id"], problem["reason"].key) for problem in raised.exception.items],
            [
                (items["a.wav"]["id"], "materials.recording_exceeds_60_seconds"),
                (items["b.wav"]["id"], "materials.style_caption_too_long"),
                (None, "materials.voice_caption_too_long"),
            ],
        )
        self.assertFalse((self.root / "initialized/manifest.jsonl").exists())

    def test_a_clip_that_encodes_too_long_never_reaches_the_manifest(self):
        with patch.object(
            Codec,
            "encode_waveform",
            return_value=torch.zeros(1, MAX_CLIP_SECONDS * FRAMES_PER_SECOND + 1, 32),
        ):
            with self.assertRaises(BusinessError):
                self.initialize()
        self.assertFalse((self.root / "initialized/manifest.jsonl").exists())


if __name__ == "__main__":
    unittest.main()
