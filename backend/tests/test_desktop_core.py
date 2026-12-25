from __future__ import annotations

import base64
import copy
import csv
import json
import os
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import tomllib
import types
import unittest
import zipfile
from dataclasses import replace
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import numpy as np
import soundfile as sf
import torch

from irodori_tts.config import load_config_yaml
from irodori_tts.desktop import asr, base_models
from irodori_tts.desktop.asr import addons, importing, recognition
from irodori_tts.desktop.asr.addons import isolation_environment
from irodori_tts.desktop.base_models import SMALL_ARCHITECTURE
from irodori_tts.desktop.exports import export_audio_file, export_project, import_project, redact
from irodori_tts.desktop.materials import (
    edit_material,
    import_materials,
    mark_reviewed,
    materials_fingerprint,
    not_japanese,
    place_transcribing,
    project_peaks,
    record_transcripts,
    text_edited,
    text_protected,
    transcript_state,
    waveform_peaks,
)
from irodori_tts.desktop.messages import BusinessError
from irodori_tts.desktop.recovery import recover_records
from irodori_tts.desktop.splitting import split_points
from irodori_tts.desktop.storage import (
    AppStore,
    clean_project,
    create_project,
    default_settings,
    load_project,
    project_lock,
    read_json,
    reconcile_sources,
    save_project,
    within,
    write_json,
)
from irodori_tts.desktop.training import (
    normalize_preset,
    write_trainer_config,
)
from irodori_tts.task_control import TaskCancelled
from irodori_tts.training.data import split_train_valid_indices

# The shape of a base no catalog entry has.
LARGE_ARCHITECTURE = {
    **SMALL_ARCHITECTURE,
    "model_dim": 2048,
    "num_layers": 24,
    "num_heads": 32,
}


def second_catalog():
    """The catalog with a second base beside the default one."""
    from irodori_tts.desktop.base_models import CATALOG

    other = replace(
        CATALOG[0],
        id="other-base",
        name="Other base",
        repo="Aratako/Other-base",
        architecture=LARGE_ARCHITECTURE,
        variants=(),
        default=False,
    )
    return patch.object(base_models, "CATALOG", (*CATALOG, other))


class AdapterFixture(torch.nn.Linear):
    """A serialization fixture, never counted as real training acceptance."""

    def __init__(self):
        super().__init__(2, 2)

    def save_pretrained(self, path):
        (path / "adapter_config.json").write_text("{}")
        torch.save(self.state_dict(), path / "adapter_model.bin")


class TrainingSettingsTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)

    def tearDown(self):
        self.temp.cleanup()

    def test_json_exponent_roundtrip_and_small_dataset_preset(self):
        write_json(self.root / "config.json", {"train": {"learning_rate": 1e-5}})
        self.assertIsInstance(
            load_config_yaml(write_trainer_config(self.root))["train"]["learning_rate"], float
        )
        one = normalize_preset({"max_steps": 3}, 1)
        self.assertEqual(one["valid_ratio"], 0)
        self.assertEqual(one["valid_every"], 0)
        self.assertLess(one["warmup_steps"], one["max_steps"])
        a = split_train_valid_indices(num_samples=2, valid_ratio=0.05, seed=0)
        b = split_train_valid_indices(num_samples=2, valid_ratio=0.05, seed=0)
        self.assertEqual([len(x) for x in a], [1, 1])
        self.assertTrue(all(torch.equal(x, y) for x, y in zip(a, b, strict=True)))

    def test_manual_training_validation_is_explicit(self):
        config = normalize_preset({"max_steps": 100}, 152)
        self.assertEqual((config["valid_every"], config["valid_ratio"]), (0, 0))
        enabled = normalize_preset({"max_steps": 100, "valid_every": 10}, 152)
        self.assertEqual((enabled["valid_every"], enabled["valid_ratio"]), (10, 0.05))
        disabled = normalize_preset({"max_steps": 100, "valid_every": 0, "batch_size": 2}, 2)
        self.assertEqual((disabled["valid_ratio"], disabled["valid_every"]), (0, 0))

    def test_normalization_does_not_generate_a_count_only_budget(self):
        from irodori_tts.desktop.messages import BusinessError

        for count in (1, 33, 152, 1000):
            with self.subTest(count=count), self.assertRaises(BusinessError):
                normalize_preset({}, count)

    def test_budget_schedule_respects_explicit_values(self):
        one = normalize_preset({"max_steps": 1}, 1)
        self.assertEqual((one["warmup_steps"], one["save_every"]), (0, 1))
        custom = normalize_preset({"max_steps": 950, "warmup_steps": 0, "save_every": 17}, 152)
        self.assertEqual((custom["warmup_steps"], custom["save_every"]), (0, 17))
        for steps in (13, 207, 313, 950, 6251):
            config = normalize_preset({"max_steps": steps}, 152)
            self.assertEqual(config["max_steps"], steps)
            self.assertLess(config["warmup_steps"], steps)
            self.assertGreaterEqual(config["save_every"], 1)
        # Neither a changed dataset count nor a changed batch rewrites an explicit budget.
        for count, batch in ((2, 1), (19, 4), (152, 16)):
            config = normalize_preset({"max_steps": 317, "batch_size": batch}, count)
            self.assertEqual(config["max_steps"], 317)

    def test_a_run_needs_its_settings_filled_in(self):
        from irodori_tts.desktop.messages import BusinessError

        self.assertFalse(normalize_preset({"max_steps": 100}, 152)["length_bucket_enabled"])
        for empty in (
            {"batch_size": 0},
            {"max_steps": 0},
            {"gradient_accumulation_steps": 0},
            {"gradient_checkpointing": None},
        ):
            with self.assertRaises(BusinessError):
                normalize_preset({"max_steps": 100, **empty}, 152)
        self.assertFalse(
            normalize_preset({"max_steps": 100, "gradient_checkpointing": False}, 152)[
                "gradient_checkpointing"
            ]
        )
        with self.assertRaises(BusinessError):
            normalize_preset(
                {"max_steps": 100, "batch_size": 8, "gradient_accumulation_steps": 1}, 3
            )


class FolderNameTests(unittest.TestCase):
    def test_folders_are_named_for_people_to_read(self):
        from irodori_tts.desktop.storage import folder_name, stamp

        self.assertEqual(folder_name("千世"), "千世")
        self.assertEqual(folder_name('a/b:c*?"'), "a_b_c___")
        self.assertEqual(folder_name("  ..voice.. "), "voice")
        self.assertEqual(folder_name("con"), "_con")
        self.assertEqual(folder_name(""), "_")
        self.assertEqual(len(folder_name("x" * 80)), 40)
        self.assertRegex(stamp(), r"^\d{8}-\d{6}-[0-9a-f]{4}$")
        with tempfile.TemporaryDirectory() as directory:
            parent = Path(directory)
            first = create_project(parent, "千世")
            second = create_project(parent, "千世")
            self.assertEqual((first.name, second.name), ("千世", "千世 2"))
            # The folder carries the name; the ID is still a fresh one of its own.
            self.assertNotEqual(load_project(first)["id"], load_project(second)["id"])


class ProjectTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.project = create_project(self.root / "projects", "テスト Project")
        self.source = self.root / "source"
        self.source.mkdir()
        # Existing valid audio; no synthetic fixture is counted as GPU acceptance.
        existing = Path(__file__).resolve().parent / "fixtures/voice_design.wav"
        import shutil

        shutil.copyfile(existing, self.source / "example.wav")
        self.csv = self.source / "text.csv"
        with self.csv.open("w", encoding="utf-8-sig", newline="") as stream:
            writer = csv.writer(stream)
            writer.writerow(["file_name", "text", "style_caption"])
            writer.writerow(["example.wav", 'Japanese，with "quotes" and a comma,', "caption"])

    def tearDown(self):
        self.temp.cleanup()

    def test_managed_copy_csv_revision_external_change_and_project_lock(self):
        imported = import_materials(self.project, self.source, self.csv)
        project = load_project(self.project)
        item = imported[0]
        self.assertEqual(item["text"], 'Japanese，with "quotes" and a comma,')
        original = self.source / "example.wav"
        original.unlink()
        self.assertTrue((self.project / item["path"]).exists())
        with project_lock(self.project), self.assertRaises(ValueError):
            edit_material(
                self.project, item["id"], text="changed", style_captions=[], included=True
            )
        edit_material(
            self.project, item["id"], text="こんにちは。", style_captions=[], included=False
        )
        edited = load_project(self.project)
        self.assertEqual(edited["revision"], project["revision"] + 1)
        managed = self.project / item["path"]
        audio, rate = sf.read(managed)
        sf.write(managed, audio * 0.9, rate)
        self.assertTrue(reconcile_sources(self.project, edited))
        self.assertEqual(load_project(self.project)["revision"], project["revision"] + 2)

    def test_csv_rows_match_by_name_when_the_path_differs(self):
        rows = self.source / "rows.csv"
        rows.write_text("file_name,text\nwavs/EXAMPLE,テキスト\n", encoding="utf-8")
        self.assertEqual(import_materials(self.project, self.source, rows)[0]["text"], "テキスト")

    def test_csv_matching_no_recording_is_refused_before_copying(self):
        rows = self.source / "rows.csv"
        rows.write_text("file_name,text\nother.wav,テキスト\n", encoding="utf-8")
        with self.assertRaises(BusinessError):
            import_materials(self.project, self.source, rows)
        self.assertFalse(any((self.project / "recordings").glob("*")))

    def test_sidecar_transcripts_in_utf16_are_read(self):
        (self.source / "example.txt").write_text("こんにちは", encoding="utf-16")
        self.assertEqual(import_materials(self.project, self.source)[0]["text"], "こんにちは")

    def test_metadata_failed_replace_preserves_old_record(self):
        path = self.project / "project.json"
        original = path.read_bytes()
        with (
            patch("irodori_tts.desktop.storage.os.replace", side_effect=OSError("full disk")),
            self.assertRaises(OSError),
        ):
            write_json(path, {"broken": True})
        self.assertEqual(path.read_bytes(), original)

    def test_failed_audio_export_preserves_previous_export(self):
        destination = self.root / "export.wav"
        destination.write_bytes(b"previous complete export")
        with (
            patch("irodori_tts.desktop.exports.shutil.copyfile", side_effect=OSError("full disk")),
            self.assertRaises(OSError),
        ):
            export_audio_file(self.source / "example.wav", destination)
        self.assertEqual(destination.read_bytes(), b"previous complete export")

    def test_project_archive_roundtrip_and_path_escape_rejected(self):
        import_materials(self.project, self.source, self.csv)
        archive = self.root / "project.iroproject"
        export_project(self.project, archive)
        moved = import_project(archive, self.root / "移動 Folder")
        self.assertEqual(load_project(moved)["materials"], load_project(self.project)["materials"])
        with self.assertRaises(ValueError):
            within(self.project, "../external")
        malicious = self.root / "escape.iroproject"
        with zipfile.ZipFile(malicious, "w") as zip_file:
            zip_file.writestr("package.json", json.dumps({"kind": "project", "format_version": 1}))
            zip_file.writestr("../escaped", "bad")
        with self.assertRaises(ValueError):
            import_project(malicious, self.root / "imports")
        self.assertFalse((self.root / "imports/escaped").exists())

    def test_diagnostics_redacts_secrets_and_request_text(self):
        value = redact(
            {
                "token": "hf_private",
                "request": {"text": "private transcript"},
                "error": "https://user:password@host/path Bearer secret",
            }
        )
        self.assertNotIn("private", json.dumps(value))
        self.assertNotIn("password@", json.dumps(value))
        self.assertNotIn("Bearer secret", json.dumps(value))

    @unittest.skipUnless(os.name == "nt", "Windows directory-junction boundary")
    def test_cleanup_rejects_actual_windows_directory_junction(self):
        external = self.root / "external"
        external.mkdir()
        marker = external / "keep.txt"
        marker.write_text("keep")
        initialized = self.project / "preprocessed"
        initialized.mkdir()
        junction = initialized / "junction"
        result = subprocess.run(
            ["cmd", "/c", "mklink", "/J", str(junction), str(external)],
            capture_output=True,
            creationflags=subprocess.CREATE_NO_WINDOW,
        )
        self.assertEqual(result.returncode, 0, result.stderr)
        try:
            with self.assertRaises(ValueError):
                clean_project(self.project, "preprocessed")
            self.assertEqual(marker.read_text(), "keep")
        finally:
            os.rmdir(junction)

    def test_managed_import_from_other_drive(self):
        fixture = Path(__file__).resolve().parent / "fixtures"
        imported = import_materials(self.project, fixture, fixture / "transcripts.csv")
        self.assertEqual(len(imported), 2)
        self.assertTrue(all((self.project / item["path"]).is_file() for item in imported))


