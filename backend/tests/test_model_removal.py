"""Deleting downloaded and imported models, add-ons included."""

from __future__ import annotations

import os
import shutil
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from irodori_tts.desktop import asr, resources
from irodori_tts.desktop.base_models import IMPORTED_FOLDER, InstalledBase, delete_imported
from irodori_tts.desktop.resources import ModelSpec, remove_snapshot


def junction(link: Path, target: Path) -> None:
    """A folder link; on Windows it needs no privilege."""
    link.parent.mkdir(parents=True, exist_ok=True)
    if os.name == "nt":
        import _winapi

        _winapi.CreateJunction(str(target), str(link))
    else:
        link.symlink_to(target, target_is_directory=True)


SPEC = ModelSpec("org/model", "a" * 40, ("model.bin", "tokenizer/config.json"), 2)


class RemoveSnapshotTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.repo = Path(self.temp.name) / "hub/models--org--model"
        self.snapshot = self.repo / "snapshots" / SPEC.revision
        home = patch.object(resources, "hf_home", return_value=Path(self.temp.name))
        home.start()
        self.addCleanup(home.stop)
        (self.repo / "refs").mkdir(parents=True)
        (self.repo / "refs/main").write_text(SPEC.revision)

    def put(self, revision, name, content, link=False):
        path = self.repo / "snapshots" / revision / name
        path.parent.mkdir(parents=True, exist_ok=True)
        if link:
            blob = self.repo / "blobs" / content
            blob.parent.mkdir(exist_ok=True)
            blob.write_text(content)
            path.symlink_to(blob)
        else:
            path.write_text(content)
        return path

    def files(self):
        return sorted(
            path.relative_to(self.repo).as_posix()
            for path in self.repo.rglob("*")
            if path.is_file() and "refs" not in path.parts
        )

    def test_a_revision_of_its_own_files_goes_whole(self):
        for name in SPEC.files:
            self.put(SPEC.revision, name, name.replace("/", "-"))
        remove_snapshot(SPEC)
        self.assertFalse(self.snapshot.exists())

    def test_files_that_are_not_the_models_stay(self):
        for name in SPEC.files:
            self.put(SPEC.revision, name, name.replace("/", "-"))
        self.put(SPEC.revision, "notes.txt", "mine")
        self.put(SPEC.revision, "merged/own.bin", "mine too")
        other = self.put("b" * 40, "model.bin", "other")
        remove_snapshot(SPEC)
        self.assertEqual(
            self.files(),
            sorted(
                [
                    f"snapshots/{SPEC.revision}/merged/own.bin",
                    f"snapshots/{SPEC.revision}/notes.txt",
                    f"snapshots/{'b' * 40}/model.bin",
                ]
            ),
        )
        self.assertEqual(other.read_text(), "other")
        self.assertFalse((self.snapshot / "tokenizer").exists())

    def test_linked_files_give_their_space_back_unless_shared(self):
        try:
            os.symlink(self.repo, self.repo.parent / "probe")
        except OSError:
            self.skipTest("links are not allowed here")
        (self.repo.parent / "probe").unlink()
        self.put(SPEC.revision, "model.bin", "one", link=True)
        self.put(SPEC.revision, "tokenizer/config.json", "two", link=True)
        self.put("b" * 40, "config.json", "two", link=True)
        self.put(SPEC.revision, "notes.txt", "mine")
        remove_snapshot(SPEC)
        self.assertEqual([path.name for path in (self.repo / "blobs").iterdir()], ["two"])
        self.assertTrue((self.snapshot / "notes.txt").is_file())

    def elsewhere(self) -> tuple[Path, dict[str, bytes]]:
        """A folder outside the cache with the files of a model, and what is in it."""
        folder = Path(self.temp.name) / "elsewhere"
        for name in ("model.bin", "config.json", "model.safetensors", "tokenizer/config.json"):
            (folder / name).parent.mkdir(parents=True, exist_ok=True)
            (folder / name).write_bytes(name.encode() * 100)
        return folder, self.contents(folder)

    def contents(self, folder: Path) -> dict[str, bytes]:
        return {
            str(p.relative_to(folder)): p.read_bytes() for p in folder.rglob("*") if p.is_file()
        }

    def test_a_link_to_another_place_goes_without_what_it_leads_to(self):
        folder, before = self.elsewhere()
        file = self.snapshot / "model.bin"
        kinds = {
            "symbolic link": lambda: file.symlink_to(folder / "model.bin"),
            "hard link": lambda: os.link(folder / "model.bin", file),
        }
        for kind, link in kinds.items():
            # Both ways of deleting: file by file, and all at once beside another revision.
            for own in ("notes.txt", "tokenizer/config.json"):
                with self.subTest(kind, own=own):
                    shutil.rmtree(self.repo / "snapshots", ignore_errors=True)
                    self.put(SPEC.revision, "tokenizer/config.json", "{}")
                    self.put(SPEC.revision, own, "mine")
                    self.put("b" * 40, "model.bin", "other")
                    try:
                        link()
                    except OSError:
                        self.skipTest("links are not allowed here")
                    remove_snapshot(SPEC)
                    self.assertFalse(os.path.lexists(file))
                    self.assertEqual(self.contents(folder), before)

    def test_a_folder_linked_to_another_place_keeps_its_files(self):
        folder, before = self.elsewhere()
        self.put(SPEC.revision, "model.bin", "one")
        self.put(SPEC.revision, "notes.txt", "mine")
        junction(self.snapshot / "tokenizer", folder / "tokenizer")
        remove_snapshot(SPEC)
        self.assertFalse((self.snapshot / "model.bin").exists())
        self.assertEqual(self.contents(folder), before)

    def test_an_add_on_or_imported_base_linked_to_another_place_keeps_its_files(self):
        folder, before = self.elsewhere()
        root = Path(self.temp.name) / "resources"
        junction(root / "funasr/inner", folder)
        asr.remove_addon("funasr", root)
        self.assertFalse((root / "funasr").exists())
        self.assertEqual(self.contents(folder), before)
        target = root / IMPORTED_FOLDER / "imported-1"
        base = InstalledBase("imported-1", "own", "imported", None, None, target, {}, {})
        junction(target, folder)
        delete_imported(root, base)
        self.assertEqual(self.contents(folder), before)


if __name__ == "__main__":
    unittest.main()
