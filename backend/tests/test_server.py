"""The backend server: authentication, CORS, error shape, each route group, the event stream
from a fake worker, and starting the server on a free port."""

from __future__ import annotations

import base64
import http.client
import io
import json
import os
import shutil
import subprocess
import sys
import tempfile
import time
import unittest
import zipfile
from contextlib import contextmanager
from dataclasses import replace
from datetime import datetime
from pathlib import Path
from unittest.mock import Mock, patch

from fastapi.testclient import TestClient

from irodori_tts.desktop import asr, messages, model_files, storage
from irodori_tts.desktop.base_models import base_record
from irodori_tts.desktop.materials import text_replaceable
from irodori_tts.desktop.storage import (
    AppStore,
    create_project,
    load_project,
    read_json,
    save_project,
    write_json,
)
from irodori_tts.server.app import create_app
from irodori_tts.server.state import ServerState
from irodori_tts.server.tasks import TaskState
from tests.base_fixtures import install_base
from tests.processes import managed_process, run_process
from tests.test_task_manager import checkpoint

REPO = Path(__file__).resolve().parents[1]
FIXTURES = Path(__file__).resolve().parent / "fixtures"
TOKEN = "test-token"
AUTH = {"Authorization": f"Bearer {TOKEN}"}
DEVICE = {
    "gpu": {"name": "Card", "driver": "1", "total_mib": 8192, "used_mib": 0, "compute_cap": 8.9},
    "gpu_error": None,
    "torch": "2.11.0+cu128",
    "python": "3.12",
    "system": "Windows 11",
    "cpu": "CPU",
    "memory": 1,
}


@contextmanager
def patch_asr(name, **options):
    """Replace what tells which speech recognition files are missing, for the routes and for
    the list of models itself."""
    stand_in = Mock(**options)
    with patch.object(asr, name, stand_in), patch.object(asr.catalog, name, stand_in):
        yield


class ServerCase(unittest.TestCase):
    fake_worker = False
    poll = False

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name) / "data"
        device = patch("irodori_tts.server.state.device_report", return_value=DEVICE)
        device.start()
        self.addCleanup(patch.stopall)
        options = {"worker_module": "tests.fake_worker"} if self.fake_worker else {}
        self.state = ServerState(self.root, **options)
        if not self.fake_worker:
            self.launch = patch.object(self.state.tasks, "_launch").start()
            self.download_launch = patch.object(self.state.downloads, "_launch").start()
        self.client = TestClient(create_app(self.state, TOKEN, poll=self.poll))
        self.client.__enter__()
        self.addCleanup(self.client.__exit__, None, None, None)

    def get(self, path, **options):
        return self.client.get(path, headers=AUTH, **options)

    def post(self, path, body=None, **options):
        return self.client.post(
            path, json=body if body is not None else {}, headers=AUTH, **options
        )

    def payload(self, task_id=None):
        if task_id:
            lane, task = self.state.find_task(task_id)
        else:
            lane, task = self.state.running()[0]
        return read_json(lane.task_dir(task) / "request.json")

    def finish_current(self, status=TaskState.COMPLETED):
        for _lane, task in self.state.running():
            task["status"] = status


class AccessTests(ServerCase):
    def test_every_route_needs_the_token(self):
        for path in ("/v1/status", "/v1/projects", "/v1/tasks", "/v1/settings"):
            with self.subTest(path=path):
                answer = self.client.get(path)
                self.assertEqual(answer.status_code, 401)
                self.assertEqual(
                    answer.json(), {"error": {"key": "api.unauthorized", "params": {}}}
                )
                wrong = self.client.get(path, headers={"Authorization": "Bearer other"})
                self.assertEqual(wrong.status_code, 401)
        self.assertEqual(self.get("/v1/status").status_code, 200)
        self.assertEqual(self.client.get("/openapi.json").status_code, 404)

    def test_cors_preflight_allows_the_app_and_its_headers(self):
        for origin in ("http://tauri.localhost", "tauri://localhost", "http://localhost:1420"):
            with self.subTest(origin=origin):
                answer = self.client.options(
                    "/v1/projects",
                    headers={
                        "Origin": origin,
                        "Access-Control-Request-Method": "POST",
                        "Access-Control-Request-Headers": "authorization,content-type",
                    },
                )
                self.assertEqual(answer.status_code, 200)
                self.assertEqual(answer.headers["access-control-allow-origin"], origin)
                allowed = answer.headers["access-control-allow-headers"].lower()
                self.assertIn("authorization", allowed)
                self.assertIn("content-type", allowed)
        refused = self.client.options(
            "/v1/projects",
            headers={"Origin": "https://evil.example", "Access-Control-Request-Method": "GET"},
        )
        self.assertNotIn("access-control-allow-origin", refused.headers)

    def test_business_errors_carry_a_key_and_params(self):
        answer = self.post("/v1/projects", {"name": "   "})
        self.assertEqual(answer.status_code, 400)
        self.assertEqual(answer.json()["error"]["key"], "storage.enter_a_project_name")
        missing = self.get("/v1/projects/nope")
        self.assertEqual(missing.status_code, 404)
        self.assertEqual(missing.json(), {"error": {"key": "api.unknown_project", "params": {}}})
        invalid = self.post("/v1/tags/check", {"text": 5})
        self.assertEqual(invalid.status_code, 422)
        self.assertEqual(invalid.json()["error"]["key"], "api.invalid_field")
        self.assertEqual(invalid.json()["error"]["params"], {"field": "text"})

    def test_the_event_stream_refuses_a_wrong_token(self):
        from starlette.websockets import WebSocketDisconnect

        with self.assertRaises(WebSocketDisconnect) as refused:
            with self.client.websocket_connect("/events?token=nope") as socket:
                socket.receive_text()
        self.assertEqual(refused.exception.code, 4401)


class StatusAndSettingsTests(ServerCase):
    def test_status_environment_and_storage(self):
        status = self.get("/v1/status").json()
        self.assertEqual((status["ready"], status["busy"], status["task"]), (True, False, None))
        environment = self.get("/v1/environment").json()
        self.assertEqual(environment["device"]["gpu"]["name"], "Card")
        self.assertEqual(environment["device"]["cuda"], "12.8")
        self.assertEqual(environment["card_memory_gb"], 8)
        self.assertEqual(environment["data_root"], str(self.root.resolve()))
        self.assertIn("entries", self.get("/v1/storage").json())

    def test_environment_names_the_folder_that_holds_the_models(self):
        cache, elsewhere = self.root / "cache", self.root / "elsewhere"
        for home, shown in ((cache / "huggingface", cache), (elsewhere, elsewhere)):
            folders = {"IRODORI_CACHE": str(cache), "HF_HOME": str(home)}
            with self.subTest(home=home.name), patch.dict(os.environ, folders):
                self.assertEqual(self.get("/v1/environment").json()["cache_root"], str(shown))

    def test_settings_patch_keeps_other_values_and_refuses_unknown_choices(self):
        answer = self.client.patch(
            "/v1/settings", json={"theme": "dark", "watermark": True}, headers=AUTH
        )
        self.assertEqual(answer.status_code, 200)
        settings = answer.json()["settings"]
        self.assertEqual((settings["theme"], settings["watermark"]), ("dark", True))
        self.assertEqual(settings["accent"], "aqua")
        self.assertNotIn("projects", settings)
        self.assertEqual(read_json(self.root / "settings.json")["theme"], "dark")
        bad = self.client.patch("/v1/settings", json={"theme": "neon"}, headers=AUTH)
        self.assertEqual(bad.status_code, 422)

    def test_the_language_setting_sets_the_language_of_messages_and_workers(self):
        self.addCleanup(messages.set_language, messages.language())
        for language in ("en", "zh_CN"):
            answer = self.client.patch("/v1/settings", json={"language": language}, headers=AUTH)
            self.assertEqual(answer.status_code, 200)
            self.assertEqual(messages.language(), language)
            message = messages.t("tasks.preview_wait_for_task")
            self.assertEqual(messages.render(message), messages.render(message, language))
            env = self.state.tasks.worker_environment({"id": "x"}, {"kind": "generate"})
            self.assertEqual(env[messages.LANGUAGE_VARIABLE], language)

    def test_tags_dictionary_and_check(self):
        dictionary = self.get("/v1/tags/dictionary").json()
        self.assertTrue(dictionary["phrases"])
        issues = self.post("/v1/tags/check", {"text": "<angry>はい"}).json()["issues"]
        self.assertEqual(issues[0]["code"], "unknown_scope")
        self.assertEqual(issues[0]["fix"]["text"], "[angry]")

    def test_diagnostics_bundle_carries_crash_evidence_and_client_errors_are_logged(self):
        logs = self.root / "logs"
        (logs / "dumps").mkdir(parents=True)
        (logs / "crash-backend-1.log").write_text("Fatal Python error", encoding="utf-8")
        (logs / "panic-1.log").write_text("panic token=abc", encoding="utf-8")
        (logs / "dumps/app.dmp").write_bytes(b"MDMP")
        (logs / "app.log").write_text("running", encoding="utf-8")
        answer = self.post(
            "/v1/diagnostics/client-error",
            {"message": "boom", "stack": "at x", "url": "app://", "kind": "unhandled"},
        )
        self.assertEqual(answer.status_code, 200)
        entry = json.loads((logs / "client-errors.log").read_text(encoding="utf-8"))
        self.assertEqual((entry["message"], entry["kind"]), ("boom", "unhandled"))
        destination = Path(self.temp.name) / "diagnostics.zip"
        self.post("/v1/diagnostics/export", {"destination": str(destination)})
        with zipfile.ZipFile(destination) as archive:
            names = set(archive.namelist())
            self.assertIn("app-logs/crash-backend-1.log", names)
            self.assertIn("app-logs/dumps/app.dmp", names)
            self.assertNotIn("app-logs/app.log", names)
            self.assertNotIn("abc", archive.read("app-logs/panic-1.log").decode())
        self.post("/v1/diagnostics/export", {"destination": str(destination), "include_logs": True})
        with zipfile.ZipFile(destination) as archive:
            self.assertIn("app-logs/client-errors.log", archive.namelist())


