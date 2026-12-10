"""The local HTTP API: request building, routing and validation without sockets, and one
real-socket round trip through the GUI-thread bridge."""

from __future__ import annotations

import json
import shutil
import socket
import tempfile
import threading
import unittest
import urllib.error
import urllib.request
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from PySide6.QtCore import QObject
from PySide6.QtWidgets import QApplication

from irodori_tts.desktop import api, generation_request, model_files
from irodori_tts.desktop.messages import BusinessError, render
from irodori_tts.desktop.storage import write_json


def base(identifier="base", variants=(), has_standard=True):
    return SimpleNamespace(
        id=identifier,
        name=identifier.title(),
        variants=set(variants),
        catalog=None,
        has_standard=has_standard,
    )


def settings(**values):
    return {"references": [], "trim_tail": True, **values}


class RequestBuildingTests(unittest.TestCase):
    def build(self, **values):
        defaults = {"text": "こんにちは", "voice": None, "model": None, "steps_when_fast": 8}
        return generation_request.build_request(
            settings(**values.pop("settings", {})), **{**defaults, **values}
        )

    def test_defaults_match_the_pages_unset_settings(self):
        request = self.build()
        self.assertEqual(request["num_steps"], 40)
        self.assertIsNone(request["seed"])
        self.assertIsNone(request["seconds"])
        self.assertIsNone(request["voice_caption"])
        self.assertIsNone(request["style_caption"])
        self.assertNotIn("no_ref", request)
        self.assertIsNone(request["ref_wavs"])
        self.assertIsNone(request["speaker_kv_scale"])
        self.assertTrue(request["trim_tail"])
        self.assertEqual(
            [request[f"cfg_scale_{name}"] for name in ("text", "voice", "style", "tag", "speaker")],
            [3.0, 3.0, 5.0, 5.0, 5.0],
        )
        self.assertIsNone(request["lora_adapter"])

    def test_settings_map_to_request_fields(self):
        request = self.build(
            settings={
                "voice_caption": " 若い女性の声 ",
                "style_caption": " 明るく ",
                "cfg_voice": 2.5,
                "cfg_style": 4.0,
                "cfg_tag": 1.0,
                "seed": 7,
                "steps": 12,
                "speaker_strength": 1.5,
                "cfg_text": 2.0,
                "trim_tail": False,
            },
            voice={"adapter": "voice-folder"},
        )
        self.assertEqual(request["voice_caption"], "若い女性の声")
        self.assertEqual(request["style_caption"], "明るく")
        self.assertEqual(
            [request[f"cfg_scale_{name}"] for name in ("voice", "style", "tag")], [2.5, 4.0, 1.0]
        )
        self.assertEqual(request["seed"], 7)
        self.assertEqual(request["num_steps"], 12)
        self.assertEqual(request["speaker_kv_scale"], 1.5)
        self.assertEqual(request["cfg_scale_text"], 2.0)
        self.assertFalse(request["trim_tail"])
        self.assertEqual(request["lora_adapter"], "voice-folder")

    def test_the_fast_model_takes_its_own_steps_and_skips_speaker_scaling(self):
        request = self.build(model=model_files.FAST, settings={"steps": 40, "speaker_strength": 2})
        self.assertEqual(request["num_steps"], 8)
        self.assertIsNone(request["speaker_kv_scale"])

    def test_malformed_numbers_take_the_default(self):
        request = self.build(settings={"steps": "many", "seed": True})
        self.assertEqual(request["num_steps"], 40)
        self.assertIsNone(request["seed"])

    def test_references_must_exist(self):
        with tempfile.TemporaryDirectory() as folder:
            wav = Path(folder) / "ref.wav"
            wav.write_bytes(b"x")
            request = self.build(settings={"references": [{"path": str(wav)}]})
            self.assertEqual(request["ref_wavs"], [str(wav)])
            with self.assertRaises(BusinessError):
                self.build(settings={"references": [{"path": str(wav) + ".missing"}]})

    def test_reference_audio_and_a_voice_caption_cannot_be_combined(self):
        with tempfile.TemporaryDirectory() as folder:
            wav = Path(folder) / "ref.wav"
            wav.write_bytes(b"x")
            with self.assertRaises(BusinessError):
                self.build(settings={"references": [str(wav)], "voice_caption": "声"})
            request = self.build(
                settings={
                    "references": [str(wav)],
                    "voice_caption": "  ",
                    "style_caption": "ゆっくり",
                }
            )
            self.assertEqual(request["style_caption"], "ゆっくり")
            payload = {
                "voice_id": None,
                "voice_name": "V",
                "base": "a",
                "model": None,
                "output": Path("out"),
                "batch": "b1",
            }
            with self.assertRaises(BusinessError):
                generation_request.task_payload(
                    "batch", request, items=[{"text": "a", "voice_caption": "声"}], **payload
                )

    def test_length_is_limited_to_one_clip(self):
        self.assertEqual(self.build(settings={"seconds": 60})["seconds"], 60)
        for seconds in (60.5, -1):
            with self.subTest(seconds=seconds), self.assertRaises(BusinessError):
                self.build(settings={"seconds": seconds})

    def test_a_training_sample_takes_one_voice_source(self):
        request = generation_request.preview_request(
            "adapter", "はい", reference="ref.wav", voice_caption="声"
        )
        self.assertEqual(request["ref_wavs"], ["ref.wav"])
        self.assertNotIn("voice_caption", request)
        request = generation_request.preview_request("adapter", "はい", voice_caption=" 声 ")
        self.assertEqual(request["voice_caption"], "声")
        self.assertNotIn("ref_wavs", request)
        self.assertEqual(request["lora_adapter"], "adapter")

    def test_text_is_stripped_and_limited(self):
        self.assertEqual(generation_request.check_text("  はい "), "はい")
        with self.assertRaises(BusinessError):
            generation_request.check_text("  \n")
        with self.assertRaises(BusinessError):
            generation_request.check_text("あ" * 5001)

    def test_base_and_model_resolution(self):
        bases = [base("a"), base("b", [model_files.FAST])]
        self.assertEqual(generation_request.resolve_base(None, bases, "b"), "b")
        self.assertEqual(generation_request.resolve_base(None, bases, "gone"), "a")
        self.assertEqual(generation_request.resolve_base({"base_id": "a"}, bases, "b"), "a")
        self.assertIsNone(generation_request.resolve_base({"base_id": None}, bases, "b"))
        self.assertEqual(
            generation_request.resolve_model(model_files.FAST, bases, "b"), model_files.FAST
        )
        self.assertIsNone(generation_request.resolve_model(model_files.FAST, bases, "a"))
        self.assertIsNone(generation_request.resolve_model("unknown", bases, "b"))

    def test_a_base_with_variants_only_uses_one_of_them(self):
        both = base("c", [model_files.FAST, model_files.LOW_VRAM], has_standard=False)
        fast = base("d", [model_files.FAST], has_standard=False)
        bases = [both, fast]
        resolve = generation_request.resolve_model
        self.assertEqual(resolve(None, bases, "c"), model_files.LOW_VRAM)
        self.assertEqual(resolve(model_files.FAST, bases, "c"), model_files.FAST)
        self.assertEqual(resolve(model_files.LOW_VRAM, bases, "d"), model_files.FAST)
        self.assertIsNone(resolve(model_files.FAST, bases, "gone"))

    def test_a_model_the_card_cannot_hold_gives_way_to_the_low_vram_one(self):
        small = base("v5-small", [model_files.LOW_VRAM])
        alone = base("v5-small")
        resolve = generation_request.resolve_model
        # The standard model needs about 7 GB, the low video memory one about 5.
        self.assertEqual(resolve(None, [small], "v5-small", 6), model_files.LOW_VRAM)
        self.assertIsNone(resolve(None, [small], "v5-small", 8))
        self.assertIsNone(resolve(None, [small], "v5-small", None))
        # Without the low video memory model nothing takes the standard one's place.
        self.assertIsNone(resolve(None, [alone], "v5-small", 6))
        # Neither fits: the chosen one stays.
        self.assertIsNone(resolve(None, [small], "v5-small", 4))

    def test_a_voice_without_a_base_is_not_ready(self):
        voice = {"base_id": None, "base_problem": "no base"}
        with self.assertRaises(BusinessError):
            generation_request.check_ready(True, voice)
        with self.assertRaises(BusinessError):
            generation_request.check_ready(False, None)
        generation_request.check_ready(True, {"base_id": "a"})

    def test_task_payloads(self):
        generate = generation_request.task_payload(
            "generate",
            {"text": "a"},
            voice_id=None,
            voice_name="Default",
            base="a",
            model=None,
            output=Path("out"),
        )
        self.assertEqual(generate["kind"], "generate")
        self.assertNotIn("items", generate)
        batch = generation_request.task_payload(
            "batch",
            {"text": ""},
            voice_id="v",
            voice_name="V",
            base="a",
            model=None,
            output=Path("out"),
            batch="b1",
            items=[{"text": "a"}],
        )
        self.assertEqual((batch["batch"], batch["items"]), ("b1", [{"text": "a"}]))