class StoreReviewTests(unittest.TestCase):
    """Settings recovery, portable locations, safe deletes and package identity."""

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.data = self.root / "data"

    def tearDown(self):
        self.temp.cleanup()

    def test_packages_carry_ffmpeg_from_a_shared_build_zip(self):
        from irodori_tts import _carried_ffmpeg
        from scripts import build_desktop

        archive = self.root / "ffmpeg.zip"
        with zipfile.ZipFile(archive, "w") as stream:
            for name in (
                "ffmpeg-8/LICENSE.txt",
                "ffmpeg-8/bin/avcodec-62.dll",
                "ffmpeg-8/bin/ffmpeg.exe",
                "ffmpeg-8/bin/ffplay.exe",
                "ffmpeg-8/include/libavutil/time.h",
                "ffmpeg-8/doc/LICENSE.txt/../ffmpeg.html",
            ):
                stream.writestr(name, "x")
        unpacked = self.root / "checkout/runtime/ffmpeg"
        build_desktop.unpack_ffmpeg(archive, unpacked)
        self.assertEqual(
            sorted(path.name for path in unpacked.iterdir()),
            ["LICENSE.txt", "avcodec-62.dll", "ffmpeg.exe"],
        )
        package = self.root / "package"
        build_desktop.stage_ffmpeg(package, unpacked)
        self.assertTrue((package / "runtime/ffmpeg/LICENSE.txt").is_file())
        # A checkout has it under its backend folder, an installed copy beside that folder.
        self.assertEqual(_carried_ffmpeg(self.root / "checkout"), unpacked)
        self.assertEqual(_carried_ffmpeg(package / "backend"), package / "runtime/ffmpeg")
        self.assertIsNone(_carried_ffmpeg(self.root / "elsewhere/backend"))

        static = self.root / "static.zip"
        with zipfile.ZipFile(static, "w") as stream:
            stream.writestr("ffmpeg-8/bin/ffmpeg.exe", "x")
        with self.assertRaises(RuntimeError):
            build_desktop.unpack_ffmpeg(static, unpacked)
        self.assertTrue((unpacked / "avcodec-62.dll").is_file())
        with self.assertRaises(RuntimeError):
            build_desktop.stage_ffmpeg(self.root / "other", self.root / "missing")

    def test_packages_carry_installed_addons_and_no_models(self):
        from irodori_tts.desktop import asr
        from scripts import build_desktop

        stage, source = self.root / "stage", self.root / "addons"
        (source / "qwen3-asr/site").mkdir(parents=True)
        (source / "qwen3-asr/site/module.py").write_text("", encoding="utf-8")
        current = {"qwen3-asr"}
        installed = []
        with (
            patch.object(
                asr, "addon_state", side_effect=lambda key, root: {"ready": key in current}
            ),
            patch.object(
                asr,
                "install_addon",
                side_effect=lambda key, root, progress: installed.append((key, root)),
            ),
        ):
            self.assertEqual(build_desktop.stage_addons(stage, source), [])
            self.assertEqual(installed, [("funasr", stage / "resources/addons")])
            self.assertTrue((stage / "resources/addons/qwen3-asr/site/module.py").is_file())
            # Offline, a missing add-on is left out instead of downloaded.
            installed.clear()
            offline = self.root / "offline"
            self.assertEqual(build_desktop.stage_addons(offline, source, offline=True), ["funasr"])
            self.assertEqual(installed, [])

    def test_every_model_file_has_a_pinned_size_and_hash(self):
        from irodori_tts.desktop import asr
        from irodori_tts.desktop.base_models import CATALOG
        from irodori_tts.desktop.model_files import load_pins, pinned_models

        pins = load_pins()
        for spec in [*pinned_models(), *(m for b in asr.BACKENDS for m in b.models)]:
            entry = pins[spec.repo]
            self.assertEqual(entry["revision"], spec.revision, spec.repo)
            for name in spec.files:
                self.assertRegex(entry["files"][name]["sha256"], r"^[0-9a-f]{64}$", name)
        # Base models follow their repository's latest commit: no pin holds them back.
        for entry in CATALOG:
            for repo in (entry.repo, *(variant.repo for variant in entry.variants)):
                self.assertNotIn(repo, pins)

    def test_large_downloads_resume_where_they_stopped_and_are_verified(self):
        import hashlib
        import types

        from irodori_tts.desktop import resources
        from irodori_tts.desktop.messages import BusinessError
        from irodori_tts.task_control import TaskCancelled

        content = bytes(range(256)) * 40
        etag = hashlib.sha256(content).hexdigest()
        requests = []

        class Response:
            def __init__(self, start, ranged):
                self.status_code = 206 if ranged and start else 200
                self.body = content[start:] if self.status_code == 206 else content

            def __enter__(self):
                return self

            def __exit__(self, *_):
                return False

            def raise_for_status(self):
                pass

            def iter_bytes(self, size):
                for offset in range(0, len(self.body), 1000):
                    yield self.body[offset : offset + 1000]

        def session(ranged=True):
            def stream(method, url, headers, **_):
                requests.append(headers.get("Range"))
                start = int(headers["Range"][6:-1]) if "Range" in headers else 0
                return Response(start, ranged)

            return types.SimpleNamespace(stream=stream)

        metadata = types.SimpleNamespace(size=len(content), etag=etag)
        # A file the cache already has is used without asking the server (works offline).
        present = self.root / "present.bin"
        present.write_bytes(content)
        with (
            patch("huggingface_hub.try_to_load_from_cache", return_value=str(present)),
            patch("huggingface_hub.get_hf_file_metadata", side_effect=AssertionError("network")),
        ):
            resources.resumable_blob("org/name", "f.bin", "rev")
        with (
            patch.dict(os.environ, {"HF_HOME": str(self.root / "hf")}),
            patch.object(resources, "LARGE_FILE", 1),
            patch("huggingface_hub.get_hf_file_metadata", return_value=metadata),
            patch("huggingface_hub.utils.get_session", return_value=session()),
        ):
            blobs = self.root / "hf/hub/models--org--name/blobs"
            received = []

            def stop_after_half():
                return sum(received) >= len(content) // 2

            with self.assertRaises(TaskCancelled):
                resources.resumable_blob(
                    "org/name", "f.bin", "rev", cancel=stop_after_half, progress=received.append
                )
            kept = (blobs / f"{etag}.partial").stat().st_size
            self.assertGreater(kept, 0)
            received.clear()
            resources.resumable_blob("org/name", "f.bin", "rev", progress=received.append)
            self.assertEqual(requests[-1], f"bytes={kept}-")
            self.assertEqual(received[0], kept)
            self.assertEqual((blobs / etag).read_bytes(), content)
            self.assertFalse((blobs / f"{etag}.partial").exists())
            # A server that ignores the range sends everything again; it replaces the partial.
            (blobs / etag).unlink()
            (blobs / f"{etag}.partial").write_bytes(content[:100])
            with patch("huggingface_hub.utils.get_session", return_value=session(ranged=False)):
                resources.resumable_blob("org/name", "f.bin", "rev")
            self.assertEqual((blobs / etag).read_bytes(), content)
            # Damaged bytes are removed instead of being placed in the cache.
            (blobs / etag).unlink()
            (blobs / f"{etag}.partial").write_bytes(b"x" * len(content))
            with self.assertRaises(BusinessError):
                resources.resumable_blob("org/name", "f.bin", "rev")
            self.assertFalse((blobs / etag).exists())
            self.assertFalse((blobs / f"{etag}.partial").exists())

    def test_a_folder_too_long_for_windows_paths_is_named(self):
        from irodori_tts.desktop import resources

        short, cache = Path("C:/Irodori/data"), Path("C:/Irodori/.cache")
        deep = Path("C:/" + "d" * (resources.MAX_PATH - resources.DATA_DEPTH))
        with patch.object(resources, "long_paths_enabled", return_value=False):
            self.assertEqual(resources.paths_too_long(short, cache), [])
            self.assertEqual(resources.paths_too_long(deep, cache), [deep.resolve()])
        with patch.object(resources, "long_paths_enabled", return_value=True):
            self.assertEqual(resources.paths_too_long(deep, cache), [])

    def test_lora_packages_carry_inference_settings_but_not_local_references(self):
        import zipfile

        from irodori_tts.desktop.exports import export_lora_model, import_lora_model

        root = self.root / "project"
        checkpoint = root / "runs/r1/checkpoints/checkpoint_0000010"
        checkpoint.mkdir(parents=True)
        (checkpoint / "adapter_config.json").write_text("{}", encoding="utf-8")
        (checkpoint / "adapter_model.safetensors").write_bytes(b"weights")
        write_json(
            root / "runs/r1/inference_settings.json",
            {"duration_scale": 0.85, "references": [{"path": "C:/mine.wav"}]},
        )
        run = {
            "id": "r1",
            "name": "Hana",
            # A run written before runs recorded their base's architecture.
            "base": {"repo": "Aratako/Irodori-TTS-v5-Small", "revision": "rev1"},
            "step": 10,
            "checkpoint": "runs/r1/checkpoints/checkpoint_0000010",
        }
        package = self.root / "hana.zip"
        export_lora_model(root, run, package)
        with zipfile.ZipFile(package) as archive:
            settings = json.loads(archive.read("inference_settings.json"))
        self.assertEqual(settings, {"duration_scale": 0.85})
        imported = import_lora_model(package, self.root / "lora_models")
        self.assertEqual(read_json(imported / "inference_settings.json"), {"duration_scale": 0.85})
        # The package records the base with its architecture, so it finds its base anywhere.
        base = read_json(imported / "lora_model.json")["base"]
        self.assertEqual((base["id"], base["revision"]), ("v5-small", "rev1"))
        self.assertEqual(base["architecture"]["model_dim"], 1280)
        # The LoRA model list knows an imported LoRA model by its folder.
        self.assertEqual(read_json(imported / "lora_model.json")["id"], imported.name)
        # An imported LoRA model keeps its settings in its own folder and has no training step.
        write_json(imported / "inference_settings.json", {"duration_scale": 1.2})
        record = read_json(imported / "lora_model.json")
        record.pop("step", None)
        again = self.root / "again.zip"
        export_lora_model(imported.parent, {**record, "checkpoint": imported.name}, again, imported)
        with zipfile.ZipFile(again) as archive:
            self.assertEqual(
                json.loads(archive.read("inference_settings.json")), {"duration_scale": 1.2}
            )
            self.assertNotIn("step", json.loads(archive.read("lora_model.json")))

    def test_a_package_of_the_wrong_kind_is_named(self):
        import zipfile

        from irodori_tts.desktop.exports import import_lora_model, import_project

        files = {"project.json": b"{}", "package.json": b'{"kind": "project"}'}
        self.trainer_checkpoint(files, "runs/r1/checkpoints/checkpoint_0000010", model=None)
        project, adapter = self.root / "project.zip", self.root / "adapter.zip"
        other, text = self.root / "other.zip", self.root / "notes.zip"
        lora = {name.rpartition("/")[2]: data for name, data in files.items() if "/" in name}
        for path, content in ((project, files), (adapter, lora), (other, {"a.txt": b"a"})):
            with zipfile.ZipFile(path, "w") as archive:
                for name, data in content.items():
                    archive.writestr(name, data)
        text.write_text("no archive", encoding="utf-8")
        settings = self.root / "settings.json"
        settings.write_text("{}", encoding="utf-8")
        for action, path, key in (
            (import_lora_model, project, "exports.is_a_project_package"),
            (import_lora_model, settings, "exports.no_lora_adapter_in_package"),
            (import_project, adapter, "exports.is_a_lora_package"),
            (import_project, other, "exports.not_a_project_package"),
            (import_project, text, "exports.not_a_project_package"),
        ):
            with self.subTest(path.name), self.assertRaises(BusinessError) as caught:
                action(path, self.root / "imported")
            self.assertEqual(caught.exception.message.key, key)

    def test_a_package_of_an_earlier_version_imports_without_its_name_and_step(self):
        import zipfile

        from irodori_tts.desktop.exports import import_lora_model

        files = {}
        self.trainer_checkpoint(files, "x", model=None)
        files = {name.rpartition("/")[2]: data for name, data in files.items()}
        files["voice.json"] = b'{"format_version": 1, "name": "Hana", "step": 10}'
        files["inference_settings.json"] = b'{"duration_scale": 0.85}'
        files["avatar.png"] = b"picture"
        package = self.root / "old.zip"
        with zipfile.ZipFile(package, "w") as archive:
            for name, data in files.items():
                archive.writestr(name, data)
        imported = import_lora_model(package, self.root / "lora_models")
        record = read_json(imported / "lora_model.json")
        self.assertEqual((record["name"], record.get("step")), ("old", None))
        self.assertEqual(read_json(imported / "inference_settings.json"), {"duration_scale": 0.85})
        self.assertEqual((imported / "avatar.png").read_bytes(), b"picture")
        self.assertFalse((imported / "voice.json").exists())

    @staticmethod
    def trainer_checkpoint(files: dict, folder: str, *, model: dict | None, weights=b"weights"):
        """The files of a checkpoint folder as the upstream trainer saves it, at folder."""

        files[f"{folder}/adapter_config.json"] = b"{}"
        files[f"{folder}/adapter_model.safetensors"] = weights
        files[f"{folder}/trainer_state.pt"] = b"optimizer"
        files[f"{folder}/irodori_lora_metadata.json"] = b'{"base_init": {"checkpoint_path": "x"}}'
        if model is not False:
            config = {"model": {**SMALL_ARCHITECTURE, **(model or {})}, "train": {}}
            files[f"{folder}/config.json"] = json.dumps(config).encode()

    def test_trainer_checkpoints_import_from_nested_folders_keeping_only_what_inference_needs(
        self,
    ):
        import zipfile

        from irodori_tts.desktop.exports import import_lora_model, lora_model_candidates

        files = {"misuzu/README.txt": b"hello", "misuzu/samples/a.wav": b"RIFF"}
        self.trainer_checkpoint(files, "misuzu/runs/checkpoint_0001100", model=None)
        package = self.root / "misuzu.zip"
        with zipfile.ZipFile(package, "w") as archive:
            for name, data in files.items():
                archive.writestr(name, data)

        found = lora_model_candidates(package, self.root / "lora_models")
        self.assertEqual(
            found,
            [{"folder": "misuzu/runs/checkpoint_0001100", "name": "misuzu", "problem": None}],
        )
        imported = import_lora_model(package, self.root / "lora_models")
        self.assertEqual(
            sorted(path.name for path in imported.iterdir()),
            [
                "adapter_config.json",
                "adapter_model.safetensors",
                "config.json",
                "irodori_lora_metadata.json",
                "lora_model.json",
            ],
        )
        lora_model = read_json(imported / "lora_model.json")
        self.assertEqual(lora_model["name"], "misuzu")
        self.assertEqual(lora_model["step"], 1100)
        # Its config.json tells the shape; the commit it was trained on is not known.
        expected = {
            "id": "v5-small",
            "name": "Irodori-TTS v5 Small",
            "repo": "Aratako/Irodori-TTS-v5-Small",
            "revision": None,
            "architecture": SMALL_ARCHITECTURE,
        }
        self.assertEqual(lora_model["base"], expected)
        self.assertEqual(
            read_json(imported / "irodori_lora_metadata.json"), {"base_resource": expected}
        )
        self.assertEqual([p.name for p in (self.root / "lora_models").iterdir()], [imported.name])

    def test_a_package_with_several_sizes_offers_each_with_its_base(self):
        import zipfile

        from irodori_tts.desktop.base_models import match_record
        from irodori_tts.desktop.exports import import_lora_model, lora_model_candidates
        from irodori_tts.desktop.messages import BusinessError

        files = {}
        self.trainer_checkpoint(files, "hana/small", model=None)
        self.trainer_checkpoint(files, "hana/large", model=LARGE_ARCHITECTURE)
        package = self.root / "hana.zip"
        with zipfile.ZipFile(package, "w") as archive:
            for name, data in files.items():
                archive.writestr(name, data)

        found = {item["folder"]: item for item in lora_model_candidates(package, self.root / "v")}
        self.assertEqual(found["hana/small"]["name"], "hana small")
        # A LoRA model for a base not installed here is still kept: it names the base it needs.
        self.assertIsNone(found["hana/small"]["problem"])
        self.assertIsNone(found["hana/large"]["problem"])
        with self.assertRaises(BusinessError) as raised:
            import_lora_model(package, self.root / "v")
        self.assertEqual(raised.exception.message.key, "exports.choose_one_lora_model_in_package")
        large = import_lora_model(package, self.root / "v", "hana/large")
        base = read_json(large / "lora_model.json")["base"]
        self.assertEqual((base["id"], base["architecture"]), (None, LARGE_ARCHITECTURE))
        match = match_record(base, [])
        self.assertEqual((match.status, match.needs), ("missing", None))
        small = import_lora_model(package, self.root / "v", "hana/small")
        self.assertEqual(read_json(small / "lora_model.json")["name"], "hana small")

    def test_an_adapter_without_config_is_judged_by_its_tensor_shapes(self):
        from irodori_tts.desktop.exports import import_lora_model
        from irodori_tts.desktop.messages import BusinessError

        def safetensors(width, layers, projections=("wq", "wk_voice")):
            header = {
                f"base_model.model.blocks.{i}.attention.{name}.lora_A.weight": {
                    "dtype": "F32",
                    "shape": [16, width],
                    "data_offsets": [0, 0],
                }
                for i in range(layers)
                for name in projections
            }
            raw = json.dumps(header).encode()
            return len(raw).to_bytes(8, "little") + raw

        # Width and depth must both be a known base's; a shallower adapter is not Small's.
        for width, layers, base in (
            (1280, 12, "v5-small"),
            (2048, 24, None),
            (1280, 8, None),
            (640, 6, None),
        ):
            folder = self.root / f"checkpoint_final_{width}_{layers}"
            files = {}
            self.trainer_checkpoint(files, ".", model=False, weights=safetensors(width, layers))
            for name, data in files.items():
                (folder / name).parent.mkdir(parents=True, exist_ok=True)
                (folder / name).write_bytes(data)
            with self.subTest(width=width, layers=layers):
                if base:
                    # Choosing the adapter_config.json in the dialog takes its folder.
                    imported = import_lora_model(
                        folder / "adapter_config.json", self.root / "lora_models"
                    )
                    self.assertTrue((imported / "adapter_model.safetensors").is_file())
                    self.assertEqual(read_json(imported / "lora_model.json")["base"]["id"], base)
                else:
                    with self.assertRaises(BusinessError) as raised:
                        import_lora_model(folder, self.root / "lora_models")
                    self.assertEqual(
                        raised.exception.message.key, "exports.lora_base_model_unknown"
                    )

    def test_an_imported_base_identifies_an_adapter_of_its_own_shape(self):
        from irodori_tts.desktop.base_models import InstalledBase
        from irodori_tts.desktop.exports import import_lora_model

        def safetensors(width, layers):
            header = {
                f"blocks.{i}.attention.{name}.lora_A.weight": {
                    "dtype": "F32",
                    "shape": [16, width],
                    "data_offsets": [0, 0],
                }
                for i in range(layers)
                for name in ("wq", "wk_style")
            }
            raw = json.dumps(header).encode()
            return len(raw).to_bytes(8, "little") + raw

        shape = {**SMALL_ARCHITECTURE, "model_dim": 640, "num_layers": 6}
        mine = InstalledBase(
            "imported-aaaaaaaaaaaa", "Mine", "imported", None, None, Path("m"), shape
        )
        folder = self.root / "checkpoint_final"
        files = {}
        self.trainer_checkpoint(files, ".", model=False, weights=safetensors(640, 6))
        for name, data in files.items():
            (folder / name).parent.mkdir(parents=True, exist_ok=True)
            (folder / name).write_bytes(data)
        imported = import_lora_model(folder, self.root / "lora_models", bases=[mine])
        base = read_json(imported / "lora_model.json")["base"]
        self.assertEqual(base["architecture"], shape)
        self.assertIsNone(base["id"])

    def test_lora_packages_in_7z_and_rar_form_are_read_through_7zip(self):
        import subprocess

        from irodori_tts.desktop.exports import import_lora_model, lora_model_candidates
        from irodori_tts.desktop.model_files import seven_zip

        program = seven_zip()
        if program is None:
            self.skipTest("7-Zip is not installed")
        source = self.root / "source"
        files = {"notes.txt": b"x"}
        self.trainer_checkpoint(files, "hana [v2]/checkpoint_final", model=None)
        for name, data in files.items():
            (source / name).parent.mkdir(parents=True, exist_ok=True)
            (source / name).write_bytes(data)
        # Named .zip, as packages renamed by their sharer are.
        package = self.root / "hana.zip"
        subprocess.run(
            [program, "a", "-t7z", str(package), "."], cwd=source, check=True, capture_output=True
        )
        self.assertEqual(
            lora_model_candidates(package, self.root / "lora_models"),
            [{"folder": "hana [v2]/checkpoint_final", "name": "hana", "problem": None}],
        )
        imported = import_lora_model(package, self.root / "lora_models")
        self.assertEqual((imported / "adapter_model.safetensors").read_bytes(), b"weights")
        self.assertFalse((imported / "trainer_state.pt").exists())

    def test_model_files_import_from_folders_and_zips_and_reject_other_versions(self):
        import hashlib
        import zipfile

        from irodori_tts.desktop import model_files
        from irodori_tts.desktop.messages import BusinessError
        from irodori_tts.desktop.resources import ModelSpec

        weights, config = b"w" * 5000, b'{"a": 1}'
        pins = {
            "org/model": {
                "revision": "rev1",
                "files": {
                    name: {"size": len(data), "sha256": hashlib.sha256(data).hexdigest()}
                    for name, data in (("model.safetensors", weights), ("sub/config.json", config))
                },
            }
        }
        source = self.root / "from-a-friend"
        (source / "deep").mkdir(parents=True)
        (source / "deep/model.safetensors").write_bytes(weights)
        (source / "config.json").write_bytes(config)
        (source / "unrelated.txt").write_text("hello", encoding="utf-8")
        spec = ModelSpec("org/model", "rev1", ("model.safetensors", "sub/config.json"), 5008)
        item = model_files.Download("codec", "Codec", "required", "", (spec,))
        with (
            patch.object(model_files, "load_pins", return_value=pins),
            patch.object(model_files, "downloads", return_value=[item]),
            patch.dict(os.environ, {"HF_HOME": str(self.root / "hf")}),
        ):
            resources = self.root / "resources"
            result = model_files.import_model_files(source, resources)
            self.assertEqual(
                sorted(result["imported"]),
                ["org/model/model.safetensors", "org/model/sub/config.json"],
            )
            self.assertEqual(result["complete"], ["codec"])
            placed = model_files.snapshot_path("org/model", "rev1", "sub/config.json")
            self.assertEqual(placed.read_bytes(), config)
            # Importing again finds everything in place.
            again = model_files.import_model_files(source, resources)
            self.assertEqual((again["imported"], len(again["present"])), ([], 2))
            # An export imports into another computer's empty cache.
            package = self.root / "models.zip"
            model_files.export_model_files(["codec"], package, resources)
            with zipfile.ZipFile(package) as archive:
                self.assertIn(model_files.MANIFEST, archive.namelist())
            os.environ["HF_HOME"] = str(self.root / "other")
            moved = model_files.import_model_files(package, resources)
            self.assertEqual(len(moved["imported"]), 2)
            self.assertEqual(moved["complete"], ["codec"])
            # The same name and size with other content is refused, and leaves nothing behind.
            os.environ["HF_HOME"] = str(self.root / "third")
            (source / "deep/model.safetensors").write_bytes(b"x" * 5000)
            refused = model_files.import_model_files(source, resources)
            self.assertEqual(
                [name for name, _ in refused["rejected"]], [str(Path("deep/model.safetensors"))]
            )
            self.assertFalse(
                model_files.snapshot_path("org/model", "rev1", "model.safetensors").exists()
            )
            self.assertEqual(list((self.root / "third/hub").glob(".import-*")), [])
            # One file picked on its own is read as it is; a file of no model brings nothing.
            os.environ["HF_HOME"] = str(self.root / "fourth")
            single = self.root / "picked" / "model.safetensors"
            single.parent.mkdir()
            single.write_bytes(weights)
            alone = model_files.import_model_files(single, resources)
            self.assertEqual(alone["imported"], ["org/model/model.safetensors"])
            stray = self.root / "notes.txt"
            stray.write_text("not models", encoding="utf-8")
            nothing = model_files.import_model_files(stray, resources)
            self.assertEqual((nothing["imported"], nothing["present"]), ([], []))
            with self.assertRaises(BusinessError):
                model_files.import_model_files(self.root / "missing", resources)

    def test_importing_model_files_tells_a_base_from_other_models(self):
        from types import SimpleNamespace

        from irodori_tts.desktop import worker
        from irodori_tts.desktop.messages import BusinessError

        channel = SimpleNamespace(stopped=lambda: False, emit=lambda *args, **fields: None)
        payload = {"source": str(self.root / "picked"), "resource_root": str(self.root / "res")}
        with (
            patch.object(worker.base_models, "base_source", return_value=10),
            patch.object(
                worker.base_models, "import_base", return_value=SimpleNamespace(name="Mine")
            ) as imported,
        ):
            self.assertEqual(worker.import_models(payload, channel)["base"], "Mine")
        imported.assert_called_once()
        empty = {"imported": [], "present": [], "kept": [], "rejected": [], "complete": []}
        for rejected, key in (
            ([], "models.import_nothing_recognised"),
            ([("model.safetensors", "other")], "models.import_other_version"),
        ):
            with (
                patch.object(worker.base_models, "base_source", return_value=None),
                patch.object(
                    worker.model_files,
                    "import_model_files",
                    return_value={**empty, "rejected": rejected},
                ),
                patch.object(worker, "adopt_cached_resources"),
                self.assertRaises(BusinessError) as caught,
            ):
                worker.import_models(payload, channel)
            self.assertEqual(caught.exception.message.key, key)

    def test_model_files_import_reads_a_7z_in_one_pass(self):
        import hashlib

        from irodori_tts.desktop import model_files
        from irodori_tts.desktop.resources import ModelSpec

        program = model_files.seven_zip()
        if program is None:
            self.skipTest("7-Zip is not installed")
        weights, config, extra = b"w" * 300_000, b'{"a": 1}', b"not a model file"
        pins = {
            "org/model": {
                "revision": "rev1",
                "files": {
                    name: {"size": len(data), "sha256": hashlib.sha256(data).hexdigest()}
                    for name, data in (("model.safetensors", weights), ("sub/config.json", config))
                },
            }
        }
        source = self.root / "pack"
        (source / "sub").mkdir(parents=True)
        # "a-notes.txt" comes first in the archive and must be read past.
        (source / "a-notes.txt").write_bytes(extra)
        (source / "model.safetensors").write_bytes(weights)
        (source / "sub/config.json").write_bytes(config)
        archive = self.root / "models.7z"
        subprocess.run(
            [program, "a", "-t7z", "-ms=on", "-bso0", "-bsp0", str(archive), "*"],
            cwd=source,
            check=True,
        )
        spec = ModelSpec("org/model", "rev1", ("model.safetensors", "sub/config.json"), 300_008)
        item = model_files.Download("codec", "Codec", "required", "", (spec,))
        with (
            patch.object(model_files, "load_pins", return_value=pins),
            patch.object(model_files, "downloads", return_value=[item]),
            patch.dict(os.environ, {"HF_HOME": str(self.root / "hf")}),
        ):
            # The config is already in place; its bytes are skipped, the weights still land.
            present = model_files.snapshot_path("org/model", "rev1", "sub/config.json")
            present.parent.mkdir(parents=True)
            present.write_bytes(config)
            result = model_files.import_model_files(archive, self.root / "resources")
            self.assertEqual(result["imported"], ["org/model/model.safetensors"])
            self.assertEqual(len(result["present"]), 1)
            self.assertEqual(result["complete"], ["codec"])
            placed = model_files.snapshot_path("org/model", "rev1", "model.safetensors")
            self.assertEqual(placed.read_bytes(), weights)
            self.assertEqual(list((self.root / "hf/hub").glob(".import-*")), [])

    def test_model_files_import_reads_a_7z_split_into_volumes_from_any_part(self):
        import hashlib

        from irodori_tts.desktop import model_files
        from irodori_tts.desktop.resources import ModelSpec

        program = model_files.seven_zip()
        if program is None:
            self.skipTest("7-Zip is not installed")
        weights = bytes(range(256)) * 1200
        pins = {
            "org/model": {
                "revision": "rev1",
                "files": {
                    "model.safetensors": {
                        "size": len(weights),
                        "sha256": hashlib.sha256(weights).hexdigest(),
                    }
                },
            }
        }
        source = self.root / "pack"
        source.mkdir()
        (source / "model.safetensors").write_bytes(weights)
        parts = self.root / "parts"
        parts.mkdir()
        subprocess.run(
            [program, "a", "-t7z", "-mx=0", "-v100k", "-bso0", "-bsp0", str(parts / "m.7z"), "*"],
            cwd=source,
            check=True,
        )
        volumes = sorted(path.name for path in parts.iterdir())
        self.assertEqual(volumes[:3], ["m.7z.001", "m.7z.002", "m.7z.003"])
        spec = ModelSpec("org/model", "rev1", ("model.safetensors",), len(weights))
        item = model_files.Download("codec", "Codec", "required", "", (spec,))
        with (
            patch.object(model_files, "load_pins", return_value=pins),
            patch.object(model_files, "downloads", return_value=[item]),
            patch.dict(os.environ, {"HF_HOME": str(self.root / "hf")}),
        ):
            # A later part stands for the whole archive, read from its first part.
            result = model_files.import_model_files(parts / "m.7z.002", self.root / "resources")
            self.assertEqual(result["imported"], ["org/model/model.safetensors"])
            placed = model_files.snapshot_path("org/model", "rev1", "model.safetensors")
            self.assertEqual(placed.read_bytes(), weights)
        (parts / "m.7z.001").unlink()
        with self.assertRaises(BusinessError):
            model_files.import_model_files(parts / "m.7z.002", self.root / "resources")

    def test_model_packs_carry_base_models_checked_against_their_own_record(self):
        import zipfile

        from irodori_tts.desktop import model_files
        from irodori_tts.desktop.base_models import (
            InstalledBase,
            load_registry,
            save_base,
        )
        from tests.test_base_models import write_checkpoint, write_tokenizer

        hub = self.root / "hf"
        snapshot = hub / "hub/models--Aratako--Irodori-TTS-v5-Small/snapshots/c1"
        write_checkpoint(snapshot / "model.safetensors", SMALL_ARCHITECTURE)
        write_tokenizer(snapshot / "tokenizer")
        quantized = hub / "hub/models--Aratako--Irodori-TTS-v5-Small-Quantized/snapshots/q1"
        write_checkpoint(quantized / "int8-weight-only/model.safetensors", SMALL_ARCHITECTURE)
        write_tokenizer(quantized / "tokenizer")
        mine = self.root / "resources/bases/imported-aaaaaaaaaaaa"
        write_checkpoint(mine / "model.safetensors", SMALL_ARCHITECTURE, salt=1.0)
        write_tokenizer(mine / "tokenizer", with_json=False)
        resources, other = self.root / "resources", self.root / "other-resources"
        with (
            patch.object(model_files, "pinned_models", return_value=[]),
            patch.dict(os.environ, {"HF_HOME": str(hub)}),
        ):
            save_base(
                resources,
                InstalledBase(
                    "v5-small",
                    "Irodori-TTS v5 Small",
                    "catalog",
                    "Aratako/Irodori-TTS-v5-Small",
                    "c1",
                    snapshot / "model.safetensors",
                    dict(SMALL_ARCHITECTURE),
                    {"low_vram": quantized / "int8-weight-only/model.safetensors"},
                ),
            )
            save_base(
                resources,
                InstalledBase(
                    "imported-aaaaaaaaaaaa",
                    "Mine",
                    "imported",
                    None,
                    None,
                    mine / "model.safetensors",
                    dict(SMALL_ARCHITECTURE),
                ),
            )
            package = self.root / "models.zip"
            keys = [
                model_files.SPEECH,
                model_files.variant_key("v5-small", "low_vram"),
                "imported:imported-aaaaaaaaaaaa",
            ]
            model_files.export_model_files(keys, package, resources)
            with zipfile.ZipFile(package) as archive:
                manifest = json.loads(archive.read(model_files.MANIFEST))
                names = archive.namelist()
            record = manifest["bases"]["v5-small"]
            self.assertEqual(record["revision"], "c1")
            self.assertIn("int8-weight-only/model.safetensors", record["variants"]["low_vram"])
            self.assertIn("bases/imported-aaaaaaaaaaaa/tokenizer/tokenizer_config.json", names)
            for info in record["files"].values():
                self.assertRegex(info["sha256"], r"^[0-9a-f]{64}$")

            # Another computer: an empty cache and no bases.
            os.environ["HF_HOME"] = str(self.root / "hf2")
            result = model_files.import_model_files(package, other)
            self.assertEqual(result["rejected"], [])
            bases = {base.id: base for base in load_registry(other)}
            self.assertEqual(set(bases), {"v5-small", "imported-aaaaaaaaaaaa"})
            self.assertEqual(bases["v5-small"].revision, "c1")
            self.assertEqual(set(bases["v5-small"].variants), {"low_vram"})
            self.assertEqual(bases["imported-aaaaaaaaaaaa"].source, "imported")
            self.assertTrue(
                (other / "bases/imported-aaaaaaaaaaaa/tokenizer/tokenizer_config.json").is_file()
            )
            self.assertIn(model_files.SPEECH, result["complete"])

            # A pack whose file differs from its own record is refused for that file.
            damaged = self.root / "damaged.zip"
            with zipfile.ZipFile(package) as source, zipfile.ZipFile(damaged, "w") as out:
                for info in source.infolist():
                    data = source.read(info)
                    if info.filename.endswith("imported-aaaaaaaaaaaa/model.safetensors"):
                        data = bytes(len(data))
                    out.writestr(info, data)
            third = self.root / "third-resources"
            os.environ["HF_HOME"] = str(self.root / "hf3")
            refused = model_files.import_model_files(damaged, third)
            self.assertEqual(len(refused["rejected"]), 1)
            self.assertNotIn("imported-aaaaaaaaaaaa", {b.id for b in load_registry(third)})

    def test_a_variant_travels_without_its_standard_model_and_joins_an_installed_base(self):
        import zipfile

        from irodori_tts.desktop import model_files
        from irodori_tts.desktop.base_models import (
            InstalledBase,
            installed_base,
            save_base,
        )
        from tests.test_base_models import write_checkpoint, write_tokenizer

        hub = self.root / "hf"
        snapshot = hub / "hub/models--Aratako--Irodori-TTS-v5-Small/snapshots/c1"
        write_checkpoint(snapshot / "model.safetensors", SMALL_ARCHITECTURE)
        write_tokenizer(snapshot / "tokenizer")
        quantized = hub / "hub/models--Aratako--Irodori-TTS-v5-Small-Quantized/snapshots/q1"
        write_checkpoint(quantized / "int8-weight-only/model.safetensors", SMALL_ARCHITECTURE)
        write_tokenizer(quantized / "tokenizer")
        resources = self.root / "resources"
        low_vram = model_files.variant_key("v5-small", "low_vram")
        with (
            patch.object(model_files, "pinned_models", return_value=[]),
            patch.dict(os.environ, {"HF_HOME": str(hub)}),
        ):
            save_base(
                resources,
                InstalledBase(
                    "v5-small",
                    "Irodori-TTS v5 Small",
                    "catalog",
                    "Aratako/Irodori-TTS-v5-Small",
                    "c1",
                    snapshot / "model.safetensors",
                    dict(SMALL_ARCHITECTURE),
                    {"low_vram": quantized / "int8-weight-only/model.safetensors"},
                ),
            )
            variant_only, standard_only = self.root / "variant.zip", self.root / "standard.zip"
            model_files.export_model_files([low_vram], variant_only, resources)
            model_files.export_model_files([model_files.SPEECH], standard_only, resources)
            with zipfile.ZipFile(variant_only) as archive:
                manifest = json.loads(archive.read(model_files.MANIFEST))
                names = archive.namelist()
            record = manifest["bases"]["v5-small"]
            self.assertIsNone(record["checkpoint"])
            self.assertIsNone(record["revision"])
            self.assertFalse(any("Irodori-TTS-v5-Small/" in name for name in names))

            # Another computer installs the variant alone: it generates but cannot train.
            other = self.root / "other-resources"
            os.environ["HF_HOME"] = str(self.root / "hf2")
            result = model_files.import_model_files(variant_only, other)
            self.assertEqual(result["rejected"], [])
            base = installed_base(other, "v5-small")
            self.assertFalse(base.has_standard)
            self.assertEqual(set(base.variants), {"low_vram"})
            self.assertIn(low_vram, result["complete"])
            self.assertNotIn(model_files.SPEECH, result["complete"])

            # The standard model arriving later joins the same base and keeps the variant.
            result = model_files.import_model_files(standard_only, other)
            self.assertEqual(result["kept"], [])
            base = installed_base(other, "v5-small")
            self.assertTrue(base.has_standard)
            self.assertEqual(base.revision, "c1")
            self.assertEqual(set(base.variants), {"low_vram"})

            # Importing what is already there changes nothing.
            result = model_files.import_model_files(variant_only, other)
            self.assertEqual(result["kept"], ["v5-small"])

    def fake_hub_base(self, hub, repo, revision, architecture, files=("tokenizer",)):
        """A catalog base's snapshot in the download cache: header-only model and tokenizer."""
        from tests.test_base_models import write_checkpoint, write_tokenizer

        snapshot = hub / "hub" / ("models--" + repo.replace("/", "--")) / "snapshots" / revision
        write_checkpoint(snapshot / "model.safetensors", architecture)
        write_tokenizer(snapshot / "tokenizer")
        (snapshot / "NOTICE").write_text("notice", encoding="utf-8")
        return snapshot

    def test_a_pack_with_only_another_base_carries_the_shared_files(self):
        import zipfile

        from irodori_tts.desktop import model_files
        from irodori_tts.desktop.base_models import InstalledBase, save_base
        from irodori_tts.desktop.resources import ModelSpec

        hub, resources = self.root / "hf", self.root / "resources"
        codec = hub / "hub/models--org--codec/snapshots/r1/weights.pth"
        codec.parent.mkdir(parents=True)
        codec.write_bytes(b"codec")
        shared = ModelSpec("org/codec", "r1", ("weights.pth",), 5)
        with (
            patch.object(model_files, "pinned_models", return_value=[shared]),
            patch.object(model_files, "load_pins", return_value={}),
            patch.dict(os.environ, {"HF_HOME": str(hub)}),
            second_catalog(),
        ):
            snapshot = self.fake_hub_base(hub, "Aratako/Other-base", "l1", LARGE_ARCHITECTURE)
            save_base(
                resources,
                InstalledBase(
                    "other-base",
                    "Other base",
                    "catalog",
                    "Aratako/Other-base",
                    "l1",
                    snapshot / "model.safetensors",
                    dict(LARGE_ARCHITECTURE),
                ),
            )
            package = self.root / "large.zip"
            model_files.export_model_files([model_files.base_key("other-base")], package, resources)
            with zipfile.ZipFile(package) as archive:
                names = archive.namelist()
                manifest = json.loads(archive.read(model_files.MANIFEST))
            self.assertIn("models--org--codec/snapshots/r1/weights.pth", names)
            self.assertIn("org/codec", manifest["models"])
            self.assertIn("other-base", manifest["bases"])

    def test_a_pack_leaves_an_installed_base_as_it_is(self):
        import zipfile

        from irodori_tts.desktop import model_files
        from irodori_tts.desktop.base_models import (
            InstalledBase,
            load_registry,
            save_base,
        )

        hub, source, target = self.root / "hf", self.root / "source-res", self.root / "target-res"
        with (
            patch.object(model_files, "pinned_models", return_value=[]),
            patch.dict(os.environ, {"HF_HOME": str(hub)}),
        ):
            old = self.fake_hub_base(hub, "Aratako/Irodori-TTS-v5-Small", "old", SMALL_ARCHITECTURE)
            new = self.fake_hub_base(hub, "Aratako/Irodori-TTS-v5-Small", "new", SMALL_ARCHITECTURE)
            for root, revision, folder in ((source, "old", old), (target, "new", new)):
                save_base(
                    root,
                    InstalledBase(
                        "v5-small",
                        "Irodori-TTS v5 Small",
                        "catalog",
                        "Aratako/Irodori-TTS-v5-Small",
                        revision,
                        folder / "model.safetensors",
                        dict(SMALL_ARCHITECTURE),
                    ),
                )
            package = self.root / "old.zip"
            model_files.export_model_files([model_files.SPEECH], package, source)
            shutil.rmtree(old)
            result = model_files.import_model_files(package, target)
            (base,) = load_registry(target)
            self.assertEqual(base.revision, "new")
            self.assertEqual(result["kept"], ["v5-small"])
            self.assertEqual(result["imported"], [])
            self.assertFalse(old.exists())
            with zipfile.ZipFile(package) as archive:
                self.assertIn("v5-small", json.loads(archive.read(model_files.MANIFEST))["bases"])

    def test_import_takes_the_base_of_a_download_cache_as_the_catalog_one(self):
        import hashlib

        from irodori_tts.desktop import model_files
        from irodori_tts.desktop.base_models import load_registry
        from irodori_tts.desktop.resources import ModelSpec

        repo, codec = "Aratako/Irodori-TTS-v5-Small", b"codec weights"
        pins = {
            "org/codec": {
                "revision": "r1",
                "files": {
                    "weights.pth": {
                        "size": len(codec),
                        "sha256": hashlib.sha256(codec).hexdigest(),
                    }
                },
            }
        }
        spec = ModelSpec("org/codec", "r1", ("weights.pth",), len(codec))
        source = self.root / "models"
        self.fake_hub_base(source, repo, "c1", SMALL_ARCHITECTURE)
        weights = source / "hub/models--org--codec/snapshots/r1/weights.pth"
        weights.parent.mkdir(parents=True)
        weights.write_bytes(codec)
        for index, chosen in enumerate((source, source / "hub")):
            target = self.root / f"hf-{index}"
            resources = self.root / f"resources-{index}"
            progress = []
            with (
                self.subTest(chosen=chosen.name),
                patch.object(model_files, "load_pins", return_value=pins),
                patch.object(model_files, "pinned_models", return_value=[spec]),
                patch.dict(os.environ, {"HF_HOME": str(target)}),
            ):
                result = model_files.import_model_files(
                    chosen, resources, progress=lambda *value, seen=progress: seen.append(value)
                )
                self.assertIn(f"{repo}/model.safetensors", result["imported"])
                self.assertIn("org/codec/weights.pth", result["imported"])
                self.assertIn(model_files.SPEECH, result["complete"])
                self.assertEqual(progress[-1][0], progress[-1][1])
                (base,) = load_registry(resources)
                self.assertEqual(
                    (base.id, base.source, base.revision), ("v5-small", "catalog", "c1")
                )
                self.assertTrue(Path(base.checkpoint).is_relative_to(target))
                self.assertTrue(model_files.speech_ready(resources))

                # An installed base stays as it is, whatever commit the folder holds.
                again = model_files.import_model_files(chosen, resources)
                self.assertEqual((again["imported"], again["kept"]), ([], ["v5-small"]))
                self.assertEqual(load_registry(resources), [base])

    def test_imported_bases_survive_a_moved_data_folder(self):
        from irodori_tts.desktop.base_models import import_base, load_registry
        from tests.test_base_models import SMALL, write_checkpoint, write_tokenizer

        source = self.root / "mine"
        write_checkpoint(source / "model.safetensors", SMALL)
        write_tokenizer(source / "tokenizer")
        before = self.root / "data/resources"
        base = import_base(source, before)
        registry = json.loads((before / "base-models.json").read_text(encoding="utf-8"))
        self.assertFalse(Path(registry["bases"][base.id]["checkpoint"]).is_absolute())
        moved = self.root / "elsewhere/data"
        moved.parent.mkdir()
        shutil.move(str(self.root / "data"), str(moved))
        (found,) = load_registry(moved / "resources")
        self.assertEqual(found.id, base.id)
        self.assertEqual(
            found.checkpoint, moved / "resources/bases" / base.id / "model.safetensors"
        )
        self.assertTrue(found.checkpoint.is_file())

    def test_a_task_checks_only_its_own_base_and_hashes_nothing(self):
        from irodori_tts.desktop import resources
        from irodori_tts.desktop.base_models import (
            InstalledBase,
            save_base,
        )

        hub, root = self.root / "hf", self.root / "resources"
        small_rev, large_rev = "a" * 40, "b" * 40
        with (
            patch.dict(os.environ, {"HF_HOME": str(hub)}),
            patch.object(resources, "RESOURCE_SPEC", {}),
            patch.object(resources, "pin_watermark_revision"),
            patch.object(resources, "digest", side_effect=AssertionError("hashed")),
            second_catalog(),
        ):
            for base_id, repo, revision, shape in (
                ("v5-small", "Aratako/Irodori-TTS-v5-Small", small_rev, SMALL_ARCHITECTURE),
                ("other-base", "Aratako/Other-base", large_rev, LARGE_ARCHITECTURE),
            ):
                snapshot = self.fake_hub_base(hub, repo, revision, shape)
                save_base(
                    root,
                    InstalledBase(
                        base_id,
                        base_id,
                        "catalog",
                        repo,
                        revision,
                        snapshot / "model.safetensors",
                        dict(shape),
                    ),
                )
            # Large is damaged: a file of its commit is gone.
            large = hub / "hub/models--Aratako--Other-base/snapshots" / large_rev
            (large / "tokenizer/tokenizer.json").unlink()
            result = resources.resolve_resources(root, bases=["v5-small"])
            self.assertEqual(set(result["bases"]), {"v5-small"})
            manifest = read_json(root / "resource-manifest.json")
            self.assertIsNone(manifest["files"]["base/v5-small/model.safetensors"]["sha256"])
            # Checking everything (the resources task) does find the damage.
            with self.assertRaises(BusinessError):
                resources.resolve_resources(root)

    def test_package_data_lives_beside_the_launcher(self):
        from irodori_tts.desktop import paths

        package = self.root / "package"
        (package / "backend").mkdir(parents=True)
        with patch.object(paths, "REPO", package / "backend"):
            self.assertIsNone(paths.package_root())
            self.assertEqual(paths.default_data_root(), package / "backend/data")
            (package / paths.LAUNCHER).write_bytes(b"")
            self.assertEqual(paths.package_root(), package)
            self.assertEqual(paths.default_data_root(), package / "data")

    def test_downloads_live_in_the_resources_of_an_installed_copy(self):
        from irodori_tts.desktop import paths
        from irodori_tts.desktop.resources import cache_root

        package = self.root / "package"
        (package / "backend").mkdir(parents=True)
        with (
            patch.object(paths, "REPO", package / "backend"),
            patch.dict(os.environ, {"IRODORI_CACHE": ""}),
        ):
            self.assertEqual(cache_root(package / "backend"), package / "backend/.cache")
            (package / paths.LAUNCHER).write_bytes(b"")
            self.assertEqual(cache_root(package / "backend"), package / "resources")
            os.environ["IRODORI_CACHE"] = str(self.root / "elsewhere")
            self.assertEqual(cache_root(package / "backend"), self.root / "elsewhere")

    def test_importing_the_package_does_not_load_torch(self):
        code = "import sys, irodori_tts; print('torch' in sys.modules)"
        result = subprocess.run(
            [sys.executable, "-c", code], capture_output=True, text=True, check=True
        )
        self.assertEqual(result.stdout.strip(), "False")

    def test_model_files_import_fills_every_model_sharing_a_file(self):
        import hashlib

        from irodori_tts.desktop import model_files
        from irodori_tts.desktop.resources import ModelSpec

        shared, own = b'{"vocab": 1}', b"w" * 3000
        entry = {"size": len(shared), "sha256": hashlib.sha256(shared).hexdigest()}
        pins = {
            "org/a": {"revision": "ra", "files": {"vocab.json": entry}},
            "org/b": {
                "revision": "rb",
                "files": {
                    "vocab.json": entry,
                    "model.bin": {"size": len(own), "sha256": hashlib.sha256(own).hexdigest()},
                },
            },
        }
        source = self.root / "b-only"
        source.mkdir()
        (source / "vocab.json").write_bytes(shared)
        (source / "model.bin").write_bytes(own)
        items = [
            model_files.Download(
                "a", "A", "optional", "", (ModelSpec("org/a", "ra", ("vocab.json",), 12),)
            ),
            model_files.Download(
                "b",
                "B",
                "optional",
                "",
                (ModelSpec("org/b", "rb", ("vocab.json", "model.bin"), 3012),),
            ),
        ]
        with (
            patch.object(model_files, "load_pins", return_value=pins),
            patch.object(model_files, "downloads", return_value=items),
            patch.dict(os.environ, {"HF_HOME": str(self.root / "hf")}),
        ):
            result = model_files.import_model_files(source, self.root / "resources")
            self.assertEqual(result["complete"], ["a", "b"])
            for repo, revision in (("org/a", "ra"), ("org/b", "rb")):
                placed = model_files.snapshot_path(repo, revision, "vocab.json")
                self.assertEqual(placed.read_bytes(), shared)
            self.assertEqual(list((self.root / "hf/hub").glob(".import-*")), [])

    def test_compute_processes_skip_cudnn_attention_unless_overridden(self):
        from irodori_tts.desktop.resources import configure_environment

        with patch.dict(os.environ, {}, clear=False):
            os.environ.pop("IRODORI_SDPA_CUDNN", None)
            configure_environment(self.root)
            self.assertEqual(os.environ["IRODORI_SDPA_CUDNN"], "0")
            os.environ["IRODORI_SDPA_CUDNN"] = "1"
            configure_environment(self.root)
            self.assertEqual(os.environ["IRODORI_SDPA_CUDNN"], "1")

    def test_old_settings_gain_defaults_and_corrupt_settings_are_kept_aside(self):
        from irodori_tts.desktop.storage import AppStore

        self.data.mkdir()
        (self.data / "settings.json").write_text(
            json.dumps({"theme": "neon", "ui": {"page": 2}, "projects": "bad"}), "utf-8"
        )
        store = AppStore(self.data)
        self.assertIsNone(store.notice)
        self.assertEqual(store.settings["theme"], "system")
        self.assertEqual(store.settings["projects"], [])
        self.assertEqual(store.settings["ui"], {"page": 2})
        self.assertEqual(store.project_root(), self.data / "projects")
        (self.data / "settings.json").write_text('{"projects": [', "utf-8")
        recovered = AppStore(self.data)
        self.assertIsNotNone(recovered.notice)
        self.assertEqual(recovered.settings["projects"], [])
        self.assertEqual(len(list(self.data.glob("settings.json.corrupt-*"))), 1)
        self.assertFalse((self.data / "settings.json").exists())
        recovered.save()
        written = (self.data / "settings.json").stat().st_mtime_ns
        recovered.save()
        self.assertEqual((self.data / "settings.json").stat().st_mtime_ns, written)

    def test_missing_message_key_renders_without_raising(self):
        from irodori_tts.desktop.messages import persist, restore, t

        record = persist({"message": t("tasks.stopped")})
        record["_i18n"]["fields"]["message"]["$message"] = "removed.in_a_later_version"
        text = record["message"]
        self.assertEqual(restore(record)["message"], text)
        self.assertEqual(str(t("removed.in_a_later_version")), "removed.in_a_later_version")
        # Also when only a part of the message is gone.
        nested = persist({"error": t("tasks.follow_up_did_not_start", reason=t("tasks.stopped"))})
        fields = nested["_i18n"]["fields"]["error"]["params"]
        fields["reason"]["$message"] = "removed.in_a_later_version"
        self.assertEqual(restore(nested)["error"], nested["error"])

    def test_a_renamed_message_key_in_an_old_record_is_still_translated(self):
        from irodori_tts.desktop.messages import persist, render, restore, t
        from irodori_tts.desktop.moved_messages import MOVED

        for old, new in MOVED.items():
            record = persist({"message": t("tasks.stopped")})
            record["_i18n"]["fields"]["message"]["$message"] = old
            message = restore(record)["message"]
            self.assertEqual(message.key, new)
            self.assertNotEqual(render(message, "en"), new)

    def test_moved_data_folder_finds_projects_history_and_references(self):
        from irodori_tts.desktop.storage import AppStore

        store = AppStore(self.data)
        project = create_project(store.project_root(), "portable")
        store.register(project)
        self.assertEqual(store.settings["projects"], [f"projects/{project.name}"])
        record = self.data / "generations" / "g1"
        record.mkdir(parents=True)
        (record / "audio.wav").write_bytes(b"x")
        old_root = self.root / "old-location" / "data"
        write_json(
            record / "generation.json",
            {
                "id": "other",
                "created": "2026-10-27T10:00:00+00:00",
                "audio": str(old_root / "generations/g1/audio.wav"),
                "request": {"text": "a"},
            },
        )
        store.save()
        moved = self.root / "moved" / "data"
        moved.parent.mkdir()
        os.replace(self.data, moved)
        reopened = AppStore(moved)
        self.assertEqual(
            [root for root, _ in reopened.projects()], [moved / "projects" / project.name]
        )
        entry = reopened.history()[0]
        self.assertEqual(entry["id"], "g1")
        self.assertEqual(Path(entry["audio"]), moved / "generations/g1/audio.wav")
        # An absolute entry written before relative storage is re-based onto the new root.
        reopened.settings["projects"] = [str(old_root / "projects" / project.name)]
        self.assertEqual(
            [root for root, _ in reopened.projects()], [moved / "projects" / project.name]
        )
        self.assertEqual(reopened.settings["projects"], [f"projects/{project.name}"])

    def test_deletes_refuse_the_root_itself(self):
        from irodori_tts.desktop.storage import AppStore, removable

        store = AppStore(self.data)
        (self.data / "generations" / "keep").mkdir(parents=True)
        for value in ("", "."):
            with self.assertRaises(ValueError):
                store.delete_history(value)
            with self.assertRaises(ValueError):
                removable(self.data / "generations", value)
        self.assertTrue((self.data / "generations" / "keep").is_dir())

    def test_reimported_project_package_gets_new_ids_and_keeps_the_original(self):
        from irodori_tts.desktop.storage import AppStore

        store = AppStore(self.data)
        original = create_project(store.project_root(), "original")
        run_root = original / "runs" / "run1"
        run_root.mkdir(parents=True)
        write_json(
            run_root / "run.json",
            {
                "id": "run1",
                "name": "run1",
                "created": "2026-01-01T00:00:00+00:00",
                "status": "completed",
                "step": 10,
                "config": {"train": {"max_steps": 10}},
                "checkpoint": "runs/run1/checkpoints/a",
            },
        )
        store.register(original)
        archive = self.root / "backup.iroproject"
        export_project(original, archive)
        copy = import_project(
            archive,
            store.project_root(),
            taken_projects=store.project_ids(),
            taken_runs={run["id"] for *_rest, run in store.runs()},
        )
        store.register(copy)
        roots = [root for root, _ in store.projects()]
        self.assertEqual(set(roots), {original.resolve(), copy.resolve()})
        self.assertNotEqual(load_project(copy)["id"], load_project(original)["id"])
        (copied_run,) = list((copy / "runs").glob("*/run.json"))
        run = json.loads(copied_run.read_text("utf-8"))
        self.assertNotEqual(run["id"], "run1")
        # A new ID; the folder keeps its name, and the checkpoint its path.
        self.assertEqual(copied_run.parent.name, "run1")
        self.assertEqual(run["checkpoint"], "runs/run1/checkpoints/a")

    def test_unchanged_recordings_are_not_hashed_again(self):
        project = create_project(self.root / "projects", "hash")
        fixture = Path(__file__).resolve().parent / "fixtures"
        import_materials(project, fixture, fixture / "transcripts.csv")
        self.assertFalse(reconcile_sources(project, load_project(project)))
        with patch("irodori_tts.desktop.storage.digest", side_effect=AssertionError("hashed")):
            self.assertFalse(reconcile_sources(project, load_project(project)))


