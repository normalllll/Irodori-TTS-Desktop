"""A data folder of an earlier version, brought to the current names."""

from __future__ import annotations

import json
import os
import shutil
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from irodori_tts.desktop import data_upgrade
from irodori_tts.desktop.data_upgrade import BACKUP, STATE, upgrade_data
from irodori_tts.desktop.lora_models import imported_models
from irodori_tts.desktop.storage import AppStore

VOICE = "はなこ [v2]-20250101-120000"
OTHER = "rin-20250102-120000"


def write(path: Path, value) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(value, ensure_ascii=False), encoding="utf-8")


def read(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def old_data(root: Path) -> None:
    write(
        root / "settings.json",
        {
            "theme": "dark",
            "projects": ["projects/voices"],
            "voice_groups": {"groups": [{"id": "g", "name": "Friends"}], "members": {VOICE: "g"}},
        },
    )
    write(root / "inference_settings.json", {"voice_caption": "低い声", "cfg_voice": 4})
    for name in (VOICE, OTHER):
        folder = root / "voices" / name
        sample = folder / "samples/s1"
        write(
            folder / "voice.json",
            {"id": name, "name": name[:3], "step": 10, "preview": "samples/s1/audio.wav"},
        )
        write(folder / "inference_settings.json", {"voice_caption": "明るい声"})
        (folder / "adapter_model.safetensors").write_bytes(name.encode())
        write(
            sample / "generation.json",
            {"voice": name[:3], "voice_id": name, "audio": str(sample / "audio.wav")},
        )
        (sample / "audio.wav").write_bytes(b"RIFF")
    write(
        root / "generations/a/generation.json",
        {
            "created": "2025-01-03",
            "voice": "はなこ",
            "voice_id": VOICE,
            "audio": "audio.wav",
            "request": {
                "text": "voices/が好き。",
                "voice_caption": None,
                "cfg_scale_voice": 3.0,
                "lora_adapter": str(root / "voices" / VOICE),
            },
        },
    )
    write(
        root / "generations/b/generation.json",
        {"created": "2025-01-02", "voice": "", "voice_id": None, "request": {"text": "はい"}},
    )
    # The oldest records have no ID at all.
    write(
        root / "generations/c/generation.json",
        {"created": "2025-01-01", "voice": "gone", "request": {"text": "a", "lora_adapter": "x"}},
    )
    write(root / "tasks/t/task.json", {"id": "t", "voice_id": VOICE, "status": "completed"})
    write(root / "tasks/t/request.json", {"kind": "generate", "voice": "は", "voice_id": VOICE})


def tree(root: Path) -> dict:
    return {
        path.relative_to(root).as_posix(): path.read_bytes()
        for path in sorted(root.rglob("*"))
        if path.is_file()
    }


class DataUpgradeTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(tempfile.mkdtemp()).resolve()
        self.addCleanup(shutil.rmtree, self.root, True)
        old_data(self.root)
        self.before = tree(self.root)

    def check(self):
        """Everything is there under the current names, and nothing under the old ones."""
        root = self.root
        self.assertFalse((root / "voices").exists())
        self.assertEqual(read(root / STATE), {"version": 2})
        store = AppStore(root)
        self.assertEqual(store.settings["theme"], "dark")
        self.assertEqual(store.settings["projects"], ["projects/voices"])
        self.assertEqual(
            store.settings["model_groups"],
            {"groups": [{"id": "g", "name": "Friends"}], "members": {VOICE: "g"}},
        )
        models = imported_models(store)
        self.assertEqual(set(models), {VOICE, OTHER})
        for name, model in models.items():
            folder = root / "lora_models" / name
            self.assertEqual((model["name"], model["step"]), (name[:3], 10))
            self.assertTrue(Path(model["preview"]).is_file())
            self.assertEqual((folder / "adapter_model.safetensors").read_bytes(), name.encode())
            self.assertFalse((folder / "voice.json").exists())
            sample = read(folder / "samples/s1/generation.json")
            self.assertEqual((sample["lora_model"], sample["lora_model_id"]), (name[:3], name))
            self.assertTrue(Path(sample["audio"]).is_file())
            self.assertEqual(
                read(folder / "inference_settings.json"), {"voice_caption": "明るい声"}
            )
        records = store.history()
        self.assertEqual(
            [(r["id"], r["lora_model"], r.get("lora_model_id")) for r in records],
            [("a", "はなこ", VOICE), ("b", "", None), ("c", "gone", None)],
        )
        request = records[0]["request"]
        self.assertTrue(Path(request["lora_adapter"]).is_dir())
        # The user's text and the settings of the voice caption keep what they say.
        self.assertEqual(request["text"], "voices/が好き。")
        self.assertEqual(request["cfg_scale_voice"], 3.0)
        self.assertEqual(
            read(root / "inference_settings.json"), {"voice_caption": "低い声", "cfg_voice": 4}
        )
        for name in ("task", "request"):
            self.assertEqual(read(root / f"tasks/t/{name}.json")["lora_model_id"], VOICE)
        for path in root.rglob("*.json"):
            if BACKUP not in path.parts:
                self.assertNotIn('"voice_id"', path.read_text(encoding="utf-8"), path)

    def check_backup(self):
        """The backup holds each rewritten file as it was."""
        backup = tree(self.root / BACKUP)
        self.assertEqual(backup, {name: self.before[name] for name in backup})
        self.assertIn("settings.json", backup)
        self.assertIn(f"voices/{VOICE}/voice.json", backup)
        self.assertIn("generations/a/generation.json", backup)

    def test_everything_is_kept_under_the_current_names(self):
        self.assertEqual(upgrade_data(self.root), 0)
        self.check()
        self.check_backup()

    def test_another_start_changes_nothing(self):
        upgrade_data(self.root)
        after = tree(self.root)
        self.assertEqual(upgrade_data(self.root), 0)
        (self.root / STATE).unlink()
        self.assertEqual(upgrade_data(self.root), 0)
        self.assertEqual(tree(self.root), after)

    def test_an_upgrade_stopped_at_any_step_goes_on_at_the_next_start(self):
        class Stopped(BaseException):
            pass

        names = ("write_json", "_backup")
        step = 0
        while True:
            shutil.rmtree(self.root)
            self.root.mkdir()
            old_data(self.root)
            left = step

            def stopping(action):
                def run(*args, **kwargs):
                    nonlocal left
                    if left == 0:
                        raise Stopped
                    left -= 1
                    return action(*args, **kwargs)

                return run

            patches = [
                patch.object(data_upgrade, name, stopping(getattr(data_upgrade, name)))
                for name in names
            ]
            patches.append(patch.object(data_upgrade.os, "rename", stopping(os.rename)))
            for each in patches:
                each.start()
            try:
                upgrade_data(self.root)
                finished = True
            except Stopped:
                finished = False
            finally:
                for each in patches:
                    each.stop()
            with self.subTest(step=step):
                self.assertEqual(upgrade_data(self.root), 0)
                self.check()
                self.check_backup()
            if finished:
                break
            step += 1
        self.assertGreater(step, 15)

    def test_what_another_program_holds_is_tried_again_at_the_next_start(self):
        rename = os.rename

        def held(source, target):
            if Path(source).name == VOICE:
                raise PermissionError("in use")
            rename(source, target)

        with patch.object(data_upgrade.os, "rename", held):
            self.assertEqual(upgrade_data(self.root), 1)
        self.assertFalse((self.root / STATE).exists())
        self.assertEqual(set(imported_models(AppStore(self.root))), {OTHER})
        self.assertEqual(upgrade_data(self.root), 0)
        self.check()

    def test_a_file_that_cannot_be_opened_is_not_taken_for_an_empty_one(self):
        read_text = Path.read_text

        def held(path, *args, **kwargs):
            if path.name == "settings.json":
                raise PermissionError("in use")
            return read_text(path, *args, **kwargs)

        with patch.object(Path, "read_text", held):
            self.assertEqual(upgrade_data(self.root), 1)
        self.assertEqual(upgrade_data(self.root), 0)
        self.check()

    def test_a_damaged_record_stops_nothing(self):
        (self.root / "generations/b/generation.json").write_text("{", encoding="utf-8")
        (self.root / "voices" / OTHER / "voice.json").write_text("{", encoding="utf-8")
        self.assertEqual(upgrade_data(self.root), 0)
        self.assertEqual(set(imported_models(AppStore(self.root))), {VOICE})
        self.assertEqual((self.root / "lora_models" / OTHER / "lora_model.json").read_text(), "{")

    def test_an_empty_data_folder_starts_with_the_current_version(self):
        root = self.root / "new"
        self.assertEqual(upgrade_data(root), 0)
        self.assertEqual(read(root / STATE), {"version": 2})
        self.assertFalse((root / BACKUP).exists())

    def test_the_documented_way_back_restores_the_old_folder(self):
        upgrade_data(self.root)
        os.rename(self.root / "lora_models", self.root / "voices")
        shutil.copytree(self.root / BACKUP, self.root, dirs_exist_ok=True)
        (self.root / STATE).unlink()
        shutil.rmtree(self.root / BACKUP)
        after = tree(self.root)
        extra = {name for name in after if name.endswith("/lora_model.json")}
        self.assertEqual({name: after[name] for name in after if name not in extra}, self.before)


if __name__ == "__main__":
    unittest.main()