class FakeTasks:
    def __init__(self, root):
        self.root = root
        self.tasks = []
        self.current = None
        self.started = []
        self.stopped = 0

    @property
    def busy(self):
        return self.current is not None and self.current["status"] in api.ACTIVE_STATES

    def start(self, payload):
        task = {
            "id": f"task-{len(self.tasks) + 1}",
            "kind": payload["kind"],
            "status": "preparing",
            "step": 0,
            "total": 0,
            "message": "Preparing",
        }
        self.started.append(payload)
        self.tasks.insert(0, task)
        self.current = task
        return task

    def stop(self):
        self.stopped += 1


class FakeGeneration:
    def __init__(self, saved):
        self.saved = saved

    def save_parameters(self):
        pass

    def saved_parameters(self, voice_id):
        return self.saved.get(voice_id)

    def located_references(self, items):
        return [{**item, "path": item["path"]} for item in items]


class FakeHost(QObject):
    def __init__(self, root, saved=None):
        super().__init__()
        self.store = SimpleNamespace(root=root, settings={"generation_base": "base"})
        self.resource_root = root / "resources"
        self.tasks = FakeTasks(root)
        self.generation = FakeGeneration(saved or {})
        self.voices = {
            "voice-1": {"name": "Voice One", "adapter": "adapter-1", "base_id": "base"},
            "voice-2": {
                "name": "No base",
                "adapter": "adapter-2",
                "base_id": None,
                "base_problem": "No base",
            },
        }

    def bases(self):
        return [base("base", [model_files.FAST])]

    def card_memory(self):
        return None

    def voice_entries(self):
        return self.voices