def tone(seconds, rate=16000, level=0.3):
    t = np.arange(round(seconds * rate)) / rate
    return (level * np.sin(2 * np.pi * 220 * t) * (0.6 + 0.4 * np.sin(2 * np.pi * 3 * t))).astype(
        np.float32
    )


def silence(seconds, rate=16000):
    return np.full(round(seconds * rate), 1e-4, dtype=np.float32)


class RecordingChannel:
    """Stands in for the worker's TaskChannel."""

    task_id = "asr-test"

    def __init__(self):
        self.events = []
        self.cancel = False

    def emit(self, kind, **values):
        self.events.append((kind, values))

    def stopped(self):
        return self.cancel


class AutomaticTranscriptionTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.base = Path(self.temp.name)
        self.folder = self.base / "lora_models"
        (self.folder / "sub").mkdir(parents=True)
        # 25 s with pauses of 0.3 / 0.4 / 0.8 s, a 3 s clip, and one in a subfolder.
        self.long = np.concatenate(
            [tone(5), silence(0.3), tone(5.5), silence(0.4), tone(7), silence(0.8), tone(6)]
        )
        sf.write(self.folder / "long.wav", self.long, 16000)
        sf.write(self.folder / "short.wav", tone(3), 16000)
        sf.write(self.folder / "sub" / "clip.wav", tone(2), 16000)
        self.root = create_project(self.base / "projects", "asr")

    # ----- splitting -----

    def test_clips_end_at_pauses_and_leave_the_long_pause_out(self):
        segments = split_points(self.long, 16000)
        self.assertEqual(len(segments), 3)
        self.assertEqual(segments[0][0], 0.0)
        self.assertAlmostEqual(segments[-1][1], len(self.long) / 16000)
        for start, end in segments:
            self.assertLessEqual(end - start, 12.0)
            self.assertGreaterEqual(end - start, 1.0)
        # The first phrase (0-18.2 s, short pauses only) is cut in its last pause inside 12 s,
        # 10.8-11.2 s, and runs on to the 0.8 s pause without a gap.
        self.assertTrue(10.8 <= segments[0][1] <= 11.2, segments)
        self.assertEqual(segments[0][1], segments[1][0])
        # The 0.8 s pause at 18.2-19 s ends a phrase: a little silence stays on each side and
        # the middle is left out.
        self.assertAlmostEqual(segments[1][1], 18.2 + 0.15, places=2)
        self.assertAlmostEqual(segments[2][0], 19.0 - 0.15, places=2)
        for _, cut in segments[:1]:
            window = self.long[round((cut - 0.05) * 16000) : round((cut + 0.05) * 16000)]
            self.assertLess(float(np.abs(window).max()), 0.01)

    def test_silence_at_the_ends_and_noise_between_lines_are_left_out(self):
        audio = np.concatenate(
            [
                silence(3),
                tone(4),
                silence(2),
                # A breath far below the speech level, and a click.
                tone(1.5, level=0.01),
                silence(2),
                tone(0.03),
                silence(2),
                tone(5),
                silence(4),
            ]
        )
        segments = split_points(audio, 16000)
        self.assertEqual(len(segments), 2, segments)
        self.assertAlmostEqual(segments[0][0], 3 - 0.15, places=2)
        self.assertAlmostEqual(segments[0][1], 7 + 0.15, places=2)
        self.assertAlmostEqual(segments[1][0], 14.53 - 0.15, places=2)
        self.assertAlmostEqual(segments[1][1], 19.53 + 0.15, places=2)
        # A long recording with no speech in it leaves nothing.
        self.assertEqual(split_points(silence(20), 16000), [])

    def test_a_short_line_joins_its_neighbour_and_a_lone_fragment_is_left_out(self):
        audio = np.concatenate(
            [
                tone(5),
                silence(0.7),
                # A short reply right after a line stays with it.
                tone(0.6),
                silence(3),
                # A fragment with long pauses on both sides is too short to keep.
                tone(0.5),
                silence(3),
                tone(6),
            ]
        )
        segments = split_points(audio, 16000)
        self.assertEqual(len(segments), 2, segments)
        self.assertEqual(segments[0][0], 0.0)
        self.assertAlmostEqual(segments[0][1], 6.3 + 0.15, places=2)
        self.assertAlmostEqual(segments[1][0], 12.8 - 0.15, places=2)

    def test_whisper_decodes_greedily_and_writes_no_more_tokens_than_its_clips_need(self):
        self.assertEqual(recognition.WHISPER_LARGE_V3_SETTINGS["num_beams"], 1)
        generated, chunked = [], []

        class Features:
            def __init__(self, count):
                self.count = count

            def to(self, *_args):
                return self

        class Model:
            def to(self, _device):
                return self

            def eval(self):
                return self

            def get_encoder(self):
                return lambda features: features

            def detect_language(self, encoder_outputs):
                return SimpleNamespace(
                    view=lambda _shape: SimpleNamespace(tolist=lambda: [7] * encoder_outputs.count)
                )

            def generate(self, encoder_outputs, **kwargs):
                generated.append((encoder_outputs.count, kwargs))
                return [[0]] * encoder_outputs.count

        processor = SimpleNamespace(
            feature_extractor=lambda clips, **_: SimpleNamespace(
                input_features=Features(len(clips))
            ),
            batch_decode=lambda tokens, **_: [" short "] * len(tokens),
            tokenizer=SimpleNamespace(convert_ids_to_tokens=lambda ids: ["<|ja|>"] * len(ids)),
        )

        def pipeline(*_args, **_kwargs):
            def run(clips, batch_size, generate_kwargs):
                chunked.append((len(clips), generate_kwargs))
                return [{"text": " long"} for _ in clips]

            return run

        fake = types.ModuleType("transformers")
        fake.pipeline = pipeline
        fake.WhisperForConditionalGeneration = SimpleNamespace(
            from_pretrained=lambda *_args, **_kwargs: Model()
        )
        fake.WhisperProcessor = SimpleNamespace(from_pretrained=lambda *_args: processor)
        with (
            patch.dict(sys.modules, {"transformers": fake}),
            patch.object(recognition, "_half", return_value=None),
            patch.object(recognition, "_device", return_value="cpu"),
        ):
            recognizer = recognition.load_whisper({"m": Path("m")}, 4, {"num_beams": 1})
            texts = recognizer.transcribe([tone(2), tone(90), tone(7)])
        # Clips that fit Whisper's 30 s window are decoded together; a longer one is cut into
        # windows by the pipeline. The order of the texts is the order of the clips.
        self.assertEqual(texts, ["short", "long", "short"])
        # A clip decoded in a window carries the language whisper detected in it.
        self.assertEqual([getattr(text, "language", None) for text in texts], ["ja", None, "ja"])
        # 7 s at 20 tokens a second and a margin; a long recording is capped by the model.
        self.assertEqual(generated, [(2, {"num_beams": 1, "max_new_tokens": 156})])
        self.assertEqual(chunked, [(1, {"num_beams": 1, "max_new_tokens": 440})])

    def test_short_recording_is_not_cut_and_no_silence_cuts_at_the_quietest_point(self):
        self.assertEqual(split_points(tone(11.9), 16000), [(0.0, 11.9 - 0.0)])
        audio = tone(30)
        for dip in (9.0, 20.0):
            audio[round(dip * 16000) : round((dip + 0.1) * 16000)] *= 0.15
        segments = split_points(audio, 16000)
        self.assertEqual(len(segments), 3)
        self.assertTrue(8.95 <= segments[0][1] <= 9.15, segments)
        self.assertTrue(19.95 <= segments[1][1] <= 20.15, segments)
        self.assertTrue(all(end - start <= 12.0 for start, end in segments))

    def test_a_transcript_csv_may_call_its_caption_column_caption(self):
        transcript = self.folder / "transcripts.csv"
        transcript.write_text(
            "file_name,text,caption\nshort.wav,短い。,明るく\nlong.wav,長い。,\n",
            encoding="utf-8",
        )
        imported = import_materials(self.root, self.folder, transcript)
        captions = {item["file_name"]: item["style_captions"] for item in imported}
        self.assertEqual((captions["short.wav"], captions["long.wav"]), (["明るく"], []))

    def test_a_transcript_given_with_a_long_recording_is_divided_among_its_clips(self):
        transcript = self.folder / "transcripts.csv"
        transcript.write_text(
            "file_name,text,caption\n"
            "long.wav,一つ目です。二つ目です！ 三つ目です。,落ち着いて\n"
            "short.wav,短い。,明るく\n",
            encoding="utf-8",
        )
        import_materials(self.root, self.folder, transcript)
        source = str((self.folder / "long.wav").resolve())
        given = {
            source: {
                "text": "一つ目です。二つ目です！ 三つ目です。",
                "style_captions": ["落ち着いて"],
            }
        }
        # The whole recording's text moves on to its clips.
        replaceable = {
            item["id"]: transcript_state(item) for item in load_project(self.root)["materials"]
        }
        heard = [["ひとつめです", "二つ目です", "三つめです"]]
        with patch.object(importing, "transcribe_units", return_value=heard):
            result, _channel = self.run_import(
                check=None, only=[source], given=given, replaceable=replaceable
            )
        self.assertEqual((result["imported"], result["needs_review"]), (3, 0))
        items = load_project(self.root)["materials"]
        clips = sorted((i for i in items if i.get("segment")), key=lambda i: i["segment"]["start"])
        self.assertEqual(
            [i["text"] for i in clips], ["一つ目です。", "二つ目です！", "三つ目です。"]
        )
        self.assertTrue(all(i["style_captions"] == ["落ち着いて"] for i in clips))
        self.assertTrue(all(i["included"] for i in clips))
        # The whole recording gives way to its clips; the short one is left as imported.
        names = sorted(i["file_name"] for i in items if not i.get("segment"))
        self.assertEqual(names, ["short.wav", "sub/clip.wav"])

    def test_a_division_the_recognizer_does_not_support_is_marked_for_review(self):
        text = "聖杯？ 大釜じゃねえの、ダグザの。へえ、そっか。"
        pieces, trusted = importing.divide_text(text, ["聖杯大釜じゃねえの", "ダグザのへえそっか"])
        self.assertEqual(pieces, ["聖杯？ 大釜じゃねえの、", "ダグザの。へえ、そっか。"])
        self.assertTrue(trusted)
        pieces, trusted = importing.divide_text(text, ["全然", "ちがう", "ことば"])
        self.assertEqual(len(pieces), 3)
        self.assertFalse(trusted)
        self.assertEqual(importing.divide_text(" 一つ。 ", ["x"]), (["一つ。"], True))

    def test_segments_keep_their_source_and_time_range(self):
        staging = self.root / "temp" / "asr-test"
        # A file that cannot be read is left out and named, not the end of the import.
        (self.folder / "broken.wav").write_bytes(b"not audio")
        units, stats = importing.prepare_units(self.root, self.folder, staging, split=True)
        self.assertEqual(
            stats,
            {
                "files": 4,
                "split_files": 1,
                "segments": 3,
                "skipped": 0,
                "kept": 0,
                "unreadable": ["broken.wav"],
                "present": [],
                "replaced": [],
            },
        )
        expected = split_points(self.long, 16000)
        pieces = [u for u in units if u["segment"]]
        self.assertEqual(len(pieces), 3)
        self.assertEqual(
            [u["name"] for u in pieces], ["long_01.flac", "long_02.flac", "long_03.flac"]
        )
        for unit, (start, end) in zip(pieces, expected, strict=True):
            self.assertEqual(unit["segment"]["file"], "long.wav")
            self.assertAlmostEqual(unit["segment"]["start"], start, places=3)
            self.assertAlmostEqual(unit["segment"]["end"], end, places=3)
            self.assertTrue(unit["move"])
            self.assertAlmostEqual(sf.info(unit["audio"]).duration, end - start, delta=0.002)
            self.assertAlmostEqual(unit["length"] / 16000, end - start, delta=0.002)
            self.assertAlmostEqual(
                len(recognition.load_clip(unit["audio"])) / 16000, end - start, delta=0.002
            )
            self.assertEqual(unit["source"], str((self.folder / "long.wav").resolve()))
        whole = {u["name"]: u for u in units if not u["segment"]}
        self.assertEqual(set(whole), {"short.wav", "sub/clip.wav"})
        self.assertEqual(whole["short.wav"]["audio"], self.folder / "short.wav")
        self.assertFalse(whole["short.wav"]["move"])
        shutil.rmtree(staging)
        units, stats = importing.prepare_units(self.root, self.folder, staging, split=False)
        self.assertEqual(stats["segments"], 0)
        self.assertEqual(len(units), 3)
        self.assertTrue(all(u["segment"] is None for u in units))

    # ----- registry and isolation -----

    def test_backend_order_defaults_and_pinned_revisions(self):
        from irodori_tts.desktop import model_files

        self.assertEqual(
            asr.BACKEND_KEYS, ("qwen3-asr", "whisper-large-v3", "anime-whisper", "fun-asr-nano")
        )
        self.assertEqual([b.recommended_as for b in asr.BACKENDS], ["main", "check", None, None])
        self.assertEqual((asr.DEFAULT_MAIN, asr.DEFAULT_CHECK), ("qwen3-asr", "whisper-large-v3"))
        self.assertEqual(
            default_settings()["asr"], {"main": "qwen3-asr", "check": "whisper-large-v3"}
        )
        self.assertEqual(
            [(d.key, d.tier) for d in model_files.downloads() if d.backend],
            [
                ("qwen3-asr", "recommended"),
                ("whisper-large-v3", "recommended"),
                ("anime-whisper", "optional"),
                ("fun-asr-nano", "optional"),
            ],
        )
        for backend in asr.BACKENDS:
            self.assertGreater(backend.size, 10**9)
            self.assertGreater(backend.vram, 0)
            for model in backend.models:
                self.assertRegex(model.revision, r"^[0-9a-f]{40}$")
        self.assertEqual(
            {b.key: b.addon for b in asr.BACKENDS},
            {
                "whisper-large-v3": None,
                "qwen3-asr": "qwen3-asr",
                "anime-whisper": None,
                "fun-asr-nano": "funasr",
            },
        )
        # Only the add-on that carries another transformers may replace the application's.
        self.assertTrue(asr.ADDONS["qwen3-asr"].replaces)
        self.assertIn("transformers==4.57.6", asr.ADDONS["qwen3-asr"].packages)
        # It carries a tokenizers inside transformers 4.57's range, whatever the app ships.
        self.assertIn("tokenizers==0.22.2", asr.ADDONS["qwen3-asr"].packages)
        self.assertFalse(asr.ADDONS["funasr"].replaces)
        self.assertFalse(any(p.startswith("transformers") for p in asr.ADDONS["funasr"].packages))

    def test_what_funasr_imports_comes_from_the_addon_or_the_application(self):
        # funasr skips each of its modules that cannot be imported, so a missing package only
        # shows as a model class that does not exist.
        needed = {
            "hydra-core", "omegaconf", "kaldiio", "jieba", "jaconv", "jamo", "torch-complex",
            "tiktoken", "rapidfuzz", "six", "librosa", "soundfile", "scipy", "transformers",
        }  # fmt: skip
        carried = {package.split("==")[0] for package in asr.ADDONS["funasr"].packages}
        lock = tomllib.loads(
            (Path(__file__).resolve().parents[1] / "uv.lock").read_text(encoding="utf-8")
        )
        shipped = {package["name"] for package in lock["package"]}
        self.assertEqual(needed - carried - shipped, set())

    @patch.object(asr.catalog, "missing_models", side_effect=list)
    def test_saved_choices_fall_back_and_the_check_differs_from_the_main(self, _missing):
        self.assertEqual(asr.choice({}), ("qwen3-asr", "whisper-large-v3"))
        self.assertEqual(asr.choice({"asr": {"main": "nope", "check": 3}}), asr.choice({}))
        self.assertEqual(
            asr.choice({"asr": {"main": "whisper-large-v3", "check": "whisper-large-v3"}}),
            ("whisper-large-v3", "none"),
        )
        self.assertEqual([b.key for b in asr.selection("anime-whisper", "none")], ["anime-whisper"])
        with self.assertRaises(ValueError):
            asr.selection("qwen3-asr", "qwen3-asr")

    def test_an_unchosen_default_gives_way_to_a_model_that_is_there(self):
        files, addons = set(), set()

        def models(backends):
            return [backend.key for backend in backends if backend.key not in files]

        def missing(backends):
            return [b.addon for b in backends if b.addon and b.addon not in addons]

        defaults = {"asr": {"main": asr.DEFAULT_MAIN, "check": asr.DEFAULT_CHECK}}
        chosen = {"asr": {**defaults["asr"], "chosen": True}}
        other = {"asr": {"main": "anime-whisper", "check": "none"}}
        with (
            patch.object(asr.catalog, "missing_models", side_effect=models),
            patch.object(asr.catalog, "missing_addons", side_effect=missing),
        ):
            self.assertEqual(asr.choice(defaults), ("qwen3-asr", "whisper-large-v3"))
            # Only the add-on is missing.
            files.add("fun-asr-nano")
            self.assertEqual(asr.choice(defaults), ("fun-asr-nano", "whisper-large-v3"))
            self.assertEqual(asr.usable_choice(defaults), (None, "none"))
            self.assertEqual(asr.choice(chosen), ("qwen3-asr", "whisper-large-v3"))
            self.assertEqual(asr.choice(other), ("anime-whisper", "none"))
            # One that is ready goes before it, in the order they are listed.
            files.add("anime-whisper")
            self.assertEqual(asr.choice(defaults), ("anime-whisper", "whisper-large-v3"))
            files.add("whisper-large-v3")
            self.assertEqual(asr.choice(defaults), ("whisper-large-v3", "none"))
            # The default itself needs its add-on as well as its files.
            files.add("qwen3-asr")
            self.assertEqual(asr.choice(defaults), ("whisper-large-v3", "none"))
            addons.add("qwen3-asr")
            self.assertEqual(asr.choice(defaults), ("qwen3-asr", "whisper-large-v3"))

    def test_the_defaults_of_earlier_versions_are_no_choice(self):
        ready = set()

        def missing(backends):
            return [backend.key for backend in backends if backend.key not in ready]

        pair = {"main": "whisper-large-v3", "check": "qwen3-asr"}
        earlier, chosen = {"asr": pair}, {"asr": {**pair, "chosen": True}}
        alone = {"asr": {"main": "whisper-large-v3", "check": "none"}}
        new, old = ("qwen3-asr", "whisper-large-v3"), ("whisper-large-v3", "qwen3-asr")
        with (
            patch.object(asr.catalog, "missing_models", side_effect=missing),
            patch.object(asr.catalog, "missing_addons", return_value=[]),
        ):
            for installed, main_and_check, used in (
                (set(), new, (None, "none")),
                ({"whisper-large-v3"}, ("whisper-large-v3", "none"), ("whisper-large-v3", "none")),
                ({"qwen3-asr"}, new, ("qwen3-asr", "none")),
                ({"qwen3-asr", "whisper-large-v3"}, new, new),
            ):
                with self.subTest(installed=installed):
                    ready.clear()
                    ready.update(installed)
                    self.assertEqual(asr.choice(earlier), main_and_check)
                    self.assertEqual(asr.usable_choice(earlier), used)
                    self.assertEqual(asr.choice(chosen), old)
                    self.assertEqual(asr.choice(alone), ("whisper-large-v3", "none"))
            self.assertEqual(asr.usable_choice(chosen), old)

    def test_addon_environment_layers_over_the_application_and_wins(self):
        addons = self.base / "addons"
        self.assertEqual(asr.launch_environment({"kind": "transcribe", "addons": []}, {}), {})
        environment = isolation_environment(["qwen3-asr", "funasr"], {"PYTHONPATH": "x"}, addons)
        self.assertEqual(
            environment["PYTHONPATH"],
            os.pathsep.join([str(addons / "qwen3-asr"), str(addons / "funasr"), "x"]),
        )
        self.assertEqual(environment["PYTHONNOUSERSITE"], "1")
        # A real worker interpreter: the add-on's tqdm shadows the installed one, torch is untouched.
        (addons / "qwen3-asr" / "tqdm").mkdir(parents=True)
        (addons / "qwen3-asr" / "tqdm" / "__init__.py").write_text("__version__ = 'isolated'")
        probe = "import tqdm, sys; print(tqdm.__version__)"
        with_addon = subprocess.run(
            [sys.executable, "-c", probe],
            env={**os.environ, **isolation_environment(["qwen3-asr"], os.environ, addons)},
            capture_output=True,
            text=True,
            check=True,
        ).stdout.strip()
        without = subprocess.run(
            [sys.executable, "-c", probe], capture_output=True, text=True, check=True
        ).stdout.strip()
        self.assertEqual(with_addon, "isolated")
        self.assertNotEqual(without, "isolated")

    def installer(self, script):
        return patch.object(addons, "find_installer", return_value=[sys.executable, "-c", script])

    def test_addon_install_records_the_pins_and_cancel_leaves_nothing(self):
        addons = self.base / "addons"
        writer = (
            "import sys, pathlib\n"
            "target = pathlib.Path(sys.argv[sys.argv.index('--target') + 1])\n"
            "for pin in sys.argv[sys.argv.index('--no-deps') + 1:]:\n"
            "    name, version = pin.split('==')\n"
            "    (target / f\"{name.replace('-', '_')}-{version}.dist-info\").mkdir(parents=True)\n"
            "print('installed', flush=True)\n"
        )
        self.assertEqual(asr.missing_addons(asr.BACKENDS, addons), ["qwen3-asr", "funasr"])
        lines = []
        with self.installer(writer):
            asr.install_addon("qwen3-asr", root=addons, progress=lines.append)
        self.assertIn("installed", lines)
        self.assertTrue(asr.addon_state("qwen3-asr", addons)["ready"])
        self.assertEqual(asr.missing_addons(asr.BACKENDS, addons), ["funasr"])
        asr.remove_addon("qwen3-asr", addons)
        self.assertFalse(asr.addon_state("qwen3-asr", addons)["ready"])
        # Cancel after the installer started: it is killed and no partial directory stays.
        stopped = []
        sleeper = "import time; print('started', flush=True); time.sleep(60)"
        started = time.monotonic()
        with self.installer(sleeper), self.assertRaises(TaskCancelled):
            asr.install_addon(
                "funasr", root=addons, progress=stopped.append, cancel=lambda: bool(stopped)
            )
        self.assertLess(time.monotonic() - started, 30)
        self.assertEqual(sorted(p.name for p in addons.iterdir()), [])
        with self.installer("import sys; print('no network'); sys.exit(3)"):
            with self.assertRaises(BusinessError) as raised:
                asr.install_addon("funasr", root=addons)
        self.assertIn("no network", str(raised.exception))

    # ----- cross-check and import -----

    def test_cross_check_flags_only_different_readings(self):
        self.assertFalse(
            importing.readings_differ("今日はいい天気ですね。", "きょうは、いいてんきですね")
        )
        self.assertTrue(
            importing.readings_differ("今日はいい天気ですね。", "今日は悪い天気ですね。")
        )
        self.assertTrue(importing.readings_differ("ありがとう", ""))
        with patch("pyopenjtalk.g2p", side_effect=RuntimeError("no dictionary")):
            self.assertFalse(importing.readings_differ("ありがとう！", "ありがとう"))
            self.assertTrue(importing.readings_differ("ありがとう", "ありがと"))

    def fake_backends(self, channel=None, differ=("short.wav",)):
        """Recognizers that answer with the clip length; the check disagrees on `differ`."""
        calls = []

        def make(offset):
            def load(paths, batch):
                def transcribe(clips):
                    calls.append(len(clips))
                    if channel is not None:
                        channel.cancel = True
                    return [f"あ{round(len(clip) / 1600)}" + "い" * offset for clip in clips]

                return recognition.Recognizer(transcribe, lambda: None)

            return load

        return calls, patch.dict(
            recognition.LOADERS,
            {"qwen3-asr": make(0), "whisper-large-v3": make(0), "anime-whisper": make(1)},
        )

    def test_batches_fit_the_free_memory_and_keep_the_clip_order(self):
        gb = 1024**3
        self.assertEqual(recognition.fitting_batch(4, 0, 8 * gb), 4)
        self.assertEqual(recognition.fitting_batch(4, 2 * gb, gb), 1)
        self.assertEqual(recognition.fitting_batch(4, gb, 3 * gb), 3)
        self.assertEqual(recognition.fitting_batch(4, gb, -gb), 1)
        self.assertEqual(recognition.fitting_batch(4, gb, 20 * gb), 4)

        class Card:
            """5 GB free besides the weights. A clip costs 1 GB, and a batch of several loses
            another 0.5 GB between the allocator's blocks."""

            reserved = peak = 0

            def max_memory_allocated(self):
                return self.peak

            def max_memory_reserved(self):
                return self.peak

            def memory_reserved(self):
                return self.reserved

            def reset_peak_memory_stats(self):
                self.peak = self.reserved

            def empty_cache(self):
                self.reserved = 0

            def mem_get_info(self):
                return 5 * gb - self.reserved, 8 * gb

        card = Card()
        sizes = []

        def load(paths, batch):
            def transcribe(clips):
                sizes.append(len(clips))
                card.reserved = len(clips) * gb + (gb // 2 if len(clips) > 1 else 0)
                card.peak = max(card.peak, card.reserved)
                return [str(len(clip)) for clip in clips]

            return recognition.Recognizer(transcribe, lambda: None)

        clips = [np.zeros(n, dtype=np.float32) for n in (5, 9, 1, 7, 3, 8, 2)]
        with (
            patch.object(recognition, "_cuda", return_value=SimpleNamespace(cuda=card)),
            patch.dict(recognition.LOADERS, {"whisper-large-v3": load}),
        ):
            texts = recognition.run_backend(asr.backend_for("whisper-large-v3"), {}, clips)
        self.assertEqual(texts, [str(len(clip)) for clip in clips])
        # The longest clip measures alone and the 3 GB left beside the system's 2 GB seem to
        # hold three; three cost 3.5 GB, so two at a time from then on.
        self.assertEqual(sizes, [1, 3, 2, 1])

    def test_memory_the_allocator_does_not_count_makes_the_next_batch_smaller(self):
        gb = 1024**3

        class Card:
            """10 GB free besides the weights. A clip costs 1 GB, and a batch of more than four
            takes another 4 GB that only the card's free memory shows."""

            reserved = uncounted = 0

            def max_memory_allocated(self):
                return self.reserved

            max_memory_reserved = memory_reserved = max_memory_allocated

            def reset_peak_memory_stats(self):
                pass

            def empty_cache(self):
                self.reserved = self.uncounted = 0

            def mem_get_info(self):
                return 10 * gb - self.reserved - self.uncounted, 16 * gb

        card = Card()
        sizes = []

        def load(paths, batch):
            def transcribe(clips):
                sizes.append(len(clips))
                card.reserved = len(clips) * gb
                card.uncounted = 4 * gb if len(clips) > 4 else 0
                return [str(len(clip)) for clip in clips]

            return recognition.Recognizer(transcribe, lambda: None)

        clips = [np.zeros(n, dtype=np.float32) for n in range(1, 15)]
        with (
            patch.object(recognition, "_cuda", return_value=SimpleNamespace(cuda=card)),
            patch.dict(recognition.LOADERS, {"whisper-large-v3": load}),
        ):
            recognition.run_backend(asr.backend_for("whisper-large-v3"), {}, clips)
        # Eight seem to fit beside the system's 2 GB but cost 12 GB, 1.5 GB each: five next.
        self.assertEqual(sizes, [1, 8, 5])

    def test_a_batch_out_of_memory_runs_again_in_halves_and_never_that_large_again(self):
        class Card:
            """Plenty of memory by its own account, but a batch of more than two clips fails."""

            def max_memory_allocated(self):
                return 0

            max_memory_reserved = memory_reserved = max_memory_allocated

            def reset_peak_memory_stats(self):
                pass

            empty_cache = reset_peak_memory_stats

            def mem_get_info(self):
                return 64 * 1024**3, 64 * 1024**3

        sizes = []

        def load(paths, batch):
            def transcribe(clips):
                sizes.append(len(clips))
                if len(clips) > 2:
                    raise RuntimeError("CUDA error: out of memory")
                return [str(len(clip)) for clip in clips]

            return recognition.Recognizer(transcribe, lambda: None)

        clips = [np.zeros(n, dtype=np.float32) for n in (5, 9, 1, 7, 3, 8, 2)]
        card = SimpleNamespace(cuda=Card())
        # At most four at a time.
        backend = replace(asr.backend_for("whisper-large-v3"), batch=4)
        with (
            patch.object(recognition, "_cuda", return_value=card),
            patch.dict(recognition.LOADERS, {"whisper-large-v3": load}),
        ):
            texts = recognition.run_backend(backend, {}, clips)
        self.assertEqual(texts, [str(len(clip)) for clip in clips])
        # One clip, a failed four, then two at a time: no batch grows past the half again.
        self.assertEqual(sizes, [1, 4, 2, 2, 2])

        def tight(paths, batch):
            def transcribe(clips):
                raise RuntimeError("CUDA out of memory. Tried to allocate 2.00 GiB")

            return recognition.Recognizer(transcribe, lambda: None)

        with (
            patch.object(recognition, "_cuda", return_value=card),
            patch.dict(recognition.LOADERS, {"whisper-large-v3": tight}),
            self.assertRaises(BusinessError),
        ):
            recognition.run_backend(asr.backend_for("whisper-large-v3"), {}, clips)

    def run_import(self, check="whisper-large-v3", channel=None, **extra):
        channel = channel or RecordingChannel()
        payload = {
            "project": str(self.root),
            "folder": str(self.folder),
            "main": "qwen3-asr",
            "check": check,
            "split": True,
            **extra,
        }
        models = {key: {} for key in asr.BACKEND_KEYS}
        return asr.run_import(payload, channel, models=models), channel

    def test_transcribing_project_recordings_again_replaces_only_their_text(self):
        calls, patched = self.fake_backends()
        with patched:
            self.run_import()
        items = load_project(self.root)["materials"]
        first, second = items[0], items[1]
        edit_material(
            self.root, first["id"], text="直しました", style_captions=["説明"], included=True
        )
        before = {i["id"]: i for i in load_project(self.root)["materials"]}
        with patched:
            result, _ = self.run_import(
                check="anime-whisper",
                materials=[first["id"]],
                replaceable={first["id"]: transcript_state(before[first["id"]])},
            )
        self.assertTrue(result["again"])
        self.assertEqual((result["imported"], result["needs_review"]), (1, 1))
        after = {i["id"]: i for i in load_project(self.root)["materials"]}
        self.assertEqual(len(after), len(before))
        redone = after[first["id"]]
        self.assertTrue(redone["text"].startswith("あ"))
        self.assertEqual(redone["asr"]["check_backend"], "anime-whisper")
        self.assertTrue(redone["asr"]["needs_review"])
        # The name, the description, the audio and where it came from stay.
        for key in ("file_name", "style_captions", "path", "sha256", "source", "segment"):
            self.assertEqual(redone.get(key), before[first["id"]].get(key), key)
        self.assertEqual(after[second["id"]], before[second["id"]])

    def test_a_text_edited_after_a_retranscription_was_asked_for_is_kept(self):
        calls, patched = self.fake_backends()
        with patched:
            self.run_import()
        first, second, third = load_project(self.root)["materials"][:3]

        def write(item, text):
            edit_material(self.root, item["id"], text=text, style_captions=[], included=True)

        write(second, "依頼の前に直した")
        items = load_project(self.root)["materials"][:3]
        asked = {
            "materials": [item["id"] for item in items],
            "replaceable": {item["id"]: transcript_state(item) for item in items},
        }
        # Edited while the task waited, or before it was started again.
        write(first, "依頼の後に直した")
        with patched:
            result, _ = self.run_import(**asked)
        texts = {i["id"]: i["text"] for i in load_project(self.root)["materials"]}
        self.assertEqual(texts[first["id"]], "依頼の後に直した")
        # The one the user agreed to replace is replaced.
        self.assertNotEqual(texts[second["id"]], "依頼の前に直した")
        self.assertEqual((result["imported"], result["kept"]), (2, 1))

        # Agreeing to replace edited texts does not cover a later edit, and a task with nothing
        # left to transcribe runs no model.
        write(second, "もう一度直した")
        write(third, "これも直した")
        calls.clear()
        with patched:
            result, _ = self.run_import(**asked)
        self.assertEqual((result["imported"], result["kept"], calls), (0, 3, []))
        # A request that does not say which texts it saw replaces nothing a person may have written.
        with patched:
            result, _ = self.run_import(materials=asked["materials"])
        self.assertEqual((result["imported"], result["kept"]), (0, 3))
        texts = {i["id"]: i["text"] for i in load_project(self.root)["materials"]}
        self.assertEqual(
            [texts[i["id"]] for i in (first, second, third)],
            ["依頼の後に直した", "もう一度直した", "これも直した"],
        )

    def test_agreed_cuts_go_even_when_nothing_is_left_to_transcribe(self):
        calls, patched = self.fake_backends()
        with patched:
            self.run_import()
            clips = load_project(self.root)["materials"]
            # The same files once more, whole: both kinds are in the project now.
            whole = asr.run_import(
                {"project": str(self.root), "folder": str(self.folder), "main": "qwen3-asr"}
                | {"check": None, "split": False},
                RecordingChannel(),
                models={key: {} for key in asr.BACKEND_KEYS},
            )
        self.assertGreater(whole["imported"], 0)
        project = load_project(self.root)
        have = {item["id"] for item in project["materials"]}
        back = [item for item in clips if item.get("segment") and item["id"] not in have]
        self.assertGreater(len(back), 1)
        for item in back:
            (self.root / item["path"]).write_bytes(b"clip")
            item["edited"] = True
        project["materials"] += back
        save_project(self.root, project)

        def lost():
            return importing.edited_losses(self.root, self.folder, split=False)

        self.assertEqual({item["id"] for item in lost()}, {item["id"] for item in back})
        agreed = {item["id"]: transcript_state(item) for item in lost()}
        # Not agreed: all stay.
        calls.clear()
        with patched:
            result, _ = self.run_import(check=None, split=False)
        self.assertEqual((result["imported"], result["kept"]), (0, len(back)))
        self.assertEqual(len(load_project(self.root)["materials"]), len(have) + len(back))
        with patched:
            result, _ = self.run_import(check=None, split=False, replaceable=agreed)
        self.assertEqual((result["imported"], result["kept"], calls), (0, 0, []))
        after = {item["id"] for item in load_project(self.root)["materials"]}
        self.assertEqual(after, have)
        self.assertFalse(any((self.root / item["path"]).exists() for item in back))
        self.assertEqual(lost(), [])

    def test_a_text_edited_while_it_is_transcribed_is_kept(self):
        _calls, patched = self.fake_backends()
        with patched:
            self.run_import()
        first, second = load_project(self.root)["materials"][:2]

        def edited_meanwhile(units, *_args, **_options):
            edit_material(
                self.root, first["id"], text="途中で直した", style_captions=["説明"], included=True
            )
            return [["新しい"] * len(units)]

        with patch.object(importing, "transcribe_units", side_effect=edited_meanwhile):
            result, _ = self.run_import(check=None, materials=[first["id"], second["id"]])
        items = {i["id"]: i for i in load_project(self.root)["materials"]}
        self.assertEqual(items[first["id"]]["text"], "途中で直した")
        self.assertEqual(items[first["id"]]["style_captions"], ["説明"])
        self.assertEqual(items[second["id"]]["text"], "新しい")
        self.assertFalse(any(i.get("transcribing") for i in items.values()))
        self.assertEqual((result["imported"], result["kept"]), (1, 1))

    def test_a_text_typed_into_a_new_recording_while_it_is_transcribed_is_kept(self):
        typed = []

        def typed_meanwhile(units, *_args, first=None, **_options):
            unit = units[0]
            edit_material(
                self.root, unit["placed"], text="自分で書いた", style_captions=[], included=False
            )
            typed.append(unit["placed"])
            first(list(range(len(units))), ["聞こえた"] * len(units))
            return [["聞こえた"] * len(units)]

        with patch.object(importing, "transcribe_units", side_effect=typed_meanwhile):
            result, _ = self.run_import(check=None)
        items = {i["id"]: i for i in load_project(self.root)["materials"]}
        self.assertEqual(items[typed[0]]["text"], "自分で書いた")
        self.assertTrue(text_protected(items[typed[0]]))
        self.assertTrue(items[typed[0]]["included"])
        self.assertEqual(result["kept"], 1)
        self.assertEqual({i["text"] for i in items.values() if i["id"] != typed[0]}, {"聞こえた"})

    def test_a_transcript_counts_as_a_persons_once_edited_or_checked(self):
        _calls, patched = self.fake_backends()
        with patched:
            self.run_import()

        def recordings():
            return load_project(self.root)["materials"]

        def edit(item, **changes):
            fields = {"text": item["text"], "style_captions": [], "included": item["included"]}
            edit_material(self.root, item["id"], **{**fields, **changes})

        self.assertEqual({text_edited(item) for item in recordings()}, {False})
        self.assertFalse(any(text_protected(item) for item in recordings()))
        first, second, third = recordings()[:3]
        # Leaving a recording out of the training is no judgement on its text.
        edit(first, included=False)
        self.assertFalse(text_protected(recordings()[0]))
        edit(first, text="直しました")
        edit(second, reviewed=True)
        self.assertEqual(mark_reviewed(self.root, [third["id"]]), 1)
        self.assertEqual([text_protected(item) for item in recordings()], [True] * 3 + [False] * 2)
        # What speech recognition writes over it is its own again.
        with patched:
            agreed = {first["id"]: transcript_state(recordings()[0])}
            self.run_import(materials=[first["id"]], replaceable=agreed)
        self.assertFalse(text_protected(recordings()[0]))
        # A recording from before this was recorded may have been edited; one without text
        # has nothing to lose.
        self.assertTrue(text_protected({"text": "あ"}))
        self.assertIsNone(text_edited({"text": "あ"}))
        self.assertFalse(text_protected({"text": " "}))

    def test_importing_again_without_splitting_replaces_the_earlier_cuts(self):
        _calls, patched = self.fake_backends()
        with patched:
            self.run_import()
        cuts = [i for i in load_project(self.root)["materials"] if i.get("segment")]
        self.assertEqual(len(cuts), 3)
        with patched:
            result, _ = self.run_import(split=False)
        self.assertEqual(sorted(result["replaced"]), sorted(i["id"] for i in cuts))
        items = load_project(self.root)["materials"]
        self.assertEqual(
            sorted(i["file_name"] for i in items), ["long.wav", "short.wav", "sub/clip.wav"]
        )
        self.assertFalse(any((self.root / i["path"]).exists() for i in cuts))

    def test_importing_again_with_other_cuts_removes_edited_texts_only_when_agreed(self):
        _calls, patched = self.fake_backends()
        with patched:
            self.run_import()
        cuts = [i for i in load_project(self.root)["materials"] if i.get("segment")]
        edit_material(self.root, cuts[0]["id"], text="直しました", style_captions=[], included=True)
        before = load_project(self.root)["materials"]
        edited = next(i for i in before if i["id"] == cuts[0]["id"])
        lost = asr.edited_losses(self.root, self.folder, split=False)
        self.assertEqual([i["id"] for i in lost], [edited["id"]])
        self.assertEqual(asr.edited_losses(self.root, self.folder, split=True), [])

        # Not agreed, or edited since: the file keeps all of its recordings.
        for agreed in ({}, {edited["id"]: "earlier"}):
            with patched:
                result, _ = self.run_import(split=False, replaceable=agreed)
            self.assertEqual((result["kept"], result["replaced"]), (1, []))
            self.assertEqual(load_project(self.root)["materials"], before)

        with patched:
            result, _ = self.run_import(
                split=False, replaceable={edited["id"]: transcript_state(edited)}
            )
        self.assertEqual(sorted(result["replaced"]), sorted(i["id"] for i in cuts))
        self.assertEqual(result["kept"], 0)
        self.assertFalse(any(i.get("segment") for i in load_project(self.root)["materials"]))

    def test_an_edited_text_is_asked_about_when_its_file_changed(self):
        _calls, patched = self.fake_backends()
        with patched:
            self.run_import()
        short = next(
            i for i in load_project(self.root)["materials"] if i["file_name"] == "short.wav"
        )
        edit_material(self.root, short["id"], text="直しました", style_captions=[], included=True)
        self.assertEqual(asr.edited_losses(self.root, self.folder, split=True), [])
        sf.write(self.folder / "short.wav", tone(4), 16000)
        lost = asr.edited_losses(self.root, self.folder, split=True)
        self.assertEqual([i["id"] for i in lost], [short["id"]])
        with patched:
            result, _ = self.run_import()
        self.assertEqual(result["kept"], 1)
        kept = next(i for i in load_project(self.root)["materials"] if i["id"] == short["id"])
        self.assertEqual(kept["text"], "直しました")

    def test_a_cut_edited_while_the_folder_is_imported_again_is_not_removed(self):
        _calls, patched = self.fake_backends()
        with patched:
            self.run_import()
        cut = next(i for i in load_project(self.root)["materials"] if i.get("segment"))

        def edited_meanwhile(units, *_args, **_options):
            edit_material(
                self.root, cut["id"], text="途中で直した", style_captions=[], included=True
            )
            return [["新しい"] * len(units)]

        with patch.object(importing, "transcribe_units", side_effect=edited_meanwhile):
            result, _ = self.run_import(check=None, split=False)
        items = {i["id"]: i for i in load_project(self.root)["materials"]}
        self.assertEqual(items[cut["id"]]["text"], "途中で直した")
        self.assertTrue((self.root / items[cut["id"]]["path"]).is_file())
        self.assertEqual(result["kept"], 1)

    def test_import_transcribes_segments_flags_and_keeps_edits_on_reimport(self):
        calls, patched = self.fake_backends()
        with patched:
            result, channel = self.run_import()
        self.assertEqual((result["imported"], result["segments"], result["split_files"]), (5, 3, 1))
        items = load_project(self.root)["materials"]
        self.assertEqual(len(items), 5)
        self.assertTrue(all(i["included"] and i["text"].startswith("あ") for i in items))
        self.assertTrue(all(i["asr"]["backend"] == "qwen3-asr" for i in items))
        self.assertTrue(all(i["asr"]["check_backend"] == "whisper-large-v3" for i in items))
        # Identical fake readings on both sides: nothing needs review.
        self.assertEqual(result["needs_review"], 0)
        self.assertFalse((self.root / "temp" / "asr-asr-test").exists())
        segments = [i for i in items if i.get("segment")]
        self.assertEqual({i["segment"]["file"] for i in segments}, {"long.wav"})
        self.assertTrue(all(i["duration"] <= 12.0 for i in segments))
        self.assertEqual(
            sorted(i["file_name"] for i in items),
            ["long_01.flac", "long_02.flac", "long_03.flac", "short.wav", "sub/clip.wav"],
        )
        self.assertTrue(any(kind == "progress" for kind, _ in channel.events))
        # A different cross-check model disagrees: every recording is flagged and keeps its text.
        shutil.rmtree(self.root / "recordings")
        (self.root / "recordings").mkdir()
        project = load_project(self.root)
        project.update(materials=[])
        save_project(self.root, project)
        with patched:
            result, _ = self.run_import(check="anime-whisper")
        self.assertEqual(result["needs_review"], 5)
        flagged = load_project(self.root)["materials"]
        self.assertTrue(all(i["asr"]["needs_review"] for i in flagged))
        self.assertTrue(all(i["asr"]["check_text"].endswith("い") for i in flagged))
        self.assertTrue(all(not i["text"].endswith("い") for i in flagged))
        # Importing the folder again keeps what is there, edits included.
        edit_material(
            self.root, flagged[0]["id"], text="直しました", style_captions=[], included=True
        )
        with patched:
            result, _ = self.run_import(check="anime-whisper")
        self.assertEqual((result["imported"], result["skipped"]), (0, 5))
        self.assertEqual(result["present"], ["long.wav", "short.wav", "sub/clip.wav"])
        again = load_project(self.root)["materials"]
        self.assertEqual(again[0]["text"], "直しました")
        self.assertFalse(again[0]["asr"]["needs_review"])
        self.assertTrue(again[1]["asr"]["needs_review"])
        # A recording whose transcript was emptied is transcribed again, in place.
        edit_material(self.root, again[1]["id"], text="", style_captions=[], included=True)
        with patched:
            result, _ = self.run_import(check="anime-whisper")
        self.assertEqual((result["imported"], result["skipped"]), (1, 4))
        final = load_project(self.root)["materials"]
        self.assertEqual(len(final), 5)
        self.assertEqual(final[1]["id"], again[1]["id"])
        self.assertTrue(final[1]["text"])
        self.assertTrue(final[1]["included"])

    def test_peaks_hold_each_slices_lowest_and_highest_sample(self):
        path = self.base / "peaks.wav"
        # One second of silence, then one second of a tone at 0.5, in stereo.
        samples = np.zeros((32000, 2), dtype=np.float32)
        samples[16000:, 0] = 0.5 * np.sin(2 * np.pi * 50 * np.arange(16000) / 16000)
        sf.write(path, samples, 16000)
        pairs = np.frombuffer(base64.b64decode(waveform_peaks(path, 4)), dtype=np.int8)
        self.assertEqual(pairs.reshape(4, 2).tolist(), [[0, 0], [0, 0], [-64, 64], [-64, 64]])
        # Fewer samples than slices: each slice still has one.
        sf.write(path, np.full(3, 0.25, dtype=np.float32), 16000)
        self.assertEqual(len(base64.b64decode(waveform_peaks(path, 8))), 16)
        self.assertEqual(waveform_peaks(self.base / "missing.wav"), "")

    def test_recordings_are_listed_while_they_are_transcribed(self):
        seen = []

        def load(paths, batch):
            def transcribe(clips):
                seen.append(
                    sorted(
                        (item["text"], item["included"], item.get("transcribing", {}).get("new"))
                        for item in load_project(self.root)["materials"]
                    )
                )
                return ["あ"] * len(clips)

            return recognition.Recognizer(transcribe, lambda: None)

        with (
            patch.object(recognition, "_cuda", return_value=None),
            patch.dict(recognition.LOADERS, {"qwen3-asr": load, "whisper-large-v3": load}),
        ):
            self.run_import(split=False)
        # Listed before the first clip: excluded, without text, marked as new.
        self.assertEqual(seen[0], [("", False, True)] * 3)
        # The main backend's texts appear as its batches finish; the check sees them all.
        self.assertEqual(seen[-1], [("あ", False, True)] * 3)
        items = load_project(self.root)["materials"]
        self.assertTrue(all(i["included"] and "transcribing" not in i for i in items))
        self.assertEqual(len(list((self.root / "recordings").iterdir())), 3)
        # Their outlines were drawn when they were listed.
        with patch("irodori_tts.desktop.materials.waveform_peaks") as draw:
            peaks = project_peaks(self.root, load_project(self.root))
            draw.assert_not_called()
        self.assertEqual(len(peaks), 3)
        self.assertTrue(all(peaks.values()))

    def test_recordings_a_killed_transcription_listed_leave_with_their_audio(self):
        store = AppStore(self.base / "data")
        store.register(self.root)
        before = load_project(self.root)
        units, _stats = importing.prepare_units(
            self.root, self.folder, self.base / "staging", split=False
        )
        place_transcribing(self.root, units, "killed")
        self.assertEqual(len(load_project(self.root)["materials"]), 3)
        # Left alone while the project's task still runs.
        recover_records(store, busy_projects=[str(self.root)])
        self.assertEqual(len(load_project(self.root)["materials"]), 3)
        recover_records(store)
        self.assertEqual(load_project(self.root)["materials"], before["materials"])
        self.assertEqual(list((self.root / "recordings").iterdir()), [])

    def test_a_listing_that_fails_partway_leaves_no_audio_behind(self):
        before = (self.root / "project.json").read_bytes()
        units, _stats = importing.prepare_units(
            self.root, self.folder, self.base / "staging", split=False
        )
        calls = []

        def inspect(path):
            calls.append(path)
            if len(calls) == 2:
                raise OSError("disk full")
            return 1.0, ""

        with (
            patch("irodori_tts.desktop.materials.inspect_audio", side_effect=inspect),
            self.assertRaises(OSError),
        ):
            place_transcribing(self.root, units, "partial")
        self.assertEqual((self.root / "project.json").read_bytes(), before)
        self.assertEqual(list((self.root / "recordings").iterdir()), [])

    def test_transcription_waits_for_another_holder_of_the_project_lock(self):
        units, _stats = importing.prepare_units(
            self.root, self.folder, self.base / "staging", split=False
        )
        place_transcribing(self.root, units, "waiting")
        held, release = threading.Event(), threading.Event()

        def hold():
            with project_lock(self.root):
                held.set()
                release.wait(10)

        holder = threading.Thread(target=hold)
        holder.start()
        held.wait(10)
        threading.Timer(0.5, release.set).start()
        record_transcripts(self.root, "waiting", {units[0]["placed"]: "待った"})
        holder.join()
        texts = [item["text"] for item in load_project(self.root)["materials"]]
        self.assertIn("待った", texts)

    def test_an_unreadable_recording_gets_its_outline_once_it_can_be_read(self):
        import_materials(self.root, self.folder)
        item = next(
            i for i in load_project(self.root)["materials"] if i["file_name"] == "short.wav"
        )
        audio = self.root / item["path"]
        good = audio.read_bytes()
        audio.write_bytes(b"not audio")
        project = load_project(self.root)
        item_now = next(i for i in project["materials"] if i["id"] == item["id"])
        item_now["sha256"] = "changed"
        self.assertEqual(project_peaks(self.root, project)[item["id"]], "")
        audio.write_bytes(good)
        self.assertTrue(project_peaks(self.root, project)[item["id"]])

    def test_stop_during_recognition_leaves_the_project_untouched(self):
        channel = RecordingChannel()
        calls, patched = self.fake_backends(channel)
        before = (self.root / "project.json").read_bytes()
        with patched, self.assertRaises(TaskCancelled):
            self.run_import(channel=channel)
        self.assertEqual((self.root / "project.json").read_bytes(), before)
        self.assertEqual(list((self.root / "recordings").iterdir()), [])
        self.assertFalse((self.root / "temp" / "asr-asr-test").exists())
        self.assertEqual(len(calls), 1)

    def test_models_download_stops_when_cancelled_before_the_first_byte(self):
        with self.assertRaises(TaskCancelled):
            asr.download_models([asr.BACKENDS[0]], cancel=lambda: True)

    # ----- review -----

    def test_a_recording_heard_in_another_language_is_flagged_even_when_both_agree(self):
        units = [{"id": "a", "length": 1}, {"id": "b", "length": 1}, {"id": "c", "length": 1}]
        backends = [asr.BACKENDS[0], asr.BACKENDS[1]]
        main = [
            recognition.Heard("今は夜です", "zh"),
            recognition.Heard("今は夜です", "ja"),
            "今は夜です",
        ]
        entries = importing.entries_for(units, backends, [main, ["今は夜です"] * 3])
        flags = [(e["asr"].get("language"), e["asr"]["needs_review"]) for e in entries]
        self.assertEqual(flags, [("zh", True), ("ja", False), (None, False)])
        self.assertEqual([not_japanese(e) for e in entries], [True, False, False])
        # A main model that does not report the language leaves it to the check.
        entries = importing.entries_for(units, backends, [["今は夜です"] * 3, main])
        self.assertEqual([not_japanese(e) for e in entries], [True, False, False])
        # Once someone has looked at it, it is no longer pointed out.
        reviewed = {**entries[0], "asr": {**entries[0]["asr"], "needs_review": False}}
        self.assertFalse(not_japanese(reviewed))

    def test_recordings_in_another_language_wait_outside_training_until_checked(self):
        def load(paths, batch):
            return recognition.Recognizer(
                lambda clips: [recognition.Heard("今は夜です", "zh")] * len(clips), lambda: None
            )

        def check(paths, batch):
            return recognition.Recognizer(lambda clips: ["今は夜です"] * len(clips), lambda: None)

        with patch.dict(recognition.LOADERS, {"whisper-large-v3": load, "qwen3-asr": check}):
            self.run_import(main="whisper-large-v3", check="qwen3-asr")
        items = load_project(self.root)["materials"]
        self.assertTrue(items and all(not_japanese(item) for item in items))
        self.assertFalse(any(item["included"] for item in items))
        # Pressing Save says it is Japanese after all: the flag goes and it trains again.
        first = items[0]
        edit_material(
            self.root,
            first["id"],
            text=first["text"],
            style_captions=[],
            included=False,
            reviewed=True,
        )
        saved = next(i for i in load_project(self.root)["materials"] if i["id"] == first["id"])
        self.assertFalse(not_japanese(saved))
        self.assertTrue(saved["included"])

    def test_review_flag_clears_on_edit_or_explicit_review_but_not_on_toggle(self):
        calls, patched = self.fake_backends()
        with patched:
            self.run_import(check="anime-whisper")
        project = load_project(self.root)
        ids = [i["id"] for i in project["materials"]]
        self.assertTrue(all(i["asr"]["needs_review"] for i in project["materials"]))
        first, second, third, fourth = ids[:4]
        by_id = lambda: {i["id"]: i for i in load_project(self.root)["materials"]}  # noqa: E731
        # Excluding and including again is not a review.
        edit_material(
            self.root, first, text=by_id()[first]["text"], style_captions=[], included=False
        )
        self.assertTrue(by_id()[first]["asr"]["needs_review"])
        # Changing the transcript is.
        edit_material(self.root, second, text="直した文", style_captions=[], included=True)
        self.assertFalse(by_id()[second]["asr"]["needs_review"])
        self.assertEqual(
            by_id()[second]["asr"]["check_text"], project["materials"][1]["asr"]["check_text"]
        )
        # So is pressing Save on the unchanged text; no new revision, nothing else changes.
        revision = load_project(self.root)["revision"]
        edit_material(
            self.root,
            third,
            text=by_id()[third]["text"],
            style_captions=[],
            included=True,
            reviewed=True,
        )
        self.assertFalse(by_id()[third]["asr"]["needs_review"])
        self.assertEqual(load_project(self.root)["revision"], revision)
        # Marking reviewed changes no training data.
        self.assertEqual(mark_reviewed(self.root, [fourth, third]), 1)
        self.assertFalse(by_id()[fourth]["asr"]["needs_review"])
        self.assertEqual(load_project(self.root)["revision"], revision)
        # The flag is not training data: the fingerprint ignores it.
        flagged_project = load_project(self.root)
        cleared_project = copy.deepcopy(flagged_project)
        for item in cleared_project["materials"]:
            item["asr"]["needs_review"] = False
        self.assertEqual(
            materials_fingerprint(flagged_project), materials_fingerprint(cleared_project)
        )


class SplitTextTests(unittest.TestCase):
    @staticmethod
    def squeezed(text):
        return "".join(text.split())

    def test_punctuation_stays_and_neighbours_merge_greedily(self):
        from irodori_tts.desktop.long_text import split_text

        text = "あいう。えお！かき？\nくけ…こ"
        self.assertEqual(split_text(text, 100), ["あいう。えお！かき？くけ…こ"])
        self.assertEqual(split_text(text, 7), ["あいう。えお！", "かき？くけ…こ"])
        self.assertEqual(split_text(text, 6), ["あいう。", "えお！かき？", "くけ…こ"])
        self.assertEqual(split_text("はい！？ええ。", 4), ["はい！？", "ええ。"])
        self.assertEqual(split_text("「行く。」と言った。", 5), ["「行く。」", "と言った。"])

    def test_an_oversize_sentence_splits_at_commas_then_anywhere(self):
        from irodori_tts.desktop.long_text import split_text

        self.assertEqual(
            split_text("あいう、えおか、きくけこ。", 6), ["あいう、", "えおか、", "きくけこ。"]
        )
        self.assertEqual(split_text("あいう、えお。", 4), ["あいう、", "えお。"])
        # No comma to cut at: a hard cut at the limit.
        self.assertEqual(split_text("あいうえおかきくけ。", 4), ["あいうえ", "おかきく", "け。"])

    def test_nothing_is_lost_and_no_piece_is_empty_or_too_long(self):
        from irodori_tts.desktop.long_text import SEGMENT_CHARS, split_text

        text = (
            "今日は、とても長い一文が続いて止まらない" * 12
            + "。\n\n  \n次の文です！"
            + "あ" * 300
            + "？"
        ) * 3
        for limit in (SEGMENT_CHARS, 50, 7):
            pieces = split_text(text, limit)
            self.assertTrue(all(piece and len(piece) <= limit for piece in pieces))
            self.assertTrue(all(piece == piece.strip() for piece in pieces))
            self.assertEqual("".join(pieces), self.squeezed(text))
        self.assertEqual(split_text(""), [])
        self.assertEqual(split_text(" \n\n "), [])
        self.assertEqual(split_text("こんにちは。"), ["こんにちは。"])


class FakeChannel:
    def __init__(self):
        self.events = []
        self.stop_after = None

    def stopped(self):
        return self.stop_after is not None and len(self.events) >= self.stop_after

    def emit(self, kind, **values):
        self.events.append((kind, values))


class FakeRuntime:
    """Answers each request with sine clips: one per candidate, 0.5 s each."""

    sample_rate = 48000

    def __init__(self, checkpoint="model"):
        self.requests = []
        self.batches = []
        self.key = SimpleNamespace(checkpoint=checkpoint)
        self.watermarker = SimpleNamespace(ready=True)
        self.watermark = False
        self.unloaded = False

    def unload(self):
        self.unloaded = True

    def synthesize(self, request, step_callback=None, log_fn=None):
        return self.synthesize_batch([request], step_callback=step_callback, log_fn=log_fn)[0]

    def synthesize_batch(self, requests, step_callback=None, log_fn=None):
        self.batches.append(len(requests))
        steps = requests[0].num_steps
        for step in range(1, steps + 1):
            step_callback(step, steps)
        return [self.answer(request) for request in requests]

    def answer(self, request):
        self.requests.append(request)
        clips = [
            torch.full((1, self.sample_rate // 2 + 100 * i), 0.1 * (i + 1))
            for i in range(request.num_candidates)
        ]
        seed = request.seed if request.seed is not None else 1000
        return SimpleNamespace(
            audio=clips[0],
            audios=clips,
            sample_rate=self.sample_rate,
            stage_timings=[],
            used_seed=seed,
        )


def base_resources(**variants):
    """resolve_resources' answer with the default catalog base installed at checkpoint
    "model", and the given variants (key -> checkpoint)."""

    return {
        "codec": "codec",
        "bases": {
            "v5-small": {
                "id": "v5-small",
                "name": "Irodori-TTS v5 Small",
                "source": "catalog",
                "repo": "Aratako/Irodori-TTS-v5-Small",
                "revision": "rev1",
                "architecture": dict(SMALL_ARCHITECTURE),
                "checkpoint": "model",
                "variants": variants,
            }
        },
    }


class GenerationWorkerTests(unittest.TestCase):
    def run_task(self, resources=None, **payload):
        from irodori_tts.desktop import worker

        root = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, root, True)
        payload = {
            "kind": "generate",
            "request": {"text": "こんにちは。", "num_steps": 4, **payload.pop("request", {})},
            "output": str(root / "generations" / "g1"),
            "base": "v5-small",
            **payload,
        }
        channel = payload.pop("channel", None) or FakeChannel()
        runtime = payload.pop("runtime", None) or FakeRuntime()
        with patch.object(worker, "runtime_sources", return_value={}):
            record = worker.synthesize(
                payload,
                channel,
                resources or base_resources(),
                worker.SpeechModel(runtime),
            )
        return Path(payload["output"]), record, runtime, channel

    def test_candidates_are_separate_files_in_one_record(self):
        output, record, runtime, _ = self.run_task(request={"num_candidates": 3, "seed": 5})
        self.assertEqual(runtime.requests[0].num_candidates, 3)
        names = ["audio.wav", "audio_2.wav", "audio_3.wav"]
        self.assertEqual(record["candidates"], [str(output / name) for name in names])
        self.assertEqual(len(record["durations"]), 3)
        for name, duration in zip(names, record["durations"], strict=True):
            info = sf.info(str(output / name))
            self.assertEqual(info.samplerate, 48000)
            self.assertAlmostEqual(info.frames / info.samplerate, duration, places=3)
        self.assertEqual(record["audio"], str(output / "audio.wav"))
        self.assertEqual(record["duration"], record["durations"][0])
        stored = read_json(output / "generation.json")
        self.assertEqual(stored["candidates"], names)
        self.assertEqual(stored["audio"], "audio.wav")
        self.assertEqual(list(output.glob("*.partial.wav")), [])

    def test_a_record_keeps_a_models_name_and_none_for_the_base_model(self):
        output, record, _, _ = self.run_task(lora_model="Base model", lora_model_id=None)
        self.assertEqual((record["lora_model"], record["lora_model_id"]), ("", None))
        self.assertEqual(read_json(output / "generation.json")["lora_model"], "")
        _, record, _, _ = self.run_task(lora_model="yui", lora_model_id="r-1")
        self.assertEqual((record["lora_model"], record["lora_model_id"]), ("yui", "r-1"))

    def test_a_preview_stays_a_single_clip_without_candidates(self):
        from irodori_tts.desktop import worker

        root = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, root, True)
        checkpoint = root / "run" / "checkpoint"
        checkpoint.mkdir(parents=True)
        payload = {
            "kind": "preview",
            "project": str(root),
            "checkpoint_snapshot": str(checkpoint),
            "request": {"text": "a", "num_steps": 2, "num_candidates": 3},
            "output": str(root / "preview"),
            "base": "v5-small",
        }
        runtime = FakeRuntime()
        with (
            patch.object(worker, "runtime_sources", return_value={}),
            patch.object(worker, "complete_checkpoint", return_value=True),
        ):
            held = worker.SpeechModel(runtime)
            record = worker.synthesize(payload, FakeChannel(), base_resources(), held)
        self.assertEqual(runtime.requests[0].num_candidates, 1)
        self.assertNotIn("candidates", record)

    def test_long_text_is_read_in_segments_with_following_seeds(self):
        sentences = ["あ" * 99 + "。", "い" * 99 + "。", "う" * 99 + "。"]
        output, record, runtime, channel = self.run_task(
            request={
                "text": "".join(sentences),
                "seconds": 12.0,
                "num_candidates": 3,
                "seed": 10,
                "num_steps": 4,
            }
        )
        self.assertEqual([r.text for r in runtime.requests], sentences)
        self.assertEqual([r.seed for r in runtime.requests], [10, 11, 12])
        self.assertTrue(all(r.seconds is None and r.num_candidates == 1 for r in runtime.requests))
        self.assertEqual(record["segments"], 3)
        self.assertEqual(record["seed"], 10)
        self.assertEqual(record["candidates"], [str(output / "audio.wav")])
        info = sf.info(str(output / "audio.wav"))
        single = 24000 + 0
        self.assertEqual(info.frames, 3 * single + 2 * round(0.3 * 48000) + (0 + 0 + 0))
        self.assertAlmostEqual(record["duration"], info.frames / 48000)
        self.assertEqual(read_json(output / "generation.json")["segments"], 3)
        # The three segments share one pass of four steps.
        self.assertEqual(runtime.batches, [3])
        progress = [v for kind, v in channel.events if kind == "progress"]
        self.assertEqual([v["step"] for v in progress], list(range(1, 5)))
        self.assertEqual({v["total"] for v in progress}, {4})

    def test_long_text_samples_at_most_a_batch_of_segments_per_pass(self):
        from irodori_tts.desktop import worker

        text = ("あ" * 99 + "。") * (worker.SEGMENT_BATCH + 1)
        _output, record, runtime, channel = self.run_task(request={"text": text, "seed": 3})
        self.assertEqual(runtime.batches, [worker.SEGMENT_BATCH, 1])
        self.assertEqual(
            [r.seed for r in runtime.requests], list(range(3, 3 + len(runtime.requests)))
        )
        progress = [v for kind, v in channel.events if kind == "progress"]
        self.assertEqual([v["step"] for v in progress], list(range(1, 9)))
        self.assertEqual({v["total"] for v in progress}, {8})

    def test_the_low_vram_model_reads_one_segment_per_pass(self):
        from irodori_tts.desktop import model_files

        runtime = FakeRuntime("low")
        self.run_task(
            base_resources(low_vram="low"),
            request={"text": ("あ" * 99 + "。") * 3},
            model=model_files.LOW_VRAM,
            runtime=runtime,
        )
        self.assertEqual(runtime.batches, [1, 1, 1])

    def test_the_record_names_the_base_it_was_generated_on(self):
        _output, record, _runtime, _ = self.run_task()
        self.assertEqual(record["base"]["id"], "v5-small")
        self.assertEqual(record["base"]["revision"], "rev1")
        self.assertEqual(record["base"]["architecture"]["model_dim"], 1280)
        self.assertNotIn("checkpoint", record["base"])
        self.assertNotIn("base_revision", record)

    def test_a_variant_the_base_lacks_falls_back_to_its_standard_model(self):
        from irodori_tts.desktop import model_files

        runtime = FakeRuntime("model")
        _output, record, used, _ = self.run_task(
            base_resources(low_vram="low"), model=model_files.FAST, runtime=runtime
        )
        self.assertIs(used, runtime)
        self.assertFalse(runtime.unloaded)
        self.assertIsNone(record["model"])

    def test_an_adapter_for_another_architecture_is_refused_before_loading(self):
        from tests.test_base_models import write_checkpoint

        root = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, root, True)
        checkpoint = write_checkpoint(root / "small.safetensors", SMALL_ARCHITECTURE)
        quantized = write_checkpoint(root / "small-int8.safetensors", SMALL_ARCHITECTURE)
        adapter = root / "lora_model"
        adapter.mkdir()
        write_json(adapter / "config.json", {"model": LARGE_ARCHITECTURE, "train": {}})
        resources = base_resources(low_vram=str(quantized))
        resources["bases"]["v5-small"]["checkpoint"] = str(checkpoint)
        for model in (None, "low_vram"):
            with self.subTest(model=model):
                runtime = FakeRuntime(str(checkpoint))
                with self.assertRaises(BusinessError) as raised:
                    self.run_task(
                        resources,
                        model=model,
                        request={"lora_adapter": str(adapter)},
                        runtime=runtime,
                    )
                self.assertEqual(raised.exception.message.key, "worker.adapter_for_another_base")
                self.assertEqual(runtime.requests, [])
        # The adapter of the checkpoint's own shape generates.
        write_json(adapter / "config.json", {"model": SMALL_ARCHITECTURE, "train": {}})
        _output, record, _runtime, _ = self.run_task(
            resources, request={"lora_adapter": str(adapter)}, runtime=FakeRuntime(str(checkpoint))
        )
        self.assertEqual(record["base"]["id"], "v5-small")

    def test_a_base_that_is_not_installed_is_refused_before_loading(self):
        runtime = FakeRuntime()
        with self.assertRaises(BusinessError):
            self.run_task(base="other-base", runtime=runtime)
        self.assertEqual(runtime.requests, [])

    def test_a_pass_out_of_video_memory_is_repeated_one_segment_at_a_time(self):
        runtime = FakeRuntime()
        batch = runtime.synthesize_batch

        def tight(requests, **kwargs):
            if len(requests) > 1:
                raise torch.cuda.OutOfMemoryError("out of memory")
            return batch(requests, **kwargs)

        runtime.synthesize_batch = tight
        _output, record, _, channel = self.run_task(
            request={"text": ("あ" * 99 + "。") * 2, "seed": 7}, runtime=runtime
        )
        self.assertEqual(runtime.batches, [1, 1])
        self.assertEqual([r.seed for r in runtime.requests], [7, 8])
        progress = [v for kind, v in channel.events if kind == "progress"]
        self.assertEqual(progress[-1], {"step": 8, "total": 8})

    def test_a_random_first_seed_leads_the_following_ones(self):
        with patch("secrets.randbits", return_value=1000):
            _output, record, runtime, _ = self.run_task(
                request={"text": "あ" * 99 + "。" + "い" * 99 + "。", "seed": None}
            )
        self.assertEqual(record["seed"], 1000)
        self.assertEqual([r.seed for r in runtime.requests], [1000, 1001])

    def test_stopping_between_segments_leaves_no_audio(self):
        from irodori_tts.task_control import TaskCancelled

        channel = FakeChannel()
        # Five segments make two passes of four steps; the stop comes in the second.
        channel.stop_after = 5
        output = None
        with self.assertRaises(TaskCancelled):
            self.run_task(request={"text": ("あ" * 99 + "。") * 5, "num_steps": 4}, channel=channel)
        for path in Path(tempfile.gettempdir()).glob("tmp*/generations/g1/audio*.wav"):
            self.fail(f"left {path}")
        self.assertIsNone(output)

    def test_a_stop_leaves_no_audio(self):
        channel = FakeChannel()
        channel.stop_after = 3
        from irodori_tts.task_control import TaskCancelled

        with self.assertRaises(TaskCancelled):
            self.run_task(request={"num_candidates": 2}, channel=channel)