class ResourceTests(ServerCase):
    def test_downloads_chain_the_tasks_they_need(self):
        listing = self.get("/v1/resources").json()
        keys = {item["key"] for item in listing["downloads"]}
        self.assertIn(model_files.SPEECH, keys)
        with (
            patch_asr("missing_addons", return_value=["qwen3-asr"]),
            patch("irodori_tts.desktop.model_files.shared_ready", return_value=False),
        ):
            answer = self.post("/v1/resources/downloads", {"keys": ["speech", "qwen3-asr"]})
        self.assertEqual(answer.status_code, 200)
        payload = self.payload(answer.json()["task_id"])
        self.assertEqual(payload["kind"], "addon")
        self.assertEqual(payload["then"]["kind"], "resources")
        self.assertEqual(payload["then"]["then"], {"kind": "models", "backends": ["qwen3-asr"]})
        self.finish_current()
        self.assertEqual(self.post("/v1/resources/downloads", {"keys": ["nope"]}).status_code, 404)
        self.assertEqual(
            self.payload(self.post("/v1/resources/verify").json()["task_id"])["verify"], True
        )
        busy = self.post("/v1/resources/repair")
        self.assertEqual(busy.status_code, 409)
        self.assertEqual(busy.json()["error"]["key"], "api.busy_downloading")
        self.assertIn("task_id", busy.json())

    def test_a_model_without_its_add_on_is_not_installed_yet(self):
        def listed():
            items = self.get("/v1/resources").json()["downloads"]
            item = next(item for item in items if item["backend"] == "fun-asr-nano")
            return item["installed"], item["missing_size"]

        with patch.object(model_files, "cached_snapshot", return_value=self.root):
            with patch_asr("missing_addons", return_value=["funasr"]):
                self.assertEqual(listed(), (False, asr.ADDONS["funasr"].size))
            with patch_asr("missing_addons", return_value=[]):
                self.assertEqual(listed(), (True, 0))

    def test_speech_recognition_and_model_packs(self):
        listing = self.get("/v1/asr").json()
        self.assertTrue(listing["backends"])
        answer = self.post("/v1/model-packs/import", {"source": "pack.zip"})
        self.assertEqual(self.payload(answer.json()["task_id"])["source"], "pack.zip")

    def test_a_transcription_model_goes_with_the_add_on_only_it_needs(self):
        key = "qwen3-asr"
        backend = asr.backend_for(key)
        removed, addons = [], []
        with (
            patch.object(asr.catalog, "remove_snapshot", side_effect=removed.append),
            patch.object(asr.catalog, "remove_addon", side_effect=addons.append),
            patch.object(asr.catalog, "snapshot_size", return_value=10),
            patch.object(asr.catalog, "addon_state", return_value={"ready": True, "size": 5}),
            patch_asr("missing_models", side_effect=lambda b: [] if b[0] is backend else [1]),
        ):
            listing = self.get("/v1/asr").json()
            view = next(item for item in listing["backends"] if item["key"] == key)
            self.assertEqual(view["frees"], 10 * len(backend.models) + 5)
            self.assertTrue(view["removes_addon"])
            self.state.tasks.current = {
                "id": "t", "kind": "transcribe", "status": TaskState.RUNNING
            }  # fmt: skip
            refused = self.client.delete(f"/v1/asr/models/{key}", headers=AUTH)
            self.assertEqual(refused.status_code, 409)
            self.assertEqual(removed, [])
            # Work that does not read speech recognition files is no obstacle.
            self.state.tasks.current["kind"] = "train"
            answer = self.client.delete(f"/v1/asr/models/{key}", headers=AUTH)
        self.assertEqual(answer.status_code, 200)
        self.assertEqual((removed, addons), (list(backend.models), [backend.addon]))
        # Another downloaded model that needs the add-on keeps it.
        sharing = replace(backend, key="sharing")
        with (
            patch_asr("missing_models", return_value=[]),
            patch.object(asr.catalog, "BACKENDS", (backend, sharing)),
        ):
            self.assertIsNone(asr.catalog.spare_addon(backend))


class ComputeTests(ServerCase):
    fake_worker = True
    poll = True

    def speak(self):
        with patch("irodori_tts.server.tasks.require_ready"):
            fake = {"events": [["loaded", {}], ["result", {"result": {}}]]}
            task = self.state.tasks.start({"kind": "generate", "fake": fake})
        self.until(lambda: task["status"] == TaskState.COMPLETED)

    def until(self, met):
        deadline = time.monotonic() + 30
        while not met():
            self.assertLess(time.monotonic(), deadline)
            time.sleep(0.05)

    def test_the_model_is_unloaded_on_request_and_loaded_again(self):
        self.assertEqual(self.get("/v1/compute").json(), {"model_loaded": False})
        self.assertEqual(self.post("/v1/compute/unload").json(), {"model_loaded": False})
        with self.client.websocket_connect(f"/events?token={TOKEN}") as socket:
            self.speak()
            self.assertEqual(self.get("/v1/compute").json(), {"model_loaded": True})
            answer = self.post("/v1/compute/unload")
            self.assertEqual((answer.status_code, answer.json()), (200, {"model_loaded": False}))
            self.assertIsNone(self.state.tasks.process)
            states = []
            while len(states) < 2:
                event = json.loads(socket.receive_text())
                if event["event"] == "model_state":
                    states.append((event["task_id"], event["loaded"]))
        self.assertEqual(states, [("", True), ("", False)])
        self.speak()
        self.assertTrue(self.get("/v1/compute").json()["model_loaded"])

    def test_compute_work_keeps_its_model_and_a_download_does_not_matter(self):
        self.speak()
        with patch("irodori_tts.server.tasks.require_ready"):
            running = self.state.tasks.start({"kind": "generate", "fake": {"wait_stop": True}})
            download = self.state.downloads.start({"kind": "models", "fake": {"wait_stop": True}})
        refused = self.post("/v1/compute/unload")
        self.assertEqual(refused.status_code, 409)
        self.state.tasks.stop()
        self.until(lambda: running["status"] == TaskState.STOPPED)
        self.assertEqual(self.post("/v1/compute/unload").status_code, 200)
        self.assertTrue(self.state.downloads.busy)
        self.state.downloads.stop()
        self.until(lambda: download["status"] == TaskState.STOPPED)


class ModelGroupTests(ServerCase):
    """The user's categories of models."""

    def group(self, name):
        return self.post("/v1/model-groups", {"name": name})

    def move(self, ids, group):
        return self.client.put(
            "/v1/model-groups/members", json={"ids": ids, "group": group}, headers=AUTH
        )

    def test_categories_are_made_renamed_filled_and_deleted(self):
        self.assertEqual(self.get("/v1/model-groups").json(), {"groups": [], "members": {}})
        heroines = self.group("  ヒロイン ").json()
        self.assertEqual(heroines["name"], "ヒロイン")
        side = self.group("Side").json()
        for name in ("side", "  ", "x" * 41):
            self.assertEqual(self.group(name).status_code, 400)
        path = f"/v1/model-groups/{side['id']}"
        self.assertEqual(
            self.client.patch(path, json={"name": "SIDE"}, headers=AUTH).json()["name"], "SIDE"
        )
        self.assertEqual(
            self.client.patch(path, json={"name": "ヒロイン"}, headers=AUTH).status_code, 400
        )
        self.assertEqual(self.move(["p1", "v1"], heroines["id"]).status_code, 200)
        self.assertEqual(self.move(["p1"], "nope").status_code, 404)
        members = self.move(["v1"], side["id"]).json()["members"]
        self.assertEqual(members, {"p1": heroines["id"], "v1": side["id"]})
        self.assertNotIn("model_groups", self.get("/v1/settings").json()["settings"])

        # They are there after a restart, and what was in a deleted one has none.
        again = AppStore(self.root)
        self.assertEqual(again.settings["model_groups"]["members"], members)
        left = self.client.delete(f"/v1/model-groups/{heroines['id']}", headers=AUTH).json()
        self.assertEqual(
            left, {"groups": [{**side, "name": "SIDE"}], "members": {"v1": side["id"]}}
        )
        self.assertEqual(self.move(["v1"], None).json()["members"], {})

    def test_damaged_categories_do_not_stop_the_app(self):
        path = self.root / "settings.json"
        self.state.store.save()
        settings = read_json(path)
        settings["model_groups"] = {
            "groups": [{"id": "a", "name": "A"}, {"id": "a", "name": "B"}, {"name": "C"}, 3],
            "members": {"p": "a", "q": "gone", "r": 5},
        }
        write_json(path, settings)
        self.assertEqual(
            AppStore(self.root).settings["model_groups"],
            {"groups": [{"id": "a", "name": "A"}], "members": {"p": "a"}},
        )

    def test_a_project_that_comes_back_is_in_its_category(self):
        project = self.post("/v1/projects", {"name": "Hina"}).json()
        group = self.group("A").json()
        self.move([project["id"]], group["id"])
        package = Path(self.temp.name) / "hina.zip"
        self.post(f"/v1/projects/{project['id']}/export", {"destination": str(package)})
        # Neither the package nor the project's folder says anything about categories.
        with zipfile.ZipFile(package) as archive:
            text = b"".join(archive.read(name) for name in archive.namelist())
        self.assertNotIn(group["id"].encode(), text)
        self.assertEqual(
            self.get("/v1/model-groups").json()["members"], {project["id"]: group["id"]}
        )


class LaneTests(ServerCase):
    """Downloads run in a lane of their own; compute work waits only for what it conflicts with."""

    def run_in(self, lane, kind, **fields):
        lane.current = {"id": f"running-{kind}", "kind": kind, "status": TaskState.RUNNING}
        lane.current.update(fields)

    def refusal(self, payload):
        from irodori_tts.server.errors import ApiError

        with self.assertRaises(ApiError) as caught:
            self.state.check_start(payload)
        return caught.exception.message.key

    def test_a_download_does_not_hold_up_compute_work(self):
        self.run_in(self.state.downloads, "models")
        for kind in ("initialize", "train", "transcribe", "generate"):
            self.state.check_start({"kind": kind})
        self.state.require_idle()
        self.assertEqual(self.refusal({"kind": "resources"}), "api.busy_downloading")
        self.assertEqual(self.refusal({"kind": "import_models"}), "api.busy_downloading")
        from irodori_tts.server.errors import ApiError

        with self.assertRaises(ApiError):
            self.state.require_all_idle()

    def test_compute_work_does_not_hold_up_a_download(self):
        self.run_in(self.state.tasks, "train")
        for payload in (
            {"kind": "models"},
            {"kind": "resources", "bases": ["v5-small"]},
            {"kind": "resources", "verify": True},
            {"kind": "import_models"},
        ):
            self.state.check_start(payload)
        self.assertEqual(self.refusal({"kind": "initialize"}), "api.busy")

    def test_work_that_replaces_what_the_other_lane_uses_waits(self):
        self.run_in(self.state.tasks, "transcribe")
        self.assertEqual(self.refusal({"kind": "addon"}), "api.busy")
        self.assertEqual(self.refusal({"kind": "pytorch"}), "api.busy")
        self.assertEqual(self.refusal({"kind": "resources", "repair": True}), "api.busy")
        self.assertEqual(self.refusal({"kind": "resources", "update": True}), "api.busy")
        self.state.tasks.current = None
        self.run_in(self.state.downloads, "pytorch")
        self.assertEqual(self.refusal({"kind": "generate"}), "api.busy_downloading")
        self.run_in(self.state.downloads, "resources", action="repair")
        self.assertEqual(self.refusal({"kind": "train"}), "api.busy_downloading")
        self.run_in(self.state.downloads, "addon")
        self.assertEqual(self.refusal({"kind": "transcribe"}), "api.busy_downloading")
        self.state.check_start({"kind": "train"})

    def test_a_sample_during_training_still_waits_for_an_install(self):
        self.run_in(self.state.tasks, "train")
        self.state.check_conflicts({"kind": "preview"})
        self.run_in(self.state.downloads, "pytorch")
        from irodori_tts.server.errors import ApiError

        with self.assertRaises(ApiError):
            self.state.check_conflicts({"kind": "preview"})

    def test_a_chain_needs_every_lane_it_reaches(self):
        self.run_in(self.state.tasks, "train")
        chain = {"kind": "models", "backends": ["x"], "then": {"kind": "transcribe"}}
        self.assertEqual(self.refusal(chain), "api.busy")

    def test_a_download_hands_its_compute_follow_up_to_the_compute_lane(self):
        task = self.state.downloads.start({"kind": "models", "backends": ["x"]})
        follow = {"kind": "transcribe", "project": "p"}
        with patch("irodori_tts.server.tasks.require_ready"):
            self.state.hand_on(task, follow)
        self.assertEqual(self.state.tasks.current["kind"], "transcribe")
        self.assertIs(self.state.downloads.current, task)

    def test_a_follow_up_that_cannot_start_says_why(self):
        task = self.state.downloads.start({"kind": "models", "backends": ["x"]})
        task["status"] = TaskState.COMPLETED
        self.run_in(self.state.tasks, "train")
        events = []
        self.state.downloads.event_listeners.append(
            lambda task, event, fields: events.append((event, fields))
        )
        self.state.hand_on(task, {"kind": "transcribe", "project": "p"})
        self.assertEqual(events[-1][0], "error")
        self.assertEqual(events[-1][1]["message"].key, "tasks.follow_up_did_not_start")

    def test_task_routes_see_both_lanes(self):
        download = self.state.downloads.start({"kind": "models", "backends": ["x"]})
        with patch("irodori_tts.server.tasks.require_ready"):
            compute = self.state.start({"kind": "transcribe", "project": "p"})
        listed = [task["id"] for task in self.get("/v1/tasks").json()["tasks"]]
        self.assertEqual(set(listed), {download["id"], compute["id"]})
        self.assertEqual(self.get(f"/v1/tasks/{download['id']}/detail").json()["kind"], "models")
        busy = self.get("/v1/tasks/busy").json()
        self.assertEqual((busy["busy"], busy["task"]["id"]), (True, compute["id"]))
        self.post("/v1/tasks/stop")
        self.assertEqual(download["status"], TaskState.STOP_REQUESTED)
        self.assertEqual(compute["status"], TaskState.STOP_REQUESTED)