def direct(function):
    return function()


class HandlerTests(unittest.TestCase):
    def setUp(self):
        self.folder = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.folder, True)
        patcher = patch.object(model_files, "speech_ready", return_value=True)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.host = FakeHost(self.folder)
        self.handlers = api.Handlers(api.Service(self.host), direct)

    def call(self, method, path, body=None):
        return self.handlers.dispatch(method, path, body)

    def test_status_and_voices(self):
        status, body = self.call("GET", "/v1/status")
        self.assertEqual(status, 200)
        self.assertEqual((body["busy"], body["task"], body["speech_ready"]), (False, None, True))
        status, body = self.call("GET", "/v1/voices")
        self.assertEqual([voice["id"] for voice in body["voices"]], [None, "voice-1", "voice-2"])
        self.assertEqual(body["voices"][1]["base"], "Base")
        self.assertFalse(body["voices"][2]["ready"])

    def test_unknown_paths_and_methods(self):
        self.assertEqual(self.call("GET", "/nope")[0], 404)
        self.assertEqual(self.call("POST", "/v1/status")[0], 405)
        self.assertEqual(self.call("GET", "/v1/generate")[0], 405)
        self.assertIn("error", self.call("GET", "/nope")[1])

    def test_generate_starts_a_task_with_the_voices_saved_settings(self):
        self.host.generation.saved = {
            "voice-1": {"steps": 20, "style_caption": "saved", "cfg_text": 2.5}
        }
        status, body = self.call(
            "POST",
            "/v1/generate",
            {"text": " こんにちは ", "voice_id": "voice-1", "seed": 3, "num_steps": 10},
        )
        self.assertEqual((status, body), (200, {"task_id": "task-1"}))
        payload = self.host.tasks.started[0]
        request = payload["request"]
        self.assertEqual(payload["kind"], "generate")
        self.assertEqual(payload["voice_id"], "voice-1")
        self.assertEqual(payload["base"], "base")
        self.assertEqual(request["text"], "こんにちは")
        self.assertEqual(request["style_caption"], "saved")
        self.assertEqual(request["num_steps"], 10)
        self.assertEqual(request["cfg_scale_text"], 2.5)
        self.assertEqual(request["seed"], 3)
        self.assertEqual(request["lora_adapter"], "adapter-1")
        self.assertEqual(Path(payload["output"]).parent, self.folder / "generations")

    def test_generate_uses_the_default_voice_without_a_voice_id(self):
        status, _ = self.call("POST", "/v1/generate", {"text": "はい"})
        self.assertEqual(status, 200)
        payload = self.host.tasks.started[0]
        self.assertIsNone(payload["voice_id"])
        self.assertIsNone(payload["request"]["lora_adapter"])

    def test_generate_validation(self):
        cases = [
            {},
            {"text": 5},
            {"text": "  "},
            {"text": "あ" * 5001},
            {"text": "a", "voice_id": "missing"},
            {"text": "a", "voice_id": "voice-2"},
            {"text": "a", "seed": "x"},
            {"text": "a", "seed": True},
            {"text": "a", "voice_caption": 3},
            {"text": "a", "style_caption": 3},
            {"text": "a", "trim_tail": "yes"},
        ]
        for body in cases:
            with self.subTest(body=body):
                status, answer = self.call("POST", "/v1/generate", body)
                self.assertEqual(status, 400)
                self.assertTrue(answer["error"])
        self.assertEqual(self.host.tasks.started, [])

    def test_numeric_settings_follow_the_pages_ranges(self):
        bad = [
            ("seed", -2),
            ("seed", 2147483648),
            ("seed", 1.5),
            ("steps", 0),
            ("steps", 201),
            ("num_candidates", 5),
            ("num_candidates", 2.0),
            ("seconds", 61),
            ("duration_scale", 0.1),
            ("cfg_text", 16),
            ("cfg_voice", -1),
            ("cfg_style", 16),
            ("cfg_tag", -1),
            ("cfg_speaker", float("inf")),
            ("speaker_strength", 2),
            ("speaker_strength", float("nan")),
        ]
        for field, value in bad:
            with self.subTest(field=field, value=value):
                status, _ = self.call("POST", "/v1/generate", {"text": "a", field: value})
                self.assertEqual(status, 400)
        self.assertEqual(self.host.tasks.started, [])
        good = {
            "seed": 2147483647,
            "steps": 200,
            "num_candidates": 4,
            "seconds": 60,
            "duration_scale": 3,
            "cfg_text": 15,
            "speaker_strength": 1.5,
        }
        self.assertEqual(self.call("POST", "/v1/generate", {"text": "a", **good})[0], 200)

    def test_generate_while_busy_answers_409_with_the_current_task(self):
        self.call("POST", "/v1/generate", {"text": "a"})
        status, body = self.call("POST", "/v1/generate", {"text": "b"})
        self.assertEqual(status, 409)
        self.assertEqual(body["task_id"], "task-1")
        self.assertEqual(len(self.host.tasks.started), 1)

    def test_speech_models_must_be_installed(self):
        with patch.object(model_files, "speech_ready", return_value=False):
            status, _ = self.call("POST", "/v1/generate", {"text": "a"})
        self.assertEqual(status, 400)

    def test_batch_builds_items_and_forces_one_candidate(self):
        status, body = self.call(
            "POST",
            "/v1/batch",
            {
                "items": [{"text": "一", "style_caption": "c", "file_name": "first"}, "二"],
                "num_candidates": 3,
                "seed": 5,
            },
        )
        self.assertEqual(status, 200)
        payload = self.host.tasks.started[0]
        self.assertEqual(payload["kind"], "batch")
        self.assertEqual(
            payload["items"],
            [
                {"text": "一", "voice_caption": None, "style_caption": "c", "file_name": "first"},
                {"text": "二", "voice_caption": None, "style_caption": None, "file_name": None},
            ],
        )
        self.assertEqual(payload["request"]["num_candidates"], 1)
        self.assertEqual(payload["request"]["seed"], 5)
        self.assertEqual(Path(payload["output"]).name, payload["batch"])

    def test_batch_validation_names_the_item(self):
        for items in (
            None,
            [],
            [5],
            [{"text": 1}],
            [{"text": "a", "file_name": 3}],
        ):
            with self.subTest(items=items):
                self.assertEqual(self.call("POST", "/v1/batch", {"items": items})[0], 400)
        status, body = self.call(
            "POST",
            "/v1/batch",
            {
                "items": [
                    {"text": "a", "file_name": "x"},
                    {"text": ""},
                    {"text": "b", "file_name": "x"},
                ]
            },
        )
        self.assertEqual(status, 400)
        self.assertEqual(
            body["error"],
            render(api.t("api.item_problem", index=2, problem=api.t("batch.text_is_empty"))),
        )
        status, body = self.call(
            "POST",
            "/v1/batch",
            {"items": [{"text": "a", "file_name": "x"}, {"text": "b", "file_name": "x"}]},
        )
        self.assertEqual(status, 400)
        self.assertEqual(self.host.tasks.started, [])

    def test_task_reports_progress_and_records(self):
        self.call("POST", "/v1/generate", {"text": "a"})
        task = self.host.tasks.current
        task.update(step=5, total=20, message="Working", status="running")
        status, body = self.call("GET", "/v1/tasks/task-1")
        self.assertEqual((status, body["status"], body["progress"]), (200, "running", 0.25))
        self.assertNotIn("records", body)
        record = {
            "id": "20260101-000000-abcd",
            "request": {"text": "a"},
            "duration": 1.5,
            "seed": 1,
        }
        task.update(status="completed", result=record)
        body = self.call("GET", "/v1/tasks/task-1")[1]
        self.assertEqual(body["records"][0]["audio_url"], "/v1/audio/20260101-000000-abcd")
        self.assertEqual(body["records"][0]["duration"], 1.5)
        task["result"] = {"records": [record, {**record, "id": "x-002", "batch": {"index": 2}}]}
        records = self.call("GET", "/v1/tasks/task-1")[1]["records"]
        self.assertEqual([entry["id"] for entry in records], [record["id"], "x-002"])
        self.assertEqual(records[1]["batch"], {"index": 2})
        self.assertEqual(self.call("GET", "/v1/tasks/unknown")[0], 404)

    def test_a_stopped_batch_reports_the_items_it_finished(self):
        self.call("POST", "/v1/batch", {"items": [{"text": "a"}, {"text": "b"}, {"text": "c"}]})
        task = self.host.tasks.current
        task.update(status="stopped", batch="b1")
        history = [
            {"id": "r2", "request": {"text": "b"}, "batch": {"id": "b1", "index": 2}},
            {"id": "other", "request": {"text": "x"}, "batch": {"id": "b0", "index": 1}},
            {"id": "r1", "request": {"text": "a"}, "batch": {"id": "b1", "index": 1}},
        ]
        self.host.store.history = lambda: history
        records = self.call("GET", "/v1/tasks/task-1")[1]["records"]
        self.assertEqual([record["id"] for record in records], ["r1", "r2"])

    def test_cancel(self):
        self.assertEqual(self.call("POST", "/v1/tasks/task-1/cancel")[0], 404)
        self.call("POST", "/v1/generate", {"text": "a"})
        status, body = self.call("POST", "/v1/tasks/task-1/cancel")
        self.assertEqual(status, 200)
        self.assertEqual(self.host.tasks.stopped, 1)
        self.host.tasks.current["status"] = "completed"
        self.assertEqual(self.call("POST", "/v1/tasks/task-1/cancel")[0], 409)

    def test_audio_is_served_only_from_generations(self):
        folder = self.folder / "generations" / "rec-1"
        folder.mkdir(parents=True)
        (folder / "audio.wav").write_bytes(b"RIFF")
        (self.folder / "secret.wav").write_bytes(b"no")
        status, body = self.call("GET", "/v1/audio/rec-1")
        self.assertEqual(status, 200)
        self.assertEqual(body.path.resolve(), (folder / "audio.wav").resolve())
        self.assertEqual(self.call("GET", "/v1/audio/missing")[0], 404)
        # Separators and dots never reach the file system: the route does not match them.
        self.assertEqual(self.call("GET", "/v1/audio/..%2Fsecret")[0], 404)
        self.assertEqual(self.call("GET", "/v1/audio/../secret")[0], 404)

    def test_host_header_must_be_loopback(self):
        self.assertTrue(api.allowed_host("127.0.0.1:7863", 7863))
        self.assertTrue(api.allowed_host("localhost:7863", 7863))
        self.assertTrue(api.allowed_host("[::1]:7863", 7863))
        self.assertFalse(api.allowed_host("evil.example:7863", 7863))
        self.assertFalse(api.allowed_host("127.0.0.1:80", 7863))
        self.assertFalse(api.allowed_host(None, 7863))