class LowVramTests(unittest.TestCase):
    def test_the_setting_reloads_the_runtime_on_the_chosen_model(self):
        from irodori_tts.desktop import model_files, worker

        root = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, root, True)
        loaded = FakeRuntime("low")
        old = FakeRuntime()
        payload = {
            "kind": "generate",
            "model": model_files.LOW_VRAM,
            "base": "v5-small",
            "output": str(root / "out"),
            "request": {"text": "こんにちは", "num_steps": 1, "seed": 1},
        }
        channel = MagicMock(stopped=lambda: False)
        resources = base_resources(low_vram="low")
        with (
            patch(
                "irodori_tts.inference_runtime.InferenceRuntime.from_key", return_value=loaded
            ) as load,
            patch(
                "irodori_tts.inference_runtime.save_wav", side_effect=lambda p, *_: Path(p).touch()
            ),
            patch("torch.cuda.is_bf16_supported", return_value=True),
        ):
            held = worker.SpeechModel(old)
            worker.synthesize(payload, channel, resources, held)
            self.assertIs(held.runtime, loaded)
            self.assertTrue(old.unloaded)
            self.assertEqual(load.call_args.args[0].checkpoint, "low")
            # The same choice keeps the loaded model.
            worker.synthesize(payload, channel, resources, held)
            self.assertIs(held.runtime, loaded)
            self.assertEqual(load.call_count, 1)

    def test_generating_refuses_a_model_without_the_watermark(self):
        from irodori_tts.desktop import worker

        broken = FakeRuntime()
        broken.watermarker.ready = False
        payload = {
            "kind": "generate",
            "output": "unused",
            "base": "v5-small",
            "watermark": True,
            "request": {"text": "a"},
        }
        with (
            patch("irodori_tts.inference_runtime.InferenceRuntime.from_key", return_value=broken),
            patch("torch.cuda.is_bf16_supported", return_value=True),
            self.assertRaises(BusinessError),
        ):
            worker.synthesize(payload, MagicMock(), base_resources(), worker.SpeechModel())
        self.assertTrue(broken.unloaded)

    def test_generating_without_the_watermark_never_loads_silentcipher(self):
        from irodori_tts import inference_runtime
        from irodori_tts.desktop import worker

        original = inference_runtime.SilentCipherWatermarker
        built = []

        def load(_key):
            built.append(inference_runtime.SilentCipherWatermarker)
            runtime = FakeRuntime()
            runtime.watermarker = inference_runtime.SilentCipherWatermarker(device="cuda")
            return runtime

        with tempfile.TemporaryDirectory() as directory:
            payload = {
                "kind": "generate",
                "output": str(Path(directory) / "out"),
                "base": "v5-small",
                "request": {"text": "a", "num_steps": 1},
            }
            with (
                patch.object(inference_runtime.InferenceRuntime, "from_key", side_effect=load),
                patch("torch.cuda.is_bf16_supported", return_value=True),
            ):
                held = worker.SpeechModel()
                record = worker.synthesize(payload, FakeChannel(), base_resources(), held)
        self.assertIs(built[0], worker.NoWatermark)
        self.assertFalse(held.runtime.watermarker.ready)
        self.assertFalse(record["watermark"])
        self.assertIs(inference_runtime.SilentCipherWatermarker, original)

    def test_switching_the_watermark_reloads_the_model(self):
        from irodori_tts.desktop import worker

        old = FakeRuntime()
        loaded = FakeRuntime()
        payload = {
            "kind": "generate",
            "output": "unused",
            "base": "v5-small",
            "watermark": True,
            "request": {"text": "a"},
        }
        with (
            patch(
                "irodori_tts.inference_runtime.InferenceRuntime.from_key", return_value=loaded
            ) as load,
            patch("torch.cuda.is_bf16_supported", return_value=True),
            patch.object(worker, "split_text", side_effect=RuntimeError("loaded")),
            self.assertRaisesRegex(RuntimeError, "loaded"),
        ):
            worker.synthesize(payload, MagicMock(), base_resources(), worker.SpeechModel(old))
        self.assertTrue(old.unloaded)
        self.assertEqual(load.call_count, 1)
        self.assertTrue(loaded.watermark)