class ProjectTests(ServerCase):
    def create(self, name="LoraModel"):
        answer = self.post("/v1/projects", {"name": name})
        self.assertEqual(answer.status_code, 200)
        return answer.json()

    def test_projects_and_recordings(self):
        project = self.create()
        pid = project["id"]
        self.assertEqual([p["id"] for p in self.get("/v1/projects").json()["projects"]], [pid])
        renamed = self.client.patch(f"/v1/projects/{pid}", json={"name": "Renamed"}, headers=AUTH)
        self.assertEqual(renamed.json()["name"], "Renamed")
        imported = self.post(
            f"/v1/projects/{pid}/materials/import",
            {"folder": str(FIXTURES), "csv": str(FIXTURES / "transcripts.csv")},
        ).json()
        self.assertEqual(len(imported["imported"]), 2)
        item = next(m for m in imported["materials"] if m["file_name"] == "voice_design.wav")
        self.assertEqual(len(item["style_captions"]), 1)
        edited = self.client.patch(
            f"/v1/projects/{pid}/materials/{item['id']}",
            json={"text": "はい。", "style_captions": ["静かに", "ゆっくり"], "included": False},
            headers=AUTH,
        ).json()
        self.assertEqual(
            (edited["text"], edited["style_captions"], edited["included"]),
            ("はい。", ["静かに", "ゆっくり"], False),
        )
        audio = self.get(f"/v1/projects/{pid}/materials/{item['id']}/audio")
        self.assertEqual(audio.status_code, 200)
        self.assertEqual(audio.content[:4], b"RIFF")
        captions = self.client.put(
            f"/v1/projects/{pid}/voice-captions",
            json={"captions": [" 若い女性 ", ""]},
            headers=AUTH,
        )
        self.assertEqual(captions.json(), {"captions": ["若い女性"]})
        long = self.client.put(
            f"/v1/projects/{pid}/voice-captions", json={"captions": ["あ" * 201]}, headers=AUTH
        )
        self.assertEqual(long.status_code, 400)
        removed = self.post(f"/v1/projects/{pid}/materials/remove", {"ids": [item["id"]]})
        self.assertEqual(removed.json(), {"count": 1})
        self.assertEqual(len(self.get(f"/v1/projects/{pid}").json()["materials"]), 1)
        template = self.get("/v1/transcript-template")
        self.assertTrue(
            template.content.startswith(b"\xef\xbb\xbffile_name,text,style_caption\r\n")
        )
        self.assertEqual(self.client.delete(f"/v1/projects/{pid}", headers=AUTH).status_code, 200)
        self.assertEqual(self.get("/v1/projects").json()["projects"], [])

    def test_peaks_of_every_recording_are_drawn_once_and_follow_the_audio(self):
        pid = self.create()["id"]
        self.post(f"/v1/projects/{pid}/materials/import", {"folder": str(FIXTURES)})
        root = Path(self.get(f"/v1/projects/{pid}").json()["root"])
        materials = self.get(f"/v1/projects/{pid}").json()["materials"]
        self.assertTrue(all(m["sha256"] and m["transcribing"] is False for m in materials))
        answer = self.get(f"/v1/projects/{pid}/peaks").json()
        self.assertEqual(answer["count"], 200)
        self.assertEqual(set(answer["peaks"]), {m["id"] for m in materials})
        for encoded in answer["peaks"].values():
            self.assertEqual(len(base64.b64decode(encoded)), 400)
        # Drawn at import: asking again reads no audio.
        with patch("irodori_tts.desktop.materials.waveform_peaks") as draw:
            self.assertEqual(self.get(f"/v1/projects/{pid}/peaks").json(), answer)
            draw.assert_not_called()
        # A project from before keeps no outlines; they are drawn on the first request.
        (root / "cache/peaks.json").unlink()
        self.assertEqual(self.get(f"/v1/projects/{pid}/peaks").json(), answer)
        self.assertTrue((root / "cache/peaks.json").is_file())

    def test_material_issues_list_every_problem_and_initialize_starts_the_task(self):
        pid = self.create()["id"]
        self.post(f"/v1/projects/{pid}/materials/import", {"folder": str(FIXTURES)})
        root = Path(self.get(f"/v1/projects/{pid}").json()["root"])
        project = load_project(root)
        for item in project["materials"]:
            item["text"] = "あ" * 501
        save_project(root, project)
        issues = self.get(f"/v1/projects/{pid}/material-issues").json()["issues"]
        self.assertEqual(len(issues), 2)
        self.assertTrue(all(issue["material_id"] for issue in issues))
        self.assertIn("key", issues[0]["reason"])
        answer = self.post(f"/v1/projects/{pid}/initialize", {"train": {"name": "A", "values": {}}})
        payload = self.payload(answer.json()["task_id"])
        self.assertEqual(payload["kind"], "initialize")
        self.assertEqual(payload["train"]["name"], "A")
        self.assertTrue(self.get(f"/v1/projects/{pid}").json()["busy"])
        # Recordings do not change under a task that reads them, nor is the project packed
        # (which holds its lock) while the task writes it.
        busy = self.post(f"/v1/projects/{pid}/materials/remove", {"ids": []})
        self.assertEqual(busy.status_code, 400)
        export = self.post(f"/v1/projects/{pid}/export", {"destination": str(root / "p.zip")})
        self.assertEqual(export.status_code, 400)
        self.assertEqual(export.json()["error"]["key"], "asr.wait_for_the_running_task")

    def test_a_long_recording_imported_with_its_text_is_cut_afterwards(self):
        import numpy as np
        import soundfile as sf

        pid = self.create()["id"]
        folder = Path(self.temp.name) / "lines"
        folder.mkdir()
        sf.write(folder / "long.wav", np.full(16000 * 13, 0.1, dtype=np.float32), 16000)
        sf.write(folder / "short.wav", np.full(16000 * 3, 0.1, dtype=np.float32), 16000)
        transcript = folder / "lines.csv"
        transcript.write_text(
            "file_name,text,caption\nlong.wav,長い。台詞。,静かに\nshort.wav,短い。,\n",
            encoding="utf-8",
        )
        body = {"folder": str(folder), "csv": str(transcript), "split": True}
        with (
            patch_asr("missing_addons", return_value=[]),
            patch_asr("missing_models", return_value=[]),
            patch("irodori_tts.server.tasks.require_ready"),
        ):
            self.state.tasks.current = {"id": "t", "kind": "train", "status": TaskState.RUNNING}
            refused = self.post(f"/v1/projects/{pid}/materials/import", body)
            self.assertEqual(refused.status_code, 409)
            self.assertEqual(self.get(f"/v1/projects/{pid}").json()["materials"], [])
            self.state.tasks.current = None
            answer = self.post(f"/v1/projects/{pid}/materials/import", body).json()
        self.assertEqual(len(answer["imported"]), 2)
        payload = self.payload(answer["task_id"])
        source = str((folder / "long.wav").resolve())
        self.assertEqual(
            (payload["kind"], payload["check"], payload["only"]), ("transcribe", None, [source])
        )
        self.assertEqual(
            payload["given"], {source: {"text": "長い。台詞。", "style_captions": ["静かに"]}}
        )
        self.finish_current()
        plain = self.post(f"/v1/projects/{pid}/materials/import", {**body, "split": False})
        self.assertIsNone(plain.json()["task_id"])

    def test_transcription_installs_what_it_needs_first(self):
        pid = self.create()["id"]
        with (
            patch_asr("missing_addons", return_value=["qwen3-asr"]),
            patch_asr("missing_models", return_value=[]),
        ):
            answer = self.post(
                f"/v1/projects/{pid}/transcribe",
                {"folder": str(FIXTURES), "main": "whisper-large-v3", "check": "qwen3-asr"},
            )
            refused = answer
            answer = self.post(
                f"/v1/projects/{pid}/transcribe",
                {
                    "folder": str(FIXTURES),
                    "main": "whisper-large-v3",
                    "check": "qwen3-asr",
                    "download": True,
                },
            )
        self.assertEqual(refused.status_code, 409)
        self.assertEqual([item["key"] for item in refused.json()["needs_download"]], ["qwen3-asr"])
        payload = self.payload(answer.json()["task_id"])
        self.assertEqual(payload["kind"], "addon")
        self.assertEqual(payload["then"]["kind"], "transcribe")
        self.assertEqual(payload["then"]["folder"], str(FIXTURES))