def free_port():
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return probe.getsockname()[1]


class SocketTests(unittest.TestCase):
    """A real server answering through the GUI thread: the test pumps Qt events while a
    helper thread plays the client."""

    @classmethod
    def setUpClass(cls):
        cls.app = QApplication.instance() or QApplication([])

    def setUp(self):
        self.folder = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.folder, True)
        patcher = patch.object(model_files, "speech_ready", return_value=True)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.host = FakeHost(self.folder)
        self.server = api.ApiServer(self.host)
        self.addCleanup(self.server.stop)
        self.port = free_port()
        self.server.start(self.port)

    def request(self, method, path, body=None, headers=None):
        outcome = {}

        def work():
            data = None if body is None else json.dumps(body).encode()
            request = urllib.request.Request(
                f"http://127.0.0.1:{self.port}{path}",
                data=data,
                method=method,
                headers={"Content-Type": "application/json", **(headers or {})},
            )
            try:
                with urllib.request.urlopen(request, timeout=10) as response:
                    outcome["answer"] = (response.status, response.headers, response.read())
            except urllib.error.HTTPError as exc:
                outcome["answer"] = (exc.code, exc.headers, exc.read())
            except Exception as exc:
                outcome["error"] = exc

        thread = threading.Thread(target=work)
        thread.start()
        while thread.is_alive():
            self.app.processEvents()
            thread.join(0.01)
        if "error" in outcome:
            raise outcome["error"]
        return outcome["answer"]

    def test_status_and_voices_over_a_socket(self):
        status, headers, raw = self.request("GET", "/v1/status")
        self.assertEqual(status, 200)
        self.assertEqual(headers["Content-Type"], "application/json; charset=utf-8")
        self.assertEqual(json.loads(raw)["speech_ready"], True)
        status, _, raw = self.request("GET", "/v1/voices")
        self.assertEqual(
            [voice["id"] for voice in json.loads(raw)["voices"]], [None, "voice-1", "voice-2"]
        )

    def test_post_needs_json_and_a_loopback_host(self):
        status, _, _ = self.request(
            "POST", "/v1/generate", {"text": "a"}, {"Content-Type": "text/plain"}
        )
        self.assertEqual(status, 400)
        status, _, _ = self.request("GET", "/v1/status", headers={"Host": "evil.example"})
        self.assertEqual(status, 403)
        status, _, raw = self.request("POST", "/v1/generate", {"text": "a"})
        self.assertEqual((status, json.loads(raw)), (200, {"task_id": "task-1"}))

    def test_audio_is_sent_as_wav(self):
        write_json(self.folder / "generations" / "r1" / "generation.json", {})
        (self.folder / "generations" / "r1" / "audio.wav").write_bytes(b"RIFFdata")
        status, headers, raw = self.request("GET", "/v1/audio/r1")
        self.assertEqual((status, headers["Content-Type"], raw), (200, "audio/wav", b"RIFFdata"))

    def test_stopping_ends_open_keep_alive_connections(self):
        import http.client

        outcome = {}

        def work():
            connection = http.client.HTTPConnection("127.0.0.1", self.port, timeout=10)
            connection.request("GET", "/v1/status")
            outcome["first"] = connection.getresponse().read()
            outcome["connection"] = connection

        thread = threading.Thread(target=work)
        thread.start()
        while thread.is_alive():
            self.app.processEvents()
            thread.join(0.01)
        self.assertIn(b"speech_ready", outcome["first"])
        self.server.stop()

        def again():
            try:
                outcome["connection"].request("GET", "/v1/status")
                outcome["status"] = outcome["connection"].getresponse().status
            except (OSError, http.client.HTTPException):
                outcome["status"] = None

        thread = threading.Thread(target=again)
        thread.start()
        while thread.is_alive():
            self.app.processEvents()
            thread.join(0.01)
        self.assertIsNone(outcome["status"])

    def test_a_port_in_use_is_reported_and_stopping_frees_it(self):
        other = api.ApiServer(self.host)
        self.addCleanup(other.stop)
        with self.assertRaises(OSError):
            other.start(self.port)
        self.server.stop()
        other.start(self.port)
        self.assertTrue(other.running)


if __name__ == "__main__":
    unittest.main()