class WatermarkCacheTests(unittest.TestCase):
    def test_main_points_at_the_pinned_revision_without_a_network(self):
        from irodori_tts.desktop.resources import WATERMARK_REVISION, pin_watermark_revision

        with tempfile.TemporaryDirectory() as base, patch.dict(os.environ, {"HF_HOME": base}):
            ref = Path(base) / "hub/models--sony--silentcipher/refs/main"
            pin_watermark_revision()
            self.assertEqual(ref.read_text("utf-8"), WATERMARK_REVISION)
            ref.write_text("a newer revision", "utf-8")
            pin_watermark_revision()
            self.assertEqual(ref.read_text("utf-8"), WATERMARK_REVISION)


if __name__ == "__main__":
    from tests.run import guarded_main

    raise SystemExit(guarded_main(lambda: unittest.main()))


class StoredPathTests(unittest.TestCase):
    def test_a_snapshot_link_is_stored_by_its_own_path_not_its_blob(self):
        from irodori_tts.desktop.resources import manifest_file, stored_path

        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        cache = Path(temporary.name) / "hf"
        blob = cache / "hub/models--org--name/blobs/0123abcd"
        snapshot = cache / "hub/models--org--name/snapshots/rev/model.safetensors"
        blob.parent.mkdir(parents=True)
        snapshot.parent.mkdir(parents=True)
        blob.write_bytes(b"weights")
        try:
            snapshot.symlink_to(blob)
        except OSError:
            self.skipTest("symbolic links are not available")
        with patch.dict(os.environ, {"HF_HOME": str(cache)}):
            stored = stored_path(snapshot)
            self.assertEqual(stored, "hub/models--org--name/snapshots/rev/model.safetensors")
            self.assertEqual(manifest_file(stored), snapshot)