class ProjectListTests(ServerCase):
    """Projects whose folder moved, and projects in the project folder nobody listed."""

    def create(self, name):
        return self.post("/v1/projects", {"name": name}).json()

    def listing(self):
        return self.get("/v1/projects").json()

    def test_a_project_whose_folder_moved_is_shown_and_can_be_found_again(self):
        lora_model, other = self.create("LoraModel"), self.create("Other")
        root = Path(lora_model["root"])
        moved = root.parent / "elsewhere" / "LoraModel"
        moved.parent.mkdir()
        self.listing()
        root.rename(moved)
        listing = self.listing()
        self.assertEqual([item["id"] for item in listing["projects"]], [other["id"]])
        (missing,) = listing["unavailable"]
        self.assertEqual(
            (missing["id"], missing["name"], missing["reason"]),
            (lora_model["id"], "LoraModel", "missing"),
        )
        url = "/v1/projects/unavailable/relocate"
        wrong = self.post(url, {"location": missing["location"], "folder": other["root"]})
        self.assertEqual(wrong.json()["error"]["key"], "storage.another_project_in_folder")
        empty = self.post(url, {"location": missing["location"], "folder": str(moved.parent)})
        self.assertEqual(empty.json()["error"]["key"], "api.no_projects_found")
        answer = self.post(url, {"location": missing["location"], "folder": str(moved)})
        self.assertEqual(answer.json()["id"], lora_model["id"])
        listing = self.listing()
        self.assertEqual(listing["unavailable"], [])
        self.assertEqual({p["id"] for p in listing["projects"]}, {lora_model["id"], other["id"]})

    def delete(self, project):
        return self.client.delete(f"/v1/projects/{project['id']}?files=true", headers=AUTH)

    def test_deleting_a_project_with_its_files_leaves_nothing(self):
        lora_model, other = self.create("LoraModel"), self.create("Other")
        root = Path(lora_model["root"])
        (root / "recordings/a.wav").write_bytes(b"audio")
        (root / "cache/latents").mkdir(parents=True)
        (root / "note.txt").write_text("x", encoding="utf-8")
        beside = root.parent / "LoraModel 2"
        beside.mkdir()
        answer = self.delete(lora_model)
        self.assertEqual(answer.status_code, 200, answer.text)
        self.assertFalse(root.exists())
        # Only its own folder.
        self.assertTrue(beside.is_dir())
        self.assertTrue((Path(other["root"]) / "project.json").is_file())
        listing = self.listing()
        self.assertEqual([item["id"] for item in listing["projects"]], [other["id"]])
        self.assertEqual((listing["unavailable"], listing["unlisted"]), ([], []))

    def test_a_project_with_other_projects_inside_is_not_deleted(self):
        outer, listed, unlisted = (self.create(name) for name in ("Outer", "Listed", "Unlisted"))
        root = Path(outer["root"])
        (root / "recordings/a.wav").write_bytes(b"audio")
        for project, place in ((listed, "Listed"), (unlisted, "runs/deep/Unlisted")):
            (root / place).parent.mkdir(exist_ok=True)
            Path(project["root"]).rename(root / place)
            (root / place / "recordings/b.wav").write_bytes(b"more")
        self.post("/v1/projects/open", {"folder": str(root / "Listed")})
        (root / "backup/broken").mkdir(parents=True)
        (root / "backup/broken/project.json").write_text("{", encoding="utf-8")

        def files():
            found = (p for p in root.rglob("*") if p.is_file() and p.name != ".project.lock")
            return {p: p.read_bytes() for p in found}

        before = files()
        answer = self.delete(outer)
        self.assertEqual(answer.status_code, 400)
        self.assertEqual(answer.json()["error"]["key"], "storage.other_projects_inside")
        for place in ("Listed", "runs/deep/Unlisted", "backup/broken"):
            self.assertIn(place, answer.text)
        self.assertEqual(files(), before)
        self.assertIn(outer["id"], [item["id"] for item in self.listing()["projects"]])
        # Taking it off the list stays possible.
        answer = self.client.delete(f"/v1/projects/{outer['id']}", headers=AUTH)
        self.assertEqual(answer.status_code, 200)
        self.assertEqual(files(), before)

    def test_a_project_in_use_is_not_deleted(self):
        lora_model = self.create("LoraModel")
        root = Path(lora_model["root"])
        (root / "recordings/a.wav").write_bytes(b"audio")
        # Another process works on it: it holds the lock.
        with managed_process(
            [
                sys.executable,
                "-c",
                "import sys, time; from pathlib import Path\n"
                "from irodori_tts.desktop.storage import project_lock\n"
                "with project_lock(Path(sys.argv[1])): print('held', flush=True); time.sleep(60)",
                str(root),
            ],
            stdout=subprocess.PIPE,
            text=True,
            cwd=REPO,
        ) as process:
            self.assertEqual(process.stdout.readline().strip(), "held")
            answer = self.delete(lora_model)
        self.assertEqual(answer.status_code, 400)
        self.assertEqual(
            answer.json()["error"]["key"], "storage.a_project_task_is_running_wait_for"
        )
        self.assertTrue((root / "recordings/a.wav").is_file())
        self.assertEqual([p["id"] for p in self.listing()["projects"]], [lora_model["id"]])

    def test_the_lock_is_held_while_a_project_is_deleted(self):
        lora_model = self.create("LoraModel")
        root = Path(lora_model["root"])
        refused = []
        remove = storage.remove_tree

        def look(parent, directory):
            if directory != root:
                with self.assertRaises(ValueError), storage.project_lock(root):
                    pass
                refused.append(directory.name)
            remove(parent, directory)

        with patch.object(storage, "remove_tree", look):
            self.assertEqual(self.delete(lora_model).status_code, 200)
        self.assertEqual(refused[-1], "project.json")
        self.assertFalse(root.exists())

    @unittest.skipUnless(os.name == "nt", "an open file only stops a delete on Windows")
    def test_a_project_with_a_file_in_use_can_be_deleted_again(self):
        lora_model = self.create("LoraModel")
        root = Path(lora_model["root"])
        held = root / "recordings/a.wav"
        held.write_bytes(b"audio")
        with patch.object(storage, "RELEASE_SECONDS", 0.1), held.open("rb"):
            answer = self.delete(lora_model)
        self.assertEqual(answer.json()["error"]["key"], "storage.some_files_could_not_be_deleted")
        self.assertEqual([p["id"] for p in self.listing()["projects"]], [lora_model["id"]])
        self.assertEqual(self.delete(lora_model).status_code, 200)
        self.assertFalse(root.exists())

    def test_an_entry_without_an_id_is_matched_by_name_or_confirmed(self):
        lora_model, other = self.create("LoraModel"), self.create("Other")
        root = Path(lora_model["root"])
        moved = root.parent / "elsewhere" / "Folder"
        moved.parent.mkdir()
        root.rename(moved)
        # As a version that did not note what it listed left it.
        settings = self.state.store.settings
        location = next(v for v in settings["projects"] if v.endswith("LoraModel"))
        settings["projects"] = [location]
        settings["project_records"] = {}
        url = "/v1/projects/unavailable/relocate"
        body = {"location": location, "folder": other["root"]}
        asked = self.post(url, body)
        self.assertEqual(asked.status_code, 409)
        self.assertEqual(
            asked.json(),
            {
                "error": {
                    "key": "storage.project_name_differs",
                    "params": {"name": "Other", "expected": "LoraModel"},
                },
                "unconfirmed": True,
            },
        )
        self.assertEqual(settings["projects"], [location])
        self.assertEqual(self.post(url, {**body, "confirmed": True}).json()["id"], other["id"])
        settings["projects"], settings["project_records"] = [location], {}
        answer = self.post(url, {"location": location, "folder": str(moved)})
        self.assertEqual(answer.json()["id"], lora_model["id"])

    def test_a_missing_project_can_be_taken_off_the_list(self):
        lora_model = self.create("LoraModel")
        shutil.rmtree(lora_model["root"])
        (missing,) = self.listing()["unavailable"]
        self.post("/v1/projects/unavailable/remove", {"location": missing["location"]})
        self.assertEqual(self.listing(), {"projects": [], "unavailable": [], "unlisted": []})

    def test_an_unreadable_project_does_not_hide_the_others(self):
        lora_model, other = self.create("LoraModel"), self.create("Other")
        self.listing()
        (Path(lora_model["root"]) / "project.json").write_text("{", encoding="utf-8")
        listing = self.listing()
        self.assertEqual([item["id"] for item in listing["projects"]], [other["id"]])
        (broken,) = listing["unavailable"]
        self.assertEqual((broken["name"], broken["reason"]), ("LoraModel", "unreadable"))
        self.assertTrue(broken["error"])

    def test_an_unlisted_project_is_offered_until_the_user_declines(self):
        lora_model, other = self.create("LoraModel"), self.create("Other")
        # A project folder that was put back, or listed by an earlier installation.
        self.state.store.settings["projects"] = []
        offered = self.listing()["unlisted"]
        self.assertEqual({item["id"] for item in offered}, {lora_model["id"], other["id"]})
        self.post("/v1/projects/open", {"folder": lora_model["root"]})
        self.post("/v1/projects/unlisted/ignore", {"ids": [other["id"]]})
        listing = self.listing()
        self.assertEqual([item["id"] for item in listing["projects"]], [lora_model["id"]])
        self.assertEqual(listing["unlisted"], [])
        # Taking a project off the list is a decision, not something to ask about again.
        self.client.delete(f"/v1/projects/{lora_model['id']}", headers=AUTH)
        self.assertEqual(self.listing()["unlisted"], [])

    def test_a_renamed_folder_replaces_the_missing_entry_when_added_back(self):
        lora_model = self.create("LoraModel")
        self.listing()
        root = Path(lora_model["root"])
        root.rename(root.with_name("Renamed"))
        listing = self.listing()
        self.assertEqual(len(listing["unavailable"]), 1)
        self.post("/v1/projects/open", {"folder": listing["unlisted"][0]["root"]})
        listing = self.listing()
        self.assertEqual((len(listing["projects"]), listing["unavailable"]), (1, []))


