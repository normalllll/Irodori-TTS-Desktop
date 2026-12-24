"""A damaged project.json or run.json costs the project or the run it belongs to, nothing else."""

from __future__ import annotations

import copy
import json
import shutil
import wave
from pathlib import Path

from irodori_tts.desktop.recovery import recover_records
from irodori_tts.desktop.storage import AppStore, create_project, load_project, write_json
from tests.test_project_upgrade import old_project
from tests.test_server import ServerCase

VALUES = (None, 0, "x", [1], {"x": 1})
REFUSED = {"storage.project_damaged", "storage.unsupported_project_format_open_it_with_a"}


def recording(root: Path) -> dict:
    path = root / "recordings/a.wav"
    with wave.open(str(path), "wb") as stream:
        stream.setparams((1, 2, 16000, 0, "NONE", ""))
        stream.writeframes(b"\x01\x10" * 16000)
    return {
        "id": "a",
        "file_name": "a.wav",
        "path": "recordings/a.wav",
        "source": "C:/a.wav",
        "text": "こんにちは。",
        "style_captions": ["明るく"],
        "included": True,
        "duration": 1.0,
        "error": None,
        "sha256": "0" * 64,
        "stat": [1, 2],
        "segment": {"file": "a.wav", "start": 0.0, "end": 1.0, "sha256": "0" * 64},
        "asr": {"backend": "qwen3-asr", "check_text": "こんにちわ", "needs_review": True},
        "transcribing": {"task": "earlier", "new": False},
        "edited": False,
    }


def damages(value, path=()):
    """(place, copy of value damaged there) for every field at any depth."""
    children = value.items() if isinstance(value, dict) else enumerate(value)
    for key, child in list(children):
        place = (*path, key)
        for replacement in VALUES:
            yield place, replacement
        yield place, KeyError
        if isinstance(child, (dict, list)):
            yield from damages(child, place)


def damaged_at(value, place, replacement):
    result = copy.deepcopy(value)
    target = result
    for key in place[:-1]:
        target = target[key]
    if replacement is KeyError:
        del target[place[-1]]
    else:
        target[place[-1]] = replacement
    return result


class DamagedFileTests(ServerCase):
    def setUp(self):
        super().setUp()
        self.sound = create_project(self.root / "projects", "Sound")
        self.state.store.register(self.sound)
        self.project = create_project(self.root / "projects", "Damaged")
        project = load_project(self.project)
        project["voice_captions"] = ["落ち着いた声"]
        project["materials"] = [recording(self.project)]
        project["initialization"] = {
            "id": "i",
            "status": "running",
            "revision": 0,
            "fingerprint": "f",
            "checksums": {},
        }
        write_json(self.project / "project.json", project)
        self.state.store.register(self.project)
        self.content = project
        self.run_file = self.project / "runs/first/run.json"
        self.run = {
            "id": "r",
            "name": "first",
            "created": "2026-10-01T00:00:00+00:00",
            "status": "running",
            "step": 100,
            "config": {"train": {"max_steps": 200}, "model": {}},
            "checkpoint": "runs/first/checkpoints/checkpoint_0000100",
            "initialization_id": "i",
            "revision": 0,
            "registered": True,
            "preview": None,
        }

    def look(self):
        """Everything that reads projects without being asked for one; any exception fails the
        test. Returns the damaged project's entry among the unreadable ones."""
        recover_records(self.state.store)
        answers = [self.get("/v1/projects"), self.get("/v1/lora-models")]
        for root in (self.sound, self.project):
            for listed, project in list(self.state.store.projects()):
                if listed == root.resolve():
                    url = f"/v1/projects/{project['id']}"
                    answers += [
                        self.get(url),
                        self.get(f"{url}/runs"),
                        self.get(f"{url}/material-issues"),
                    ]
        self.assertEqual({answer.status_code for answer in answers}, {200})
        listing = answers[0].json()
        self.assertIn("Sound", [item["name"] for item in listing["projects"]])
        unreadable = [item for item in listing["unavailable"] if item["reason"] == "unreadable"]
        self.assertEqual(len(listing["projects"]) + len(unreadable), 2)
        return unreadable[0] if unreadable else None

    def test_any_damage_to_a_project_file_leaves_the_others_usable(self):
        found = {}
        for place, replacement in damages(self.content):
            with self.subTest(place=place, replacement=replacement):
                write_json(
                    self.project / "project.json", damaged_at(self.content, place, replacement)
                )
                if entry := self.look():
                    self.assertIn(entry["error"]["key"], REFUSED)
                    found.setdefault(place, []).append(replacement)
        for place in (("materials",), ("materials", 0), ("materials", 0, "path"), ("id",)):
            self.assertIn(None, found[place])

    def test_a_project_file_that_is_no_project_is_shown_with_the_reason(self):
        path = self.project / "project.json"
        for content in ("[]", "[1]", "null", "1", "{bad", "", "{}", '"x"'):
            with self.subTest(content=content):
                path.write_text(content, encoding="utf-8")
                self.assertIn(self.look()["error"]["key"], REFUSED)

    def test_the_app_starts_with_a_damaged_project(self):
        content = {**self.content, "materials": [{**self.content["materials"][0], "path": None}]}
        write_json(self.project / "project.json", content)
        store = AppStore(self.root)
        recover_records(store)
        self.assertEqual([project["name"] for _root, project in store.projects()], ["Sound"])
        (entry,) = store.unavailable_projects()
        self.assertEqual(entry["error"].params["place"].value, "materials[0].path")

    def test_a_damaged_project_of_an_earlier_version_is_not_upgraded(self):
        old = old_project(self.root / "projects/Old")
        self.state.store.settings["projects"].append(self.state.store.portable(old))
        content = json.loads((old / "project.json").read_text("utf-8"))
        for change in ({"materials": None}, {"materials": [1]}, {"id": 5}, {"revision": "x"}):
            with self.subTest(change=change):
                write_json(old / "project.json", {**content, **change})
                before = (old / "project.json").read_bytes()
                listing = self.get("/v1/projects").json()
                (entry,) = listing["unavailable"]
                self.assertEqual(entry["error"]["key"], "storage.project_damaged")
                self.assertEqual((old / "project.json").read_bytes(), before)
                self.assertTrue((old / "source").is_dir())

    def test_a_damaged_project_can_be_looked_for_elsewhere(self):
        moved = self.root / "elsewhere"
        shutil.move(self.project, moved)
        (missing,) = self.get("/v1/projects").json()["unavailable"]
        body = {"location": missing["location"], "folder": str(moved)}
        for content in ("{bad", "[]", '{"format_version": 2, "id": 1}'):
            with self.subTest(content=content):
                (moved / "project.json").write_text(content, encoding="utf-8")
                answer = self.post("/v1/projects/unavailable/relocate", body)
                self.assertEqual(answer.status_code, 400)
                self.assertEqual(answer.json()["error"]["key"], "storage.project_damaged")
        # The entry is still there to be pointed somewhere else.
        self.assertEqual(self.get("/v1/projects").json()["unavailable"], [missing])

    def test_any_damage_to_a_run_leaves_the_project_usable(self):
        for place, replacement in damages(self.run):
            with self.subTest(place=place, replacement=replacement):
                write_json(self.run_file, damaged_at(self.run, place, replacement))
                self.assertIsNone(self.look())
        for content in ("[]", "null", "{bad"):
            self.run_file.write_text(content, encoding="utf-8")
            self.assertIsNone(self.look())
