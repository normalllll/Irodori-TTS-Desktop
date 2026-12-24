"""Projects written by earlier versions, brought to the current folder layout."""

from __future__ import annotations

import hashlib
import json
import os
import shutil
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch

import numpy as np
import soundfile as sf

from irodori_tts.desktop import INITIALIZATION_RULES_VERSION, PROJECT_VERSION, storage
from irodori_tts.desktop.exports import export_project, import_project
from irodori_tts.desktop.latent_cache import LatentCache
from irodori_tts.desktop.materials import project_peaks, remember_peaks
from irodori_tts.desktop.messages import BusinessError
from irodori_tts.desktop.project_upgrade import BACKUP, PLAN, moved_recording, upgrade_project
from irodori_tts.desktop.resources import CODEC_REVISION
from irodori_tts.desktop.storage import (
    AppStore,
    digest,
    load_project,
    project_lock,
    read_json,
    reconcile_sources,
    write_json,
)
from irodori_tts.desktop.training import latest_checkpoint, validate_initialization

NAMES = ["千世/001.wav", "昔/001.wav", "a?b.wav", "CON.flac", "missing.wav", "take 1.5"]


def old_project(root: Path, *, name="千世", project_id="p" * 32) -> Path:
    """A project as version 1 kept it: recordings by ID, a completed preprocessing, a run with
    a checkpoint, a sample and the caches."""
    for folder in ("source", "runs/first/checkpoints/checkpoint_0000100", "temp/cache"):
        (root / folder).mkdir(parents=True)
    materials = []
    for index, file_name in enumerate(NAMES):
        suffix = Path(file_name).suffix if file_name != "take 1.5" else ".ogg"
        item_id = f"{index:032x}"
        path = root / f"source/{item_id}{suffix}"
        tone = 0.3 * np.sin(np.arange(24000) * (index + 1) / 50)
        sf.write(path, tone.astype("float32"), 24000)
        status = path.stat()
        materials.append(
            {
                "id": item_id,
                "file_name": file_name,
                "path": f"source/{path.name}",
                "source": f"D:/recordings/{file_name}",
                "text": f"{index}番",
                "style_captions": [],
                "included": True,
                "duration": 1.0,
                "error": "",
                "sha256": digest(path),
                "stat": [status.st_size, status.st_mtime_ns],
            }
        )
        if file_name == "missing.wav":
            path.unlink()
    initialized = root / "initialized"
    latents = root / "temp/cache/latents" / CODEC_REVISION
    for folder in (initialized / "latents", latents):
        folder.mkdir(parents=True)
    rows = []
    for item in materials:
        latent = initialized / f"latents/{item['id']}.pt"
        latent.write_bytes(f"latent of {item['id']}".encode())
        (latents / f"{item['sha256']}.pt").hardlink_to(latent)
        rows.append({"text": item["text"], "latent_path": f"latents/{latent.name}"})
        rows[-1]["num_frames"] = 25
    (initialized / "manifest.jsonl").write_text("\n".join(map(json.dumps, rows)), encoding="utf-8")
    record = {
        "id": "i" * 32,
        "revision": 1,
        "status": "completed",
        "codec_revision": CODEC_REVISION,
        "rules_version": INITIALIZATION_RULES_VERSION,
        "count": len(rows),
        "checksums": {
            path.relative_to(initialized).as_posix(): digest(path)
            for path in initialized.rglob("*")
            if path.is_file()
        },
    }
    write_json(initialized / "initialization.json", record)
    project = {
        "format_version": 1,
        "id": project_id,
        "name": name,
        "created": "2026-10-01T00:00:00+00:00",
        "revision": 1,
        "voice_captions": [],
        "materials": materials,
        "initialization": record,
    }
    write_json(root / "project.json", project)
    run = root / "runs/first"
    checkpoint = run / "checkpoints/checkpoint_0000100"
    files = {}
    for file_name in ("adapter_config.json", "adapter_model.safetensors", "trainer_state.pt"):
        (checkpoint / file_name).write_text(file_name)
        files[file_name] = len(file_name)
    write_json(checkpoint / "complete.json", {"step": 100, "files": files})
    write_json(
        run / "run.json",
        {
            "id": "r" * 32,
            "name": "first",
            "status": "stopped",
            "step": 100,
            "created": "2026-10-01T00:00:00+00:00",
            "config": {"train": {"max_steps": 200}},
            "checkpoint": "runs/first/checkpoints/checkpoint_0000100",
        },
    )
    write_json(root / "temp/cache/peaks.json", {materials[0]["id"]: {"sha256": "x", "peaks": "y"}})
    return root