class TranscriptionModelTests(ServerCase):
    """Which models a transcription uses, and that none is downloaded unasked."""

    def setUp(self):
        super().setUp()
        self.ready = set()
        for replaced in (
            patch_asr("missing_addons", return_value=[]),
            patch_asr("missing_models", side_effect=self.missing),
            patch("irodori_tts.server.tasks.require_ready"),
        ):
            self.enterContext(replaced)
        self.pid = self.post("/v1/projects", {"name": "Lines"}).json()["id"]

    def missing(self, backends):
        return [backend.key for backend in backends if backend.key not in self.ready]

    def transcribe(self, **body):
        return self.post(f"/v1/projects/{self.pid}/transcribe", {"folder": str(FIXTURES), **body})

    def used(self, **body):
        """The models of the task a request starts."""
        payload = self.payload(self.transcribe(**body).json()["task_id"])
        self.finish_current()
        self.assertEqual(payload["kind"], "transcribe")
        return payload["main"], payload["check"]

    def test_a_missing_model_is_neither_used_nor_downloaded_unasked(self):
        refused = self.transcribe()
        self.assertEqual(refused.status_code, 409)
        self.assertEqual(refused.json()["error"]["key"], "asr.needs_download")
        self.assertEqual(
            [(item["key"], item["size"] > 0) for item in refused.json()["needs_download"]],
            [("qwen3-asr", True)],
        )
        self.assertIsNone(self.state.tasks.current)
        self.ready = {"whisper-large-v3"}
        self.assertEqual(self.used(), ("whisper-large-v3", None))
        self.ready = {"qwen3-asr"}
        self.assertEqual(self.used(), ("qwen3-asr", None))
        self.ready = {"anime-whisper"}
        self.assertEqual(self.used(), ("anime-whisper", None))
        self.ready = {"whisper-large-v3", "qwen3-asr"}
        self.assertEqual(self.used(), ("qwen3-asr", "whisper-large-v3"))
        self.assertEqual(self.used(check="none"), ("qwen3-asr", None))
        self.assertEqual(self.used(main="whisper-large-v3"), ("whisper-large-v3", None))

    def test_a_model_that_only_lacks_its_add_on_asks_for_the_add_on_alone(self):
        def lacking(backends):
            return ["funasr"] if any(b.addon == "funasr" for b in backends) else []

        self.ready = {"fun-asr-nano"}
        size = asr.ADDONS["funasr"].size
        title = {"key": "asr.addon_title", "params": {"name": "Fun-ASR-Nano"}}
        needed = [{"key": "funasr", "title": title, "size": size}]
        with patch_asr("missing_addons", side_effect=lacking):
            view = self.get("/v1/asr").json()
            self.assertEqual((view["main"], view["use_main"]), ("fun-asr-nano", None))
            backend = next(item for item in view["backends"] if item["key"] == "fun-asr-nano")
            self.assertEqual((backend["models_ready"], backend["ready"]), (True, False))
            self.assertEqual(backend["missing"], needed)
            refused = self.transcribe()
            self.assertEqual(refused.status_code, 409)
            self.assertEqual(refused.json()["needs_download"], needed)
            payload = self.payload(self.transcribe(download=True).json()["task_id"])
            self.finish_current()
            self.assertEqual((payload["kind"], payload["keys"]), ("addon", ["funasr"]))
            self.assertEqual(payload["then"]["kind"], "transcribe")
            self.assertEqual(payload["then"]["main"], "fun-asr-nano")
            # Choosing the defaults by hand keeps them.
            chosen = {"asr": {"main": "qwen3-asr", "check": "whisper-large-v3"}}
            self.client.patch("/v1/settings", json=chosen, headers=AUTH)
            self.assertEqual(self.get("/v1/asr").json()["main"], "qwen3-asr")
            needs = self.transcribe().json()["needs_download"]
            self.assertEqual([item["key"] for item in needs], ["qwen3-asr"])

    def test_the_saved_choice_is_the_one_used_and_reported(self):
        self.ready = {"whisper-large-v3", "anime-whisper"}
        chosen = {"asr": {"main": "anime-whisper", "check": "none"}}
        self.assertEqual(
            self.client.patch("/v1/settings", json=chosen, headers=AUTH).status_code, 200
        )
        self.assertEqual(self.used(), ("anime-whisper", None))
        view = self.get("/v1/asr").json()
        self.assertEqual((view["use_main"], view["use_check"]), ("anime-whisper", "none"))
        self.assertEqual(
            {item["key"] for item in view["backends"] if item["ready"]}, set(self.ready)
        )
        # What is recommended does not follow the choice.
        self.assertEqual(
            [(b["key"], b["recommended"], b["recommended_as"]) for b in view["backends"]],
            [
                ("qwen3-asr", True, "main"),
                ("whisper-large-v3", True, "check"),
                ("anime-whisper", False, None),
                ("fun-asr-nano", False, None),
            ],
        )
        wrong = {"asr": {"main": "nothing", "check": "none"}}
        self.assertEqual(
            self.client.patch("/v1/settings", json=wrong, headers=AUTH).status_code, 422
        )

    def test_a_download_the_user_agreed_to_runs_before_the_transcription(self):
        payload = self.payload(self.transcribe(download=True).json()["task_id"])
        self.assertEqual((payload["kind"], payload["backends"]), ("models", ["qwen3-asr"]))
        self.assertEqual(payload["then"]["main"], "qwen3-asr")

    def test_recordings_a_person_edited_are_transcribed_again_only_when_asked(self):
        self.ready = {"whisper-large-v3"}
        self.post(f"/v1/projects/{self.pid}/materials/import", {"folder": str(FIXTURES)})
        root = Path(self.get(f"/v1/projects/{self.pid}").json()["root"])
        project = load_project(root)
        first, second = project["materials"][:2]
        first.update(text="書いた", edited=True)
        second.update(text="聞いた", edited=False)
        save_project(root, project)
        ids = [first["id"], second["id"]]
        url = f"/v1/projects/{self.pid}/transcribe"
        payload = self.payload(self.post(url, {"materials": ids}).json()["task_id"])
        self.finish_current()
        self.assertEqual(payload["materials"], [second["id"]])
        refused = self.post(url, {"materials": [first["id"]]})
        self.assertEqual(refused.status_code, 409)
        self.assertEqual(refused.json()["error"]["key"], "asr.only_edited_recordings")
        answer = self.post(url, {"materials": ids, "replace_edited": True})
        self.assertEqual(self.payload(answer.json()["task_id"])["materials"], ids)

    def test_new_cuts_remove_edited_recordings_only_when_agreed(self):
        import numpy as np
        import soundfile as sf

        self.ready = {"whisper-large-v3"}
        root = Path(self.get(f"/v1/projects/{self.pid}").json()["root"])
        folder = Path(self.temp.name) / "long"
        folder.mkdir()
        sf.write(folder / "long.wav", np.full(16000 * 13, 0.1, dtype=np.float32), 16000)
        (folder / "long.txt").write_text("長い台詞。", encoding="utf-8")
        project = load_project(root)
        clip = {
            "id": "clip",
            "file_name": "long_01.flac",
            "path": "recordings/long_01.flac",
            "source": str((folder / "long.wav").resolve()),
            "segment": {"file": "long.wav", "start": 0.0, "end": 3.0, "sha256": "earlier"},
            "text": "書いた",
            "style_captions": [],
            "included": True,
            "edited": True,
        }
        project["materials"] = [clip, {**clip, "id": "heard", "edited": False}]
        save_project(root, project)
        url = f"/v1/projects/{self.pid}"
        requests = {
            f"{url}/transcribe": {"folder": str(folder), "split": True},
            f"{url}/materials/import": {"folder": str(folder), "split": True},
        }
        for path, body in requests.items():
            with self.subTest(path=path):
                before = (root / "project.json").read_bytes()
                for agreed in ({}, {"remove_edited": ["other"]}):
                    refused = self.post(path, {**body, **agreed})
                    self.assertEqual(refused.status_code, 409)
                    self.assertEqual(
                        refused.json()["error"],
                        {"key": "asr.removes_edited_recordings", "params": {"count": 1}},
                    )
                    self.assertEqual(refused.json()["removes_edited"], ["clip"])
                    self.assertIsNone(self.state.tasks.current)
                    self.assertEqual((root / "project.json").read_bytes(), before)
        for path, body in requests.items():
            with self.subTest(path=path):
                task = self.post(path, {**body, "remove_edited": ["clip"]}).json()["task_id"]
                self.assertIn("clip", self.payload(task)["replaceable"])
                self.finish_current()

    def test_a_transcription_carries_the_texts_it_was_allowed_to_replace(self):
        self.ready = {"whisper-large-v3"}
        self.post(f"/v1/projects/{self.pid}/materials/import", {"folder": str(FIXTURES)})
        root = Path(self.get(f"/v1/projects/{self.pid}").json()["root"])
        first = load_project(root)["materials"][0]
        url = f"/v1/projects/{self.pid}"
        edit = f"{url}/materials/{first['id']}"
        self.client.patch(edit, json={"text": "書いた"}, headers=AUTH)
        body = {"materials": [first["id"]], "replace_edited": True}
        task = self.post(f"{url}/transcribe", body).json()["task_id"]
        self.finish_current(TaskState.FAILED)
        asked = self.payload(task)["replaceable"]
        self.client.patch(edit, json={"text": "あとで直した"}, headers=AUTH)
        again = self.post(f"/v1/tasks/{task}/retry").json()["task_id"]
        payload = self.payload(again)
        self.assertEqual(payload["replaceable"], asked)
        item = load_project(root)["materials"][0]
        self.assertFalse(text_replaceable(item, payload["replaceable"]))

    def test_several_recordings_are_changed_at_once(self):
        import numpy as np
        import soundfile as sf

        pid = self.post("/v1/projects", {"name": "Bulk"}).json()["id"]
        root = Path(self.get(f"/v1/projects/{pid}").json()["root"])
        sources = Path(self.temp.name) / "clips"
        sources.mkdir()
        for index, name in enumerate("abc"):
            tone = np.full(16000 * 3, 0.1 + index / 100, dtype=np.float32)
            sf.write(sources / f"{name}.wav", tone, 16000)
        self.post(f"/v1/projects/{pid}/materials/import", {"folder": str(sources)})
        project = load_project(root)
        items = {item["file_name"]: item for item in project["materials"]}
        for name, heard in (("a.wav", "別の文。"), ("b.wav", "同じ。")):
            items[name].update(
                text="同じ。",
                included=True,
                edited=False,
                asr={"text": "同じ。", "check_text": heard, "needs_review": name == "a.wav"},
            )
        save_project(root, project)
        ids = {name: item["id"] for name, item in items.items()}

        def listed():
            rows = self.get(f"/v1/projects/{pid}").json()["materials"]
            return {row["file_name"]: row for row in rows}

        self.assertEqual(listed()["a.wav"]["check_text"], "別の文。")
        self.assertIsNone(listed()["b.wav"]["check_text"])
        path = f"/v1/projects/{pid}/materials"
        everything = list(ids.values())
        left = self.post(f"{path}/included", {"ids": everything, "included": False})
        self.assertEqual(left.json(), {"count": 2})
        # The one without a text cannot be trained on.
        taken = self.post(f"{path}/included", {"ids": everything, "included": True})
        self.assertEqual(taken.json(), {"count": 2})
        self.assertFalse(listed()["c.wav"]["included"])

        revision = load_project(root)["revision"]
        self.assertEqual(self.post(f"{path}/adopt-check", {"ids": everything}).json(), {"count": 1})
        row = listed()["a.wav"]
        self.assertEqual(
            (row["text"], row["edited"], row["needs_review"]), ("別の文。", True, False)
        )
        self.assertIsNone(row["check_text"])
        self.assertEqual(load_project(root)["revision"], revision + 1)
        self.assertEqual(self.post(f"{path}/adopt-check", {"ids": everything}).json(), {"count": 0})


def picture(path: Path, size=(40, 20), mode="RGB") -> Path:
    from PIL import Image

    Image.new(mode, size, (255, 0, 0)).save(path)
    return path


