"""Preprocessing: what is refused up front, and the manifest the trainer reads."""

from __future__ import annotations

import json
import sys
import tempfile
import threading
import unittest
from pathlib import Path
from unittest.mock import patch

import numpy as np
import soundfile as sf
import torch

from irodori_tts.config import SamplingConfig
from irodori_tts.dataset import LatentTextDataset
from irodori_tts.desktop import FRAMES_PER_SECOND, MAX_CLIP_SECONDS
from irodori_tts.desktop.latent_cache import LatentCache
from irodori_tts.desktop.materials import (
    MAX_CAPTION_LENGTH,
    MaterialProblems,
    edit_material,
    import_materials,
    set_voice_captions,
)
from irodori_tts.desktop.messages import BusinessError
from irodori_tts.desktop.resources import CODEC_REVISION
from irodori_tts.desktop.storage import create_project, load_project, save_project
from irodori_tts.desktop.worker import initialize
from irodori_tts.task_control import TaskChannel

RATE = 8000


def tone(path, seconds):
    samples = np.arange(int(seconds * RATE)) / RATE
    sf.write(path, (0.3 * np.sin(2 * np.pi * 220 * samples)).astype("float32"), RATE)


class Codec:
    """Stands in for the audio codec: latents at its frame rate, filled with the loudest
    sample, so that latents of different audio differ."""

    sample_rate = RATE

    def __init__(self):
        self.encoded = 0

    def encode_waveform(self, waveform, *, sample_rate):
        self.encoded += 1
        frames = round(waveform.shape[1] / sample_rate * FRAMES_PER_SECOND)
        return torch.full((1, frames, 32), float(waveform.abs().max()))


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

    def initialize(self, codec=None):
        with patch("irodori_tts.codec.DACVAECodec.load", return_value=codec or Codec()):
            return initialize(
                {"project": str(self.root), "rebuild": True}, TaskChannel(), {"codec": "fixture"}
            )

    def latents(self):
        """Published latents by file name, read back."""
        rows = [
            json.loads(line)
            for line in (self.root / "preprocessed/manifest.jsonl").read_text("utf-8").splitlines()
        ]
        names = {item["id"]: name for name, item in self.items().items()}
        return {
            names[Path(row["latent_path"]).stem]: torch.load(
                self.root / "preprocessed" / row["latent_path"], weights_only=True
            )
            for row in rows
        }

    def cache(self):
        return LatentCache(self.root, CODEC_REVISION)

    def cached(self):
        """The recordings whose latents are kept, and the files that hold them."""
        cache = self.cache()
        return sorted(cache.known.values()), sorted(path.stem for path in cache.folder.glob("*.pt"))

    def items(self):
        return {item["file_name"]: item for item in load_project(self.root)["materials"]}

    def test_the_trainer_reads_the_captions_and_keeps_the_tags(self):
        set_voice_captions(self.root, ["若い声", " ", "落ち着いた声"])
        self.initialize()
        manifest = self.root / "preprocessed/manifest.jsonl"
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

    def test_a_rebuild_encodes_only_audio_it_has_not_encoded_before(self):
        codec = Codec()
        self.initialize(codec)
        self.assertEqual(codec.encoded, 2)
        first = self.latents()
        items = self.items()
        kept = sorted(item["sha256"] for item in items.values())
        self.assertEqual(self.cached(), (kept, [name[:16] for name in kept]))
        # A text edit changes the manifest only: nothing is encoded, the codec is not loaded.
        edit_material(
            self.root, items["b.wav"]["id"], text="いいえ。", style_captions=[], included=True
        )
        with patch("irodori_tts.codec.DACVAECodec.load") as load:
            initialize(
                {"project": str(self.root), "rebuild": True}, TaskChannel(), {"codec": "fixture"}
            )
            load.assert_not_called()
        rows = (self.root / "preprocessed/manifest.jsonl").read_text("utf-8")
        self.assertIn("いいえ。", rows)
        self.assertEqual(
            {name: latent.tolist() for name, latent in self.latents().items()},
            {name: latent.tolist() for name, latent in first.items()},
        )
        # New audio for one recording: only it is encoded, and its old latent leaves the cache.
        replacement = Path(self.temp.name) / "louder.wav"
        samples = np.arange(RATE) / RATE
        sf.write(replacement, (0.6 * np.sin(2 * np.pi * 220 * samples)).astype("float32"), RATE)
        edit_material(
            self.root,
            items["b.wav"]["id"],
            text="いいえ。",
            style_captions=[],
            included=True,
            replacement=replacement,
        )
        codec = Codec()
        self.initialize(codec)
        self.assertEqual(codec.encoded, 1)
        latents = self.latents()
        self.assertAlmostEqual(float(latents["b.wav"].max()), 0.6, places=3)
        self.assertTrue(torch.equal(latents["a.wav"], first["a.wav"]))
        kept = sorted(item["sha256"] for item in self.items().values())
        self.assertEqual(self.cached(), (kept, [name[:16] for name in kept]))

    def test_another_codec_revision_encodes_everything_again(self):
        self.initialize()
        old = self.cache().folder
        with patch("irodori_tts.desktop.worker.CODEC_REVISION", "f" * 40):
            codec = Codec()
            self.initialize(codec)
            self.assertEqual(codec.encoded, 2)
        self.assertFalse(old.exists())
        self.assertEqual(len(LatentCache(self.root, "f" * 40).known), 2)

    def test_a_cached_latent_is_only_taken_for_the_audio_it_was_made_from(self):
        self.initialize()
        a, b = (self.items()[name] for name in ("a.wav", "b.wav"))
        cache = self.cache()
        path = cache.find(b["sha256"])
        # Another recording whose checksum begins with the same 16 characters.
        twin = b["sha256"][:16] + "0" * 48
        self.assertIsNone(cache.find(twin))
        cache.keep(twin, cache.find(a["sha256"]))
        self.assertEqual(cache.find(twin), path)
        for known in (cache, self.cache()):
            self.assertIsNone(known.find(b["sha256"]))
        codec = Codec()
        self.initialize(codec)
        self.assertEqual(codec.encoded, 1)
        self.assertEqual(self.latents()["b.wav"].shape, (FRAMES_PER_SECOND, 32))
        # A file no line describes, or one of another codec whose name is the same, is no entry.
        index = cache.folder / "index.txt"
        lines = index.read_text("ascii")
        index.write_text(lines.replace(CODEC_REVISION, CODEC_REVISION[:16] + "0" * 24), "ascii")
        self.assertEqual(self.cache().known, {})

    def test_a_damaged_cached_latent_is_encoded_again(self):
        self.initialize()
        b = self.items()["b.wav"]
        self.cache().find(b["sha256"]).write_bytes(b"not a tensor")
        codec = Codec()
        self.initialize(codec)
        self.assertEqual(codec.encoded, 1)
        self.assertEqual(self.latents()["b.wav"].shape, (FRAMES_PER_SECOND, 32))

    def test_a_reader_that_cannot_start_fails_the_task_instead_of_waiting(self):
        outcome = []

        def run():
            try:
                self.initialize()
            except BaseException as exc:
                outcome.append(exc)

        with patch.dict(sys.modules, {"torchaudio": None}):
            worker = threading.Thread(target=run, daemon=True)
            worker.start()
            worker.join(30)
        self.assertFalse(worker.is_alive())
        self.assertIsInstance(outcome[0], ImportError)
        self.assertFalse((self.root / "preprocessed/manifest.jsonl").exists())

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
        self.assertFalse((self.root / "preprocessed/manifest.jsonl").exists())

    def test_a_clip_that_encodes_too_long_never_reaches_the_manifest(self):
        with patch.object(
            Codec,
            "encode_waveform",
            return_value=torch.zeros(1, MAX_CLIP_SECONDS * FRAMES_PER_SECOND + 1, 32),
        ):
            with self.assertRaises(BusinessError):
                self.initialize()
        self.assertFalse((self.root / "preprocessed/manifest.jsonl").exists())


if __name__ == "__main__":
    unittest.main()