def tree(root: Path) -> dict[str, str]:
    """{path: content checksum}; the index of the latents counts by its lines."""
    found = {}
    for path in root.rglob("*"):
        if path.is_file() and path.name != ".project.lock":
            data = path.read_bytes()
            if path.name == "index.txt":
                data = b"\n".join(sorted(filter(None, data.split(b"\n"))))
            found[path.relative_to(root).as_posix()] = hashlib.sha256(data).hexdigest()
    return found


class ProjectUpgradeTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.base = Path(self.temp.name)
        self.root = old_project(self.base / "data/projects/千世")

    def tearDown(self):
        self.temp.cleanup()

    def test_every_file_is_in_its_new_place_and_unchanged(self):
        before = read_json(self.root / "project.json")
        original = (self.root / "project.json").read_bytes()
        upgrade_project(self.root)
        project = load_project(self.root)
        self.assertEqual(project["format_version"], PROJECT_VERSION)
        self.assertEqual(
            [item["path"] for item in project["materials"]],
            [
                "recordings/001.wav",
                "recordings/001 2.wav",
                "recordings/ab.wav",
                "recordings/_CON.flac",
                "recordings/missing.wav",
                "recordings/take 1.5.ogg",
            ],
        )
        for item, old in zip(project["materials"], before["materials"], strict=True):
            self.assertEqual({**item, "path": ""}, {**old, "path": ""})
            path = self.root / item["path"]
            if item["file_name"] == "missing.wav":
                self.assertFalse(path.exists())
                continue
            self.assertEqual(digest(path), old["sha256"])
            # Its audio is not read again: it is known by size and time.
            self.assertEqual([path.stat().st_size, path.stat().st_mtime_ns], old["stat"])
        self.assertEqual((self.root / BACKUP).read_bytes(), original)
        for gone in ("source", "initialized", "temp/cache", PLAN):
            self.assertFalse((self.root / gone).exists(), gone)
        self.assertTrue((self.root / "cache/peaks.json").is_file())

    def test_training_data_checkpoints_and_cached_latents_stay_usable(self):
        checkpoint = latest_checkpoint(self.root / "runs/first")
        run = (self.root / "runs/first/run.json").read_bytes()
        upgrade_project(self.root)
        self.assertEqual(validate_initialization(self.root)["id"], "i" * 32)
        self.assertEqual(latest_checkpoint(self.root / "runs/first"), checkpoint)
        self.assertEqual((self.root / "runs/first/run.json").read_bytes(), run)
        cache = LatentCache(self.root, CODEC_REVISION)
        for item in load_project(self.root)["materials"]:
            latent = cache.find(item["sha256"])
            self.assertEqual(latent.read_bytes(), f"latent of {item['id']}".encode())
            self.assertEqual((len(latent.parent.name), len(latent.stem)), (16, 16))

    def test_doing_it_again_changes_nothing(self):
        upgrade_project(self.root)
        first = tree(self.root)
        upgrade_project(self.root)
        self.assertEqual(tree(self.root), first)

    def test_it_carries_on_from_wherever_it_was_interrupted(self):
        whole = self.base / "whole"
        shutil.copytree(self.root, whole)
        upgrade_project(whole)
        expected = tree(whole)
        recordings = {digest(path) for path in (self.root / "source").iterdir()}
        operations = {name: getattr(Path, name) for name in ("rename", "replace", "unlink")}

        class Killed(BaseException):
            pass

        for error in (PermissionError(13, "in use", "001.wav"), Killed()):
            step = 0
            while True:
                copy = self.base / f"copy-{type(error).__name__}-{step}"
                shutil.copytree(self.root, copy)
                left = step

                def interrupted(name, error=error):
                    def run(path, *args, **options):
                        nonlocal left
                        if left == 0:
                            raise error
                        left -= 1
                        return operations[name](path, *args, **options)

                    return run

                stopped = None
                with patch.multiple(Path, **{name: interrupted(name) for name in operations}):
                    try:
                        upgrade_project(copy)
                    except (BusinessError, Killed) as exc:
                        stopped = exc
                found = {digest(p) for p in copy.rglob("*") if p.suffix in {".wav", ".flac"}}
                found |= {digest(p) for p in copy.rglob("*.ogg")}
                self.assertEqual(found, recordings, step)
                upgrade_project(copy)
                result = tree(copy)
                for name in [n for n in result if n.endswith(".tmp")]:
                    result.pop(name)
                result.pop(PLAN, None)
                self.assertEqual(result, expected, step)
                shutil.rmtree(copy)
                if stopped is None and left > 0:
                    break
                step += 1
            self.assertGreater(step, 15)

    def test_emptying_temp_between_two_attempts_loses_no_recording(self):
        rename = Path.rename
        left = 3

        def held(path, target):
            nonlocal left
            if left == 0:
                raise PermissionError(13, "in use", str(path))
            left -= 1
            return rename(path, target)

        before = [
            (i["text"], i["sha256"]) for i in read_json(self.root / "project.json")["materials"]
        ]
        with patch.object(Path, "rename", held), self.assertRaises(BusinessError):
            upgrade_project(self.root)
        shutil.rmtree(self.root / "temp")
        upgrade_project(self.root)
        items = load_project(self.root)["materials"]
        self.assertEqual([(i["text"], i["sha256"]) for i in items], before)
        for item in items:
            if item["file_name"] != "missing.wav":
                self.assertEqual(digest(self.root / item["path"]), item["sha256"])
        self.assertFalse((self.root / PLAN).exists())

    @unittest.skipUnless(os.name == "nt", "elsewhere a read-only file can be replaced")
    def test_a_read_only_project_file_is_named_before_anything_moves(self):
        path = self.root / "project.json"
        before = tree(self.root)
        path.chmod(0o444)
        with self.assertRaises(BusinessError) as refused:
            upgrade_project(self.root)
        self.assertEqual(refused.exception.message.key, "storage.project_file_read_only")
        self.assertIn("project.json", str(refused.exception))
        self.assertEqual(tree(self.root), before)
        path.chmod(0o666)
        upgrade_project(self.root)
        self.assertEqual(load_project(self.root)["format_version"], PROJECT_VERSION)

    def test_a_project_file_in_use_is_named_and_not_its_new_copy(self):
        replace = os.replace

        def held(source, target):
            if Path(target).name == "project.json":
                raise PermissionError(13, "in use", str(source))
            replace(source, target)

        with patch.object(storage.os, "replace", held), self.assertRaises(BusinessError) as failed:
            upgrade_project(self.root)
        self.assertEqual(failed.exception.message.params["file"].value, "project.json")

    def test_a_file_that_took_a_planned_name_is_left_alone(self):
        with patch("irodori_tts.desktop.project_upgrade._move_recordings", side_effect=OSError):
            with self.assertRaises(BusinessError):
                upgrade_project(self.root)
        (self.root / "recordings/001.wav").write_bytes(b"someone else's")
        upgrade_project(self.root)
        first = load_project(self.root)["materials"][0]
        self.assertEqual(first["path"], "recordings/001 3.wav")
        self.assertEqual(digest(self.root / first["path"]), first["sha256"])
        self.assertEqual((self.root / "recordings/001.wav").read_bytes(), b"someone else's")

    def test_files_the_project_does_not_know_stay(self):
        (self.root / "source/notes.txt").write_text("mine")
        upgrade_project(self.root)
        self.assertEqual((self.root / "source/notes.txt").read_text(), "mine")

    def test_old_paths_in_records_still_find_the_recording(self):
        store = AppStore(self.base / "data")
        store.register(self.root)
        old = self.root / f"source/{0:032x}.wav"
        self.assertEqual(moved_recording(old), self.root / "recordings/001.wav")
        self.assertEqual(store.locate(old), self.root / "recordings/001.wav")
        self.assertEqual(
            store.locate(f"projects/千世/source/{0:032x}.wav"), self.root / "recordings/001.wav"
        )
        self.assertIsNone(store.locate(self.root / "source/unknown.wav"))

    def test_the_outline_cache_is_drawn_again_for_changed_audio_only(self):
        project = load_project_after(self.root)
        reconcile_sources(self.root, project)
        remember_peaks(self.root, project, project["materials"])
        self.assertTrue(project_peaks(self.root, project)[project["materials"][0]["id"]])