class AvatarTests(ServerCase):
    def test_a_project_picture_is_cropped_served_and_removed(self):
        pid = self.post("/v1/projects", {"name": "LoraModel"}).json()["id"]
        source = picture(Path(self.temp.name) / "face.jpg")
        project = self.get("/v1/projects").json()["projects"][0]
        self.assertIsNone(project["avatar"])
        self.assertTrue(project["updated"])
        self.assertEqual(self.get(f"/v1/projects/{pid}/avatar").status_code, 404)
        preview = self.post("/v1/images/preview", {"path": str(source)})
        self.assertEqual(preview.headers["content-type"], "image/png")
        box = {"left": 0.25, "top": 0, "width": 0.5, "height": 1}
        answer = self.client.put(
            f"/v1/projects/{pid}/avatar", json={"path": str(source), **box}, headers=AUTH
        )
        self.assertEqual(answer.status_code, 200, answer.json())
        self.assertTrue(answer.json()["avatar"])
        self.assertEqual(
            self.get("/v1/projects").json()["projects"][0]["avatar"], answer.json()["avatar"]
        )
        from PIL import Image

        served = self.get(f"/v1/projects/{pid}/avatar")
        with Image.open(io.BytesIO(served.content)) as image:
            self.assertEqual((image.format, image.size), ("PNG", (256, 256)))
        removed = self.client.delete(f"/v1/projects/{pid}/avatar", headers=AUTH)
        self.assertEqual(removed.json(), {"avatar": None})
        self.assertEqual(self.get(f"/v1/projects/{pid}/avatar").status_code, 404)

    def test_a_file_that_is_not_a_picture_is_refused(self):
        pid = self.post("/v1/projects", {"name": "LoraModel"}).json()["id"]
        text = Path(self.temp.name) / "notes.png"
        text.write_text("not a picture", encoding="utf-8")
        for path, box in (
            (text, {"left": 0, "top": 0, "width": 1, "height": 1}),
            (
                picture(Path(self.temp.name) / "a.png"),
                {"left": 1, "top": 0, "width": 1, "height": 1},
            ),
        ):
            with self.subTest(path.name):
                answer = self.client.put(
                    f"/v1/projects/{pid}/avatar", json={"path": str(path), **box}, headers=AUTH
                )
                self.assertIn(answer.status_code, (400, 422))
        self.assertEqual(self.post("/v1/images/preview", {"path": str(text)}).status_code, 400)


class TrainingTests(ServerCase):
    def setUp(self):
        super().setUp()
        self.base = install_base(self.root / "resources", "v5-small")
        pid = self.post("/v1/projects", {"name": "LoraModel"}).json()["id"]
        self.pid = pid
        self.project = Path(self.get(f"/v1/projects/{pid}").json()["root"])
        self.run_root = self.project / "runs/run"
        self.latest = self.run_root / "checkpoints/checkpoint_0000004"
        self.older = self.run_root / "checkpoints/checkpoint_0000002"
        checkpoint(self.older, 2)
        checkpoint(self.latest, 4)
        checkpoint(self.run_root / "checkpoints/.checkpoint_0000004.previous", 4)
        self.run = {
            "id": "run-1",
            "name": "Run",
            "created": "2026-12-01T00:00:00+00:00",
            "status": "stopped",
            "config": {"train": {"max_steps": 10, "save_every": 2}},
            "step": 4,
            "checkpoint": self.latest.relative_to(self.project).as_posix(),
            "registered": True,
            "base": base_record(self.base),
        }
        write_json(self.run_root / "run.json", self.run)

    def test_runs_checkpoints_series_and_lora_models(self):
        runs = self.get(f"/v1/projects/{self.pid}/runs").json()["runs"]
        self.assertEqual([run["id"] for run in runs], ["run-1"])
        self.assertEqual(runs[0]["base_id"], "v5-small")
        listed = self.get(f"/v1/projects/{self.pid}/runs/run-1/checkpoints").json()["checkpoints"]
        self.assertEqual([entry["step"] for entry in listed], [4, 2])
        lora_models = self.get("/v1/lora-models").json()["lora_models"]
        self.assertEqual(
            [(v["id"], v["source"], v["step"]) for v in lora_models], [("run-1", "trained", 4)]
        )
        self.assertNotIn("adapter", lora_models[0])
        series = self.get(f"/v1/projects/{self.pid}/runs/run-1/series").json()
        self.assertEqual(series["points"], [])
        self.assertEqual(self.get(f"/v1/projects/{self.pid}/runs/nope").status_code, 404)

    def test_a_sample_during_training_pauses_it_once(self):
        manager = self.state.tasks
        task = manager.start(
            {"kind": "train", "project": str(self.project), "run": str(self.run_root)}
        )
        task.update(status=TaskState.RUNNING, step=4, total=10)
        answer = self.post(
            f"/v1/projects/{self.pid}/runs/run-1/sample", {"checkpoint": str(self.older)}
        )
        self.assertEqual(answer.status_code, 200)
        self.assertEqual(answer.json()["task_id"], task["id"])
        self.assertIsNotNone(manager.training_preview)
        self.assertTrue((manager.task_dir(task) / "stop").exists())
        again = self.post(f"/v1/projects/{self.pid}/runs/run-1/sample", {})
        self.assertEqual(again.status_code, 400)
        outside = self.post(
            f"/v1/projects/{self.pid}/runs/run-1/sample", {"checkpoint": str(self.root)}
        )
        self.assertEqual(outside.status_code, 400)
        # The paused run ends without its ordinary final sample; the interlude's sample starts.
        task["result"] = {"status": "stopped", "checkpoint": self.run["checkpoint"]}
        manager._finish(TaskState.STOPPED, "Saved")
        manager._deliver_finished()
        self.assertEqual(manager.current["kind"], "preview")
        self.assertEqual(len(manager.tasks), 2)
        self.assertEqual(self.payload()["request"]["lora_adapter"], str(self.older.resolve()))

    def test_a_run_that_ends_gets_a_sample_of_its_last_checkpoint(self):
        manager = self.state.tasks
        task = manager.start(
            {"kind": "train", "project": str(self.project), "run": str(self.run_root)}
        )
        task.update(status=TaskState.RUNNING, step=4, total=10)
        manager._finish(TaskState.STOPPED, "Saved")
        manager._deliver_finished()
        self.assertEqual(manager.current["kind"], "preview")
        self.assertEqual(
            self.payload()["request"]["lora_adapter"], str(self.project / self.run["checkpoint"])
        )

    def test_a_trained_model_shows_its_project_picture_and_carries_it(self):
        box = {"left": 0, "top": 0, "width": 1, "height": 1}
        source = picture(Path(self.temp.name) / "face.png", mode="RGBA")
        self.client.put(
            f"/v1/projects/{self.pid}/avatar", json={"path": str(source), **box}, headers=AUTH
        )
        lora_models = {v["id"]: v for v in self.get("/v1/lora-models").json()["lora_models"]}
        self.assertTrue(lora_models["run-1"]["avatar"])
        self.assertEqual(self.get("/v1/lora-models/run-1/avatar").status_code, 200)
        # Only an imported model has a picture of its own to change.
        refused = self.client.put(
            "/v1/lora-models/run-1/avatar", json={"path": str(source), **box}, headers=AUTH
        )
        self.assertEqual(refused.status_code, 409)
        package = Path(self.temp.name) / "kaede-LoRA.zip"
        self.post("/v1/lora-models/run-1/export", {"destination": str(package)})
        with zipfile.ZipFile(package) as archive:
            self.assertIn("avatar.png", archive.namelist())
        imported = self.post("/v1/lora-models/import", {"source": str(package)}).json()
        self.assertTrue(imported["avatar"])
        self.client.delete(f"/v1/lora-models/{imported['id']}/avatar", headers=AUTH)
        self.assertIsNone(self.get(f"/v1/lora-models/{imported['id']}").json()["avatar"])
        kept = self.post(
            f"/v1/projects/{self.pid}/runs/run-1/register",
            {"checkpoint": str(self.older), "name": "Kept"},
        ).json()["lora_model_id"]
        self.assertTrue(self.get(f"/v1/lora-models/{kept}").json()["avatar"])

    def test_register_a_checkpoint_as_a_lora_model_and_delete_the_run(self):
        answer = self.post(
            f"/v1/projects/{self.pid}/runs/run-1/register",
            {"checkpoint": str(self.older), "name": "Kept"},
        )
        self.assertEqual(answer.status_code, 200, answer.json())
        lora_model_id = answer.json()["lora_model_id"]
        lora_models = {v["id"]: v for v in self.get("/v1/lora-models").json()["lora_models"]}
        self.assertEqual(lora_models[lora_model_id]["source"], "imported")
        self.assertIsNone(lora_models[lora_model_id]["avatar"])
        renamed = self.client.patch(
            f"/v1/lora-models/{lora_model_id}", json={"name": "Renamed"}, headers=AUTH
        )
        self.assertEqual(renamed.json()["name"], "Renamed")
        blank = self.client.patch(
            f"/v1/lora-models/{lora_model_id}", json={"name": " \u3000"}, headers=AUTH
        )
        self.assertEqual(blank.status_code, 400)
        self.assertEqual(blank.json()["error"]["key"], "training.enter_a_name")
        self.assertEqual(self.get(f"/v1/lora-models/{lora_model_id}").json()["name"], "Renamed")
        deleted = self.client.delete(f"/v1/projects/{self.pid}/runs/run-1", headers=AUTH)
        self.assertEqual(deleted.status_code, 200)
        self.assertFalse(self.run_root.exists())
        self.assertEqual(
            self.client.delete(f"/v1/lora-models/{lora_model_id}", headers=AUTH).status_code, 200
        )
        self.assertEqual(self.get("/v1/lora-models").json()["lora_models"], [])


class GenerationTests(ServerCase):
    def setUp(self):
        super().setUp()
        install_base(self.root / "resources", "v5-small")
        ready = patch.object(model_files, "speech_ready", return_value=True)
        ready.start()

    def test_parameters_are_saved_per_lora_model_and_references_are_copied(self):
        reference = self.post("/v1/generation/references", {"path": str(FIXTURES / "basic.wav")})
        self.assertEqual(reference.status_code, 200)
        copy = Path(reference.json()["path"])
        self.assertTrue(copy.is_relative_to(self.root.resolve() / "references"))
        settings = self.get("/v1/generation/parameters").json()
        settings.update(steps=12, style_caption="静かに", references=[reference.json()])
        saved = self.client.put("/v1/generation/parameters", json=settings, headers=AUTH)
        self.assertEqual(saved.json()["steps"], 12)
        stored = read_json(self.root / "inference_settings.json")
        self.assertEqual(stored["references"][0]["path"], f"references/{copy.name}")
        self.assertEqual(self.get("/v1/generation/parameters").json()["style_caption"], "静かに")
        self.assertEqual(self.get("/v1/generation/parameters?lora_model_id=nope").status_code, 404)

    def test_generate_builds_the_request_from_the_page_settings(self):
        settings = self.get("/v1/generation/parameters").json()
        settings.update(seed=7, voice_caption="若い女性の声", cfg_tag=2)
        answer = self.post("/v1/generation", {"text": " こんにちは ", "settings": settings})
        self.assertEqual(answer.status_code, 200)
        payload = self.payload(answer.json()["task_id"])
        request = payload["request"]
        self.assertEqual((request["text"], request["seed"]), ("こんにちは", 7))
        self.assertEqual((request["voice_caption"], request["cfg_scale_tag"]), ("若い女性の声", 2))
        self.assertEqual(payload["base"], "v5-small")
        self.finish_current()
        references = [{"path": str(FIXTURES / "basic.wav")}]
        both = self.post(
            "/v1/generation",
            {"text": "a", "settings": {**settings, "references": references}},
        )
        self.assertEqual(both.status_code, 400)
        self.assertEqual(both.json()["error"]["key"], "page_generate.voice_caption_with_reference")
        self.assertEqual(
            self.post("/v1/generation", {"text": " ", "settings": settings}).status_code, 400
        )

    def test_batch_input_is_checked_and_started(self):
        parsed = self.post(
            "/v1/batch/parse",
            {"text": "text,file_name\nこんにちは,a\n,b\nはい,a", "format": "csv"},
        ).json()
        self.assertFalse(parsed["valid"])
        self.assertEqual(
            [item["problem"] is None for item in parsed["items"]], [True, False, False]
        )
        from_file = self.post("/v1/batch/parse", {"path": str(FIXTURES / "batch.csv")}).json()
        self.assertTrue(from_file["valid"], from_file)
        settings = self.get("/v1/generation/parameters").json()
        answer = self.post(
            "/v1/generation/batch",
            {"settings": settings, "items": [{"text": "一"}, {"text": "二", "file_name": "b"}]},
        )
        payload = self.payload(answer.json()["task_id"])
        self.assertEqual(payload["kind"], "batch")
        self.assertEqual(payload["request"]["num_candidates"], 1)
        self.assertEqual([item["text"] for item in payload["items"]], ["一", "二"])

    def test_reference_audio_is_served_by_file_name_from_the_references_folder(self):
        reference = self.post(
            "/v1/generation/references", {"path": str(FIXTURES / "basic.wav")}
        ).json()
        name = Path(reference["path"]).name
        whole = self.get(f"/v1/generation/references/{name}/audio")
        self.assertEqual(whole.status_code, 200)
        self.assertEqual(whole.headers["content-type"], "audio/wav")
        part = self.client.get(
            f"/v1/generation/references/{name}/audio", headers={**AUTH, "Range": "bytes=0-3"}
        )
        self.assertEqual(part.status_code, 206)
        self.assertEqual(part.content, b"RIFF")
        shutil.copyfile(FIXTURES / "basic.wav", self.root / "outside.wav")
        shutil.copyfile(FIXTURES / "basic.wav", self.root / "references" / "notes.txt")
        for unknown in ("missing.wav", "notes.txt", "..%2Foutside.wav", "..%5Coutside.wav"):
            with self.subTest(unknown):
                answer = self.get(f"/v1/generation/references/{unknown}/audio")
                self.assertEqual(answer.status_code, 404)

    def test_history_audio_supports_ranges_and_deleting(self):
        folder = self.root / "generations/rec-1"
        folder.mkdir(parents=True)
        shutil.copyfile(FIXTURES / "basic.wav", folder / "audio.wav")
        shutil.copyfile(FIXTURES / "basic.wav", folder / "candidate-1.wav")
        write_json(
            folder / "generation.json",
            {
                "created": "2026-12-01T00:00:00+00:00",
                "request": {"text": "こんにちは"},
                "audio": "audio.wav",
                "candidates": ["audio.wav", "candidate-1.wav"],
                "duration": 1.5,
                "lora_model_id": None,
            },
        )
        records = self.get("/v1/history").json()["records"]
        self.assertEqual([record["id"] for record in records], ["rec-1"])
        whole = self.get("/v1/history/rec-1/audio")
        self.assertEqual(whole.status_code, 200)
        part = self.client.get("/v1/history/rec-1/audio", headers={**AUTH, "Range": "bytes=0-3"})
        self.assertEqual(part.status_code, 206)
        self.assertEqual(part.content, b"RIFF")
        self.assertEqual(self.get("/v1/history/rec-1/audio?candidate=1").status_code, 200)
        self.assertEqual(self.get("/v1/history/rec-1/audio?candidate=5").status_code, 404)
        self.assertEqual(self.get("/v1/history/..%2Fsettings.json/audio").status_code, 404)
        exported = Path(self.temp.name) / "out.wav"
        self.post("/v1/history/rec-1/export", {"destination": str(exported)})
        self.assertTrue(exported.is_file())
        self.assertEqual(self.client.delete("/v1/history/rec-1", headers=AUTH).status_code, 200)
        self.assertFalse(folder.exists())

    def test_exported_speech_is_named_after_its_lora_model_line_and_time(self):
        for record_id in ("one", "two"):
            folder = self.root / "generations" / record_id
            folder.mkdir(parents=True)
            shutil.copyfile(FIXTURES / "voice_design.wav", folder / "audio.wav")
            write_json(
                folder / "generation.json",
                {
                    "id": record_id,
                    "created": datetime(2026, 1, 2, 3, 4, 5).astimezone().isoformat(),
                    "lora_model": "ひなた",
                    "lora_model_id": "v1",
                    "request": {"text": "おはよう、みんな。"},
                    "audio": str(folder / "audio.wav"),
                },
            )
        offered = self.get("/v1/history/one/export-name")
        self.assertEqual(offered.json(), {"name": "ひなた_20260102-030405.wav"})
        self.client.patch("/v1/settings", json={"export_line_names": True}, headers=AUTH)
        offered = self.get("/v1/history/one/export-name", params={"candidate": 1})
        self.assertEqual(
            offered.json(), {"name": "ひなた_おはよう、みんな。_20260102-030405 2.wav"}
        )
        out = Path(self.temp.name) / "out"
        answer = self.post(
            "/v1/history/export", {"record_ids": ["one", "two", "one"], "folder": str(out)}
        )
        self.assertEqual(
            [Path(path).name for path in answer.json()["files"]],
            [
                "ひなた_おはよう、みんな。_20260102-030405.wav",
                "ひなた_おはよう、みんな。_20260102-030405 2.wav",
            ],
        )
        self.assertEqual(self.get("/v1/history/none/export-name").status_code, 404)

    def test_history_records_are_removed_together(self):
        for name in ("rec-1", "rec-2", "rec-3"):
            write_json(
                self.root / f"generations/{name}/generation.json",
                {"created": f"2026-12-01T00:00:0{name[-1]}+00:00", "request": {"text": name}},
            )
        answer = self.post(
            "/v1/history/remove", {"record_ids": ["rec-1", "rec-3", "rec-1", "..", "missing"]}
        ).json()
        # "missing" has nothing on disk to delete; ".." is refused and left in place.
        self.assertEqual(answer, {"count": 3, "failed": [".."]})
        records = self.get("/v1/history").json()["records"]
        self.assertEqual([record["id"] for record in records], ["rec-2"])


class FollowUpTests(ServerCase):
    def setUp(self):
        super().setUp()
        install_base(self.root / "resources", "v5-small")
        pid = self.post("/v1/projects", {"name": "LoraModel"}).json()["id"]
        self.pid = pid
        self.project = Path(self.get(f"/v1/projects/{pid}").json()["root"])
        self.events = []
        self.state.tasks.event_listeners.append(
            lambda task, event, fields: self.events.append((task["id"], event, fields))
        )

    def finish_preprocessing(self):
        answer = self.post(
            f"/v1/projects/{self.pid}/initialize", {"train": {"name": "Run", "values": {}}}
        )
        task = self.state.tasks.find(answer.json()["task_id"])
        self.state.tasks._finish(TaskState.COMPLETED, "done")
        return task

    def test_deleting_files_is_refused_while_a_task_runs(self):
        lora_model = self.root / "lora_models/kept"
        lora_model.mkdir(parents=True)
        write_json(lora_model / "lora_model.json", {"name": "Kept"})
        running = self.state.tasks.start({"kind": "generate"})
        answer = self.client.delete("/v1/lora-models/kept", headers=AUTH)
        self.assertEqual(answer.status_code, 409)
        self.assertEqual(answer.json()["error"]["key"], "api.busy")
        self.assertEqual(answer.json()["task_id"], running["id"])
        self.assertTrue(lora_model.is_dir())
        self.finish_current()
        self.assertEqual(self.client.delete("/v1/lora-models/kept", headers=AUTH).status_code, 200)
        self.assertFalse(lora_model.exists())

    def test_training_after_preprocessing_waits_for_a_held_project(self):
        import threading

        from irodori_tts.desktop.storage import project_lock

        created = self.project / "runs/run"
        released = threading.Event()

        def hold():
            with project_lock(self.project):
                released.wait(5)

        holder = threading.Thread(target=hold)
        holder.start()
        time.sleep(0.1)
        threading.Timer(0.5, released.set).start()
        task = self.finish_preprocessing()
        with patch("irodori_tts.server.state.create_run", return_value=created):
            self.state.tasks._deliver_finished()
        holder.join()
        self.assertEqual(self.state.tasks.current["kind"], "train")
        self.assertEqual(self.payload()["run"], str(created))
        self.assertNotIn(
            "error", [event for task_id, event, _ in self.events if task_id == task["id"]]
        )

    def test_training_that_cannot_start_after_preprocessing_says_why(self):
        import threading

        from irodori_tts.desktop.storage import project_lock

        released = threading.Event()

        def hold():
            with project_lock(self.project):
                released.wait(5)

        holder = threading.Thread(target=hold)
        holder.start()
        time.sleep(0.1)
        task = self.finish_preprocessing()
        try:
            with patch("irodori_tts.server.state.PROJECT_LOCK_WAIT", 0.3):
                self.state.tasks._deliver_finished()
        finally:
            released.set()
            holder.join()
        errors = [
            fields
            for task_id, event, fields in self.events
            if (task_id, event) == (task["id"], "error")
        ]
        self.assertEqual(len(errors), 1)
        message = errors[0]["message"]
        self.assertEqual(message.key, "tasks.training_did_not_start")
        self.assertEqual(message.params["reason"].key, "storage.a_project_task_is_running_wait_for")
        self.assertIs(self.state.tasks.current, task)

    def training_errors(self, task):
        return [
            fields["message"]
            for task_id, event, fields in self.events
            if (task_id, event) == (task["id"], "error")
        ]

    def create_empty_run(self, meanwhile):
        run = self.project / "runs/run"

        def create(*_args):
            run.mkdir(parents=True)
            write_json(run / "run.json", {"checkpoint": None})
            meanwhile()
            return run

        return run, patch("irodori_tts.server.state.create_run", side_effect=create)

    def test_no_task_overtakes_the_training_that_follows_preprocessing(self):
        answers = []

        def recommend():
            answers.append(self.post(f"/v1/projects/{self.pid}/recommend", {"settings": {}}))

        project = json.loads((self.project / "project.json").read_text("utf-8"))
        project["materials"] = [{"included": True}]
        task = self.finish_preprocessing()
        run, creating = self.create_empty_run(recommend)
        with (
            creating,
            patch("irodori_tts.server.routes.training.load_project", return_value=project),
        ):
            # Once as the preprocessing ends, once while the run is being created.
            recommend()
            listed = self.get("/v1/tasks").json()["tasks"][0]
            self.state.tasks._deliver_finished()
        self.assertEqual([answer.status_code for answer in answers], [409, 409])
        self.assertEqual((listed["status"], listed["continuing"]), ("completed", True))
        self.assertEqual(self.state.tasks.current["kind"], "train")
        self.assertEqual(self.payload()["run"], str(run))
        self.assertEqual(self.training_errors(task), [])
        self.finish_current()
        self.assertFalse(self.state.tasks.busy)

    def test_a_stop_before_the_training_starts_leaves_no_run(self):
        task = self.finish_preprocessing()
        run, creating = self.create_empty_run(self.state.tasks.stop)
        with creating:
            self.state.tasks._deliver_finished()
        self.assertFalse(run.exists())
        self.assertFalse(self.state.tasks.busy)
        self.assertEqual(task["status"], TaskState.COMPLETED)
        self.assertEqual(self.training_errors(task), [])
        self.assertIn((task["id"], "cancelled"), [event[:2] for event in self.events])

    def test_a_training_that_cannot_start_frees_the_lane(self):
        task = self.finish_preprocessing()
        with patch("irodori_tts.server.state.create_run", side_effect=OSError("disk full")):
            self.state.tasks._deliver_finished()
        self.assertEqual(len(self.training_errors(task)), 1)
        self.assertFalse(self.state.tasks.busy)