def load_project_after(root: Path) -> dict:
    upgrade_project(root)
    return load_project(root)


class StoreUpgradeTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.data = Path(self.temp.name) / "data"
        self.first = old_project(self.data / "projects/first", name="first", project_id="1" * 32)
        self.second = old_project(self.data / "projects/second", name="second", project_id="2" * 32)
        write_json(self.data / "settings.json", {"projects": ["projects/first", "projects/second"]})
        self.store = AppStore(self.data)

    def tearDown(self):
        self.temp.cleanup()

    def names(self):
        return [project["name"] for _root, project in self.store.projects()]

    def version(self, root):
        return json.loads((root / "project.json").read_text("utf-8"))["format_version"]

    def test_listed_projects_are_upgraded_when_first_read(self):
        self.assertEqual(self.names(), ["first", "second"])
        self.assertEqual((self.version(self.first), self.version(self.second)), (2, 2))
        self.assertEqual(self.store.unavailable_projects(), [])

    def test_one_that_fails_says_why_and_stops_no_other(self):
        rename = Path.rename

        def held(path, target):
            if path.is_relative_to(self.first):
                raise PermissionError(13, "in use", str(path))
            return rename(path, target)

        with patch.object(Path, "rename", held):
            self.assertEqual(self.names(), ["second"])
            [entry] = self.store.unavailable_projects()
        self.assertEqual((entry["reason"], entry["name"]), ("unreadable", "first"))
        self.assertEqual(entry["error"].key, "storage.project_upgrade_failed")
        # It is tried again a little later, and carries on.
        with patch.object(storage, "UPGRADE_RETRY_SECONDS", 0):
            self.assertEqual(self.names(), ["first", "second"])

    def test_a_project_in_use_waits(self):
        with project_lock(self.first):
            self.assertEqual(self.names(), ["second"])
        self.assertEqual(self.version(self.first), 1)
        self.store.upgrade_errors.clear()
        self.store.busy_projects = lambda: {str(self.first)}
        self.assertEqual(self.names(), ["second"])
        self.assertEqual(self.version(self.first), 1)
        self.assertTrue((self.first / "source").is_dir())
        self.store.upgrade_errors.clear()
        self.store.busy_projects = set
        self.assertEqual(self.names(), ["first", "second"])

    def test_a_project_of_a_later_version_is_not_touched(self):
        project = read_json(self.first / "project.json")
        write_json(self.first / "project.json", {**project, "format_version": PROJECT_VERSION + 1})
        before = tree(self.first)
        self.assertEqual(self.names(), ["second"])
        [entry] = self.store.unavailable_projects()
        self.assertEqual(entry["error"].key, "storage.unsupported_project_format_open_it_with_a")
        self.assertEqual(tree(self.first), before)

    def test_a_package_of_an_earlier_version_can_be_imported_and_exported_again(self):
        package = Path(self.temp.name) / "old.zip"
        with zipfile.ZipFile(package, "w") as archive:
            for path in self.first.rglob("*"):
                relative = path.relative_to(self.first)
                if path.is_file() and relative.parts[0] not in {"temp", ".project.lock"}:
                    archive.write(path, relative.as_posix())
            archive.writestr("package.json", json.dumps({"kind": "project", "format_version": 1}))
        root = import_project(package, self.data / "projects")
        self.store.register(root)
        self.assertEqual(validate_initialization(root)["id"], "i" * 32)
        again = Path(self.temp.name) / "new.zip"
        export_project(root, again)
        with zipfile.ZipFile(again) as archive:
            names = archive.namelist()
        self.assertIn("recordings/001 2.wav", names)
        self.assertFalse([n for n in names if n.split("/")[0] in {"cache", "temp", BACKUP}])
        copy = import_project(again, self.data / "projects", taken_projects={"1" * 32})
        recordings = [
            {digest(p) for p in (folder / "recordings").iterdir()} for folder in (root, copy)
        ]
        self.assertEqual(*recordings)
        self.assertEqual(validate_initialization(copy)["id"], "i" * 32)


if __name__ == "__main__":
    unittest.main()