class TaskRouteTests(ServerCase):
    def test_list_busy_cancel_force_stop_and_retry(self):
        manager = self.state.tasks
        task = manager.start({"kind": "generate", "output": "x"})
        task["status"] = TaskState.RUNNING
        busy = self.get("/v1/tasks/busy").json()
        self.assertTrue(busy["busy"])
        self.assertEqual(busy["task"]["id"], task["id"])
        self.assertEqual(self.get("/v1/tasks").json()["tasks"][0]["id"], task["id"])
        detail = self.get(f"/v1/tasks/{task['id']}/detail").json()
        self.assertEqual(detail["message"], {"key": "tasks.preparing", "params": {}})
        cancelled = self.post(f"/v1/tasks/{task['id']}/cancel")
        self.assertEqual(cancelled.status_code, 200)
        self.assertEqual(task["status"], TaskState.STOP_REQUESTED)
        with patch.object(manager, "_owned_process", return_value=None):
            self.assertEqual(self.post(f"/v1/tasks/{task['id']}/force-stop").status_code, 200)
            manager.poll()
        self.assertEqual(task["status"], TaskState.INTERRUPTED)
        self.assertEqual(self.post(f"/v1/tasks/{task['id']}/cancel").status_code, 409)
        self.assertEqual(self.post("/v1/tasks/nope/cancel").status_code, 404)
        retried = self.post(f"/v1/tasks/{task['id']}/retry").json()
        payload = self.payload(retried["task_id"])
        self.assertNotEqual(payload["output"], "x")
        self.assertEqual(self.get(f"/v1/tasks/{task['id']}/log").json(), {"text": ""})

    def test_a_retried_sample_finds_a_recording_that_moved_since(self):
        root = create_project(self.root / "projects", "千世")
        (root / "recordings/a.wav").write_bytes(b"audio")
        project = load_project(root)
        project["materials"] = [
            {"id": "0" * 32, "file_name": "a", "path": "recordings/a.wav", "included": True}
        ]
        save_project(root, project)
        old = str(root / "source" / f"{'0' * 32}.wav")
        manager = self.state.tasks
        task = manager.start({"kind": "generate", "output": "x", "request": {"ref_wavs": [old]}})
        task["status"] = TaskState.INTERRUPTED
        manager.process = None
        retried = self.post(f"/v1/tasks/{task['id']}/retry").json()
        request = self.payload(retried["task_id"])["request"]
        self.assertEqual(request["ref_wavs"], [str(root / "recordings/a.wav")])


class EventStreamTests(ServerCase):
    fake_worker = True
    poll = True

    def test_events_of_a_fake_worker_reach_the_stream(self):
        with self.client.websocket_connect(f"/events?token={TOKEN}") as socket:
            task = self.state.tasks.start(
                {
                    "kind": "initialize",
                    "fake": {
                        "events": [
                            ["progress", {"step": 1, "total": 2, "phase": "encode"}],
                            ["error", {"message": "plain failure"}],
                        ]
                    },
                }
            )
            seen = []
            while not seen or seen[-1]["event"] != "error":
                seen.append(json.loads(socket.receive_text()))
        self.assertEqual(
            [event["event"] for event in seen], ["queued", "running", "progress", "error"]
        )
        for event in seen:
            self.assertEqual((event["task_id"], event["kind"]), (task["id"], "initialize"))
        self.assertEqual(seen[0]["message"], {"key": "tasks.preparing", "params": {}})
        self.assertEqual((seen[2]["step"], seen[2]["total"]), (1, 2))
        self.assertEqual(seen[3]["message"], "plain failure")
        deadline = time.monotonic() + 10
        while self.state.tasks.process is not None and time.monotonic() < deadline:
            time.sleep(0.05)

    def wait_for(self, condition, timeout=20):
        deadline = time.monotonic() + timeout
        while not condition() and time.monotonic() < deadline:
            time.sleep(0.05)
        self.assertTrue(condition())

    def test_a_download_and_compute_work_run_at_once(self):
        result = ["result", {"result": {"status": "completed"}}]
        with patch("irodori_tts.server.tasks.require_ready"):
            download = self.state.start({"kind": "models", "fake": {"wait_stop": True}})
            # Each task has a process of its own, and either may be the first to start.
            self.wait_for(lambda: download["status"] == TaskState.RUNNING)
            compute = self.state.start({"kind": "initialize", "fake": {"events": [result]}})
            self.wait_for(lambda: compute["status"] == TaskState.COMPLETED)
            self.assertEqual(download["status"], TaskState.RUNNING)
            self.state.downloads.stop()
            self.wait_for(lambda: download["status"] == TaskState.STOPPED)
            # A download that a compute task waited for hands it on when it completes.
            chained = self.state.start(
                {
                    "kind": "models",
                    "fake": {"events": [result]},
                    "then": {"kind": "initialize", "fake": {"events": [result]}},
                }
            )
            self.wait_for(lambda: self.state.tasks.current is not compute)
        follow = self.state.tasks.current
        self.assertEqual((chained["status"], follow["kind"]), (TaskState.COMPLETED, "initialize"))
        self.wait_for(lambda: follow["status"] == TaskState.COMPLETED)
        self.wait_for(lambda: self.state.downloads.process is None)
        self.wait_for(lambda: self.state.tasks.process is None)


class ExternalPortTests(ServerCase):
    def setUp(self):
        import socket

        with socket.socket() as probe:
            probe.bind(("127.0.0.1", 0))
            self.port = probe.getsockname()[1]
        super().setUp()

    def test_the_external_api_answers_without_a_token_on_its_own_port(self):
        import urllib.error
        import urllib.request

        # The settings switch it on: the backend started it with its own server.
        self.client.patch(
            "/v1/settings", json={"api_enabled": True, "api_port": self.port}, headers=AUTH
        )
        base = f"http://127.0.0.1:{self.port}"
        with urllib.request.urlopen(f"{base}/v1/status", timeout=10) as response:
            body = json.loads(response.read())
        self.assertEqual((body["app"], body["busy"]), ("Irodori TTS Desktop", False))
        request = urllib.request.Request(
            f"{base}/v1/generate", data=b"{}", method="POST", headers={"Content-Type": "text/plain"}
        )
        with self.assertRaises(urllib.error.HTTPError) as refused:
            urllib.request.urlopen(request, timeout=10)
        self.assertEqual(refused.exception.code, 400)
        self.assertIsInstance(json.loads(refused.exception.read())["error"], str)
        # A client that is still sending when it is refused gets to read why.
        for path, headers, size, status in (
            ("/v1/generate", {"Content-Type": "text/plain"}, 2, 400),
            ("/v1/generate", {"Content-Type": "application/json", "Host": "example.org"}, 2, 403),
            ("/nope", {"Content-Type": "application/json"}, 2, 404),
        ):
            with self.subTest(status=status):
                connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
                self.addCleanup(connection.close)
                connection.putrequest("POST", path, skip_host="Host" in headers)
                for name, value in {**headers, "Connection": "close"}.items():
                    connection.putheader(name, value)
                connection.putheader("Content-Length", str(size))
                connection.endheaders()
                time.sleep(0.1)
                connection.send(b"x" * size)
                time.sleep(0.1)
                answer = connection.getresponse()
                self.assertEqual(answer.status, status)
                self.assertIsInstance(json.loads(answer.read())["error"], str)
        # Switched off, it stops listening.
        self.client.patch("/v1/settings", json={"api_enabled": False}, headers=AUTH)
        with self.assertRaises(OSError):
            urllib.request.urlopen(f"{base}/v1/status", timeout=3)


class RouteTests(unittest.TestCase):
    def test_the_two_apis_give_the_lora_models_each_in_its_own_shape(self):
        from irodori_tts.server.app import create_external_app

        with tempfile.TemporaryDirectory() as folder:
            state = ServerState(Path(folder))
            schemas = {
                name: app.openapi()["paths"]["/v1/lora-models"]["get"]["responses"]["200"][
                    "content"
                ]
                for name, app in {
                    "own": create_app(state, TOKEN, poll=False),
                    "external": create_external_app(state),
                }.items()
            }
        names = {
            name: content["application/json"]["schema"]["$ref"].rpartition("/")[2]
            for name, content in schemas.items()
        }
        self.assertEqual(names, {"own": "LoraModelList", "external": "LoraModelsResponse"})

    def test_no_path_is_answered_by_two_routes(self):
        from irodori_tts.server.app import create_external_app

        with tempfile.TemporaryDirectory() as folder:
            state = ServerState(Path(folder))
            for app in (create_app(state, TOKEN, poll=False), create_external_app(state)):
                seen = [
                    (method, route.path)
                    for route in app.routes
                    for method in getattr(route, "methods", None) or ()
                ]
                self.assertEqual(len(seen), len(set(seen)))


class StartupTests(unittest.TestCase):
    def test_the_server_prints_its_port_when_it_listens(self):
        with tempfile.TemporaryDirectory() as folder:
            data = Path(folder) / "data"
            command = [
                sys.executable,
                "-m",
                "irodori_tts.server",
                "--host",
                "127.0.0.1",
                "--port",
                "0",
                "--token",
                TOKEN,
                "--data-dir",
                str(data),
            ]
            with managed_process(
                command,
                cwd=REPO,
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
                env={**os.environ, "PYTHONUNBUFFERED": "1"},
            ) as process:
                line = process.stdout.readline()
                ready = json.loads(line)
                self.assertEqual(ready["event"], "ready")
                self.assertGreater(ready["port"], 0)
                import urllib.request

                request = urllib.request.Request(
                    f"http://127.0.0.1:{ready['port']}/v1/status", headers=AUTH
                )
                with urllib.request.urlopen(request, timeout=10) as response:
                    self.assertTrue(json.loads(response.read())["ready"])
            self.assertTrue((data / "logs").is_dir())
            # The ended process lets go of its crash log a moment later.
            deadline = time.monotonic() + 10
            while True:
                try:
                    shutil.rmtree(data)
                    break
                except PermissionError:
                    if time.monotonic() > deadline:
                        raise
                    time.sleep(0.1)

    def test_the_token_is_required(self):
        result = run_process(
            [sys.executable, "-m", "irodori_tts.server", "--port", "0"],
            timeout=60,
            capture_output=True,
            cwd=REPO,
            env={key: value for key, value in os.environ.items() if key != "IRODORI_BACKEND_TOKEN"},
        )
        self.assertNotEqual(result.returncode, 0)


if __name__ == "__main__":
    unittest.main()
