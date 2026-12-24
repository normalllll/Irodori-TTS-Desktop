"""The external local API: request building, routing and validation, and real-socket round
trips on its own port without a token."""

from __future__ import annotations

import json
import shutil
import socket
import tempfile
import unittest
import urllib.error
import urllib.request
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from fastapi.testclient import TestClient

from irodori_tts.api_changes import API_VERSION
from irodori_tts.desktop import generation_request, model_files
from irodori_tts.desktop.messages import BusinessError, english, t
from irodori_tts.desktop.storage import read_json, write_json
from irodori_tts.server.app import allowed_host, create_app, create_external_app
from irodori_tts.server.state import ServerState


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
        defaults = {"text": "こんにちは", "lora_model": None, "model": None, "steps_when_fast": 8}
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
            lora_model={"adapter": "lora-folder"},
        )
        self.assertEqual(request["voice_caption"], "若い女性の声")
        self.assertEqual(request["style_caption"], "明るく")
        self.assertEqual(
            [request[f"cfg_scale_{name}"] for name in ("voice", "style", "tag")],
            [2.5, 4.0, 1.0],
        )
        self.assertEqual(request["seed"], 7)
        self.assertEqual(request["num_steps"], 12)
        self.assertEqual(request["speaker_kv_scale"], 1.5)
        self.assertEqual(request["cfg_scale_text"], 2.0)
        self.assertFalse(request["trim_tail"])
        self.assertEqual(request["lora_adapter"], "lora-folder")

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
                "lora_model": None,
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

    def test_a_lora_model_without_a_base_is_not_ready(self):
        lora_model = {"base_id": None, "base_problem": "no base"}
        with self.assertRaises(BusinessError):
            generation_request.check_ready(True, lora_model)
        with self.assertRaises(BusinessError):
            generation_request.check_ready(False, None)
        generation_request.check_ready(True, {"base_id": "a"})

    def test_task_payloads(self):
        generate = generation_request.task_payload(
            "generate",
            {"text": "a"},
            lora_model=None,
            base="a",
            model=None,
            output=Path("out"),
        )
        self.assertEqual(generate["kind"], "generate")
        self.assertNotIn("items", generate)
        batch = generation_request.task_payload(
            "batch",
            {"text": ""},
            lora_model={"id": "v", "name": "V"},
            base="a",
            model=None,
            output=Path("out"),
            batch="b1",
            items=[{"text": "a"}],
        )
        self.assertEqual((batch["batch"], batch["items"]), ("b1", [{"text": "a"}]))


LORA_MODELS = {
    "lora-1": {
        "id": "lora-1",
        "name": "Kaede",
        "adapter": "adapter-1",
        "base_id": "base",
        "base_name": "Base",
    },
    "lora-2": {
        "id": "lora-2",
        "name": "No base",
        "adapter": "adapter-2",
        "base_id": None,
        "base_problem": t("api.unknown_lora_model", id="no base"),
    },
}


class ExternalCase(unittest.TestCase):
    """The external app on the address scripts use, with launches recorded instead of run."""

    def setUp(self):
        self.folder = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.folder, True)
        for target, value in (
            ("irodori_tts.desktop.model_files.speech_ready", True),
            ("irodori_tts.server.state.ServerState.bases", [base("base", [model_files.FAST])]),
        ):
            patcher = patch(target, return_value=value)
            patcher.start()
            self.addCleanup(patcher.stop)
        self.state = ServerState(self.folder)
        self.state.store.settings["generation_base"] = "base"
        self.lora_models = {
            key: {**value, "folder": str(self.folder / key)} for key, value in LORA_MODELS.items()
        }
        for key in self.lora_models:
            (self.folder / key).mkdir()
        lora_models = patch.object(
            self.state, "lora_model_entries", side_effect=lambda: self.lora_models
        )
        lora_models.start()
        self.addCleanup(lora_models.stop)
        self.launch = patch.object(self.state.tasks, "_launch").start()
        self.addCleanup(patch.stopall)
        self.client = TestClient(
            create_external_app(self.state, 7863), base_url="http://127.0.0.1:7863"
        )

    def call(self, method, path, body=None):
        # Scripts send JSON; a POST without a body still says so.
        answer = self.client.request(
            method, path, json=body, headers={"Content-Type": "application/json"}
        )
        return answer.status_code, answer.json() if answer.headers.get(
            "content-type", ""
        ).startswith("application/json") else answer

    def test_a_large_body_is_refused_whatever_the_method(self):
        for method, path in (("GET", "/v1/status"), ("DELETE", "/v1/voices/x"), ("POST", "/nope")):
            with self.subTest(method=method):
                answer = self.client.request(method, path, content=b"x" * (2 * 1024 * 1024 + 1))
                self.assertEqual(answer.status_code, 413)

    def started(self):
        return [
            read_json(self.state.tasks.task_dir(task) / "request.json")
            for task in reversed(self.state.tasks.tasks)
        ]

    def save(self, lora_model_id, values):
        write_json(self.folder / lora_model_id / "inference_settings.json", values)


class HandlerTests(ExternalCase):
    def test_status_and_lora_models(self):
        status, body = self.call("GET", "/v1/status")
        self.assertEqual(status, 200)
        self.assertEqual((body["busy"], body["task"], body["speech_ready"]), (False, None, True))
        status, body = self.call("GET", "/v1/lora-models")
        self.assertEqual(
            [lora_model["id"] for lora_model in body["lora_models"]], ["lora-1", "lora-2"]
        )
        first, second = body["lora_models"]
        self.assertEqual((first["base_id"], first["base_name"]), ("base", "Base"))
        self.assertTrue(first["ready"])
        self.assertFalse(second["ready"])

    def test_base_models_are_listed_apart_with_the_selected_one(self):
        status, body = self.call("GET", "/v1/base-models")
        self.assertEqual(status, 200)
        self.assertEqual(
            [(base["id"], base["selected"]) for base in body["base_models"]], [("base", True)]
        )

    def test_the_status_names_the_version_of_the_api(self):
        self.assertEqual(self.call("GET", "/v1/status")[1]["api_version"], API_VERSION)

    def test_old_paths_are_gone_and_name_the_new_one(self):
        for method, path in (
            ("GET", "/v1/voices"),
            ("GET", "/v1/voices/run-1/preview"),
            ("POST", "/v1/voices"),
            ("DELETE", "/v1/voices/run-1"),
        ):
            with self.subTest(method=method, path=path):
                status, body = self.call(method, path, {} if method == "POST" else None)
                self.assertEqual(status, 410)
                self.assertIn("/v1/lora-models", body["error"])
                self.assertIn("only after the user agrees", body["error"])

    def test_old_and_unknown_parameters_are_refused_not_ignored(self):
        for path, content in (
            ("/v1/generate", {"text": "はい"}),
            ("/v1/batch", {"items": ["はい"]}),
        ):
            with self.subTest(path=path):
                status, body = self.call("POST", path, {**content, "voice_id": "lora-1"})
                self.assertEqual(status, 400)
                self.assertIn("voice_id is now lora_model_id", body["error"])
                status, body = self.call("POST", path, {**content, "voise_caption": "声"})
                self.assertEqual(status, 400)
                self.assertIn("voise_caption", body["error"])
        for item in ({"text": "はい", "voice_id": "lora-1"}, {"text": "はい", "speed": 2}):
            with self.subTest(item=item):
                status, body = self.call("POST", "/v1/batch", {"items": [item]})
                self.assertEqual(status, 400)
                self.assertIn(list(item)[1], body["error"])
        self.assertEqual(self.started(), [])

    def test_old_and_unknown_query_parameters_are_refused_not_ignored(self):
        calls = (
            ("POST", "/v1/generate", {"text": "はい"}),
            ("POST", "/v1/batch", {"items": ["はい"]}),
            ("GET", "/v1/status", None),
            ("GET", "/v1/lora-models", None),
        )
        for method, path, content in calls:
            with self.subTest(path=path):
                status, body = self.call(method, f"{path}?voice_id=lora-1", content)
                self.assertEqual(status, 400)
                self.assertIn("voice_id is now lora_model_id", body["error"])
                # Of the body, not of the address.
                status, body = self.call(method, f"{path}?lora_model_id=lora-1", content)
                self.assertEqual(status, 400)
                self.assertIn("lora_model_id", body["error"])
        self.assertEqual(self.started(), [])
        self.assertEqual(self.call("GET", "/v1/voices?voice_id=x")[0], 410)

    def test_unknown_paths_and_methods(self):
        self.assertEqual(self.call("GET", "/nope")[0], 404)
        self.assertEqual(self.call("POST", "/v1/status")[0], 405)
        self.assertEqual(self.call("GET", "/v1/generate")[0], 405)
        self.assertIsInstance(self.call("GET", "/nope")[1]["error"], str)

    def test_generate_starts_a_task_with_the_lora_models_saved_settings(self):
        self.save("lora-1", {"steps": 20, "style_caption": "saved", "cfg_text": 2.5})
        status, body = self.call(
            "POST",
            "/v1/generate",
            {"text": " こんにちは ", "lora_model_id": "lora-1", "seed": 3, "num_steps": 10},
        )
        self.assertEqual(status, 200)
        self.assertEqual(body, {"task_id": self.state.tasks.current["id"]})
        payload = self.started()[0]
        request = payload["request"]
        self.assertEqual(payload["kind"], "generate")
        self.assertEqual(payload["lora_model_id"], "lora-1")
        self.assertEqual(payload["base"], "base")
        self.assertEqual(request["text"], "こんにちは")
        self.assertEqual(request["style_caption"], "saved")
        self.assertEqual(request["num_steps"], 10)
        self.assertEqual(request["cfg_scale_text"], 2.5)
        self.assertEqual(request["seed"], 3)
        self.assertEqual(request["lora_adapter"], "adapter-1")
        self.assertEqual(Path(payload["output"]).parent, self.state.root / "generations")

    def test_generate_uses_the_base_model_without_a_lora_model_id(self):
        status, _ = self.call("POST", "/v1/generate", {"text": "はい"})
        self.assertEqual(status, 200)
        payload = self.started()[0]
        self.assertIsNone(payload["lora_model_id"])
        self.assertIsNone(payload["request"]["lora_adapter"])

    def test_generate_validation(self):
        cases = [
            {},
            {"text": 5},
            {"text": "  "},
            {"text": "あ" * 5001},
            {"text": "a", "lora_model_id": "missing"},
            {"text": "a", "lora_model_id": "lora-2"},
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
                self.assertIsInstance(answer["error"], str)
                self.assertTrue(answer["error"])
        self.assertEqual(self.started(), [])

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
            ("speaker_strength", 2),
        ]
        for field, value in bad:
            with self.subTest(field=field, value=value):
                status, _ = self.call("POST", "/v1/generate", {"text": "a", field: value})
                self.assertEqual(status, 400)
        # JSON has no infinity or NaN; Python's encoder writes them as bare words.
        for raw in (
            '{"text": "a", "cfg_speaker": Infinity}',
            '{"text": "a", "speaker_strength": NaN}',
        ):
            answer = self.client.post(
                "/v1/generate", content=raw, headers={"Content-Type": "application/json"}
            )
            self.assertEqual(answer.status_code, 400)
        self.assertEqual(self.started(), [])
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
        first = self.state.tasks.current["id"]
        status, body = self.call("POST", "/v1/generate", {"text": "b"})
        self.assertEqual(status, 409)
        self.assertEqual(body["task_id"], first)
        self.assertEqual(body["error"], "Another task is running.")
        self.assertEqual(len(self.started()), 1)

    def test_speech_models_must_be_installed(self):
        with patch.object(model_files, "speech_ready", return_value=False):
            status, _ = self.call("POST", "/v1/generate", {"text": "a"})
        self.assertEqual(status, 400)

    def test_batch_builds_items_and_forces_one_candidate(self):
        status, _body = self.call(
            "POST",
            "/v1/batch",
            {
                "items": [{"text": "一", "style_caption": "c", "file_name": "first"}, "二"],
                "num_candidates": 3,
                "seed": 5,
            },
        )
        self.assertEqual(status, 200)
        payload = self.started()[0]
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
        for items in (None, [], [5], [{"text": 1}], [{"text": "a", "file_name": 3}]):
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
            english(t("api.item_problem", index=2, problem=t("batch.text_is_empty"))),
        )
        status, body = self.call(
            "POST",
            "/v1/batch",
            {"items": [{"text": "a", "file_name": "x"}, {"text": "b", "file_name": "x"}]},
        )
        self.assertEqual(status, 400)
        self.assertEqual(self.started(), [])

    def test_task_reports_progress_and_records(self):
        self.call("POST", "/v1/generate", {"text": "a"})
        task = self.state.tasks.current
        task.update(step=5, total=20, message="Working", status="running")
        status, body = self.call("GET", f"/v1/tasks/{task['id']}")
        self.assertEqual((status, body["status"], body["progress"]), (200, "running", 0.25))
        self.assertEqual(body["message"], "Working")
        self.assertNotIn("records", body)
        record = {
            "id": "20260101-000000-abcd",
            "request": {"text": "a"},
            "duration": 1.5,
            "seed": 1,
        }
        task.update(status="completed", result=record)
        body = self.call("GET", f"/v1/tasks/{task['id']}")[1]
        self.assertEqual(body["records"][0]["audio_url"], "/v1/audio/20260101-000000-abcd")
        self.assertEqual(body["records"][0]["duration"], 1.5)
        task["result"] = {"records": [record, {**record, "id": "x-002", "batch": {"index": 2}}]}
        records = self.call("GET", f"/v1/tasks/{task['id']}")[1]["records"]
        self.assertEqual([entry["id"] for entry in records], [record["id"], "x-002"])
        self.assertEqual(records[1]["batch"], {"index": 2})
        self.assertEqual(self.call("GET", "/v1/tasks/unknown")[0], 404)

    def test_a_stopped_batch_reports_the_items_it_finished(self):
        self.call("POST", "/v1/batch", {"items": [{"text": "a"}, {"text": "b"}, {"text": "c"}]})
        task = self.state.tasks.current
        task.update(status="stopped", batch="b1")
        history = [
            {"id": "r2", "request": {"text": "b"}, "batch": {"id": "b1", "index": 2}},
            {"id": "other", "request": {"text": "x"}, "batch": {"id": "b0", "index": 1}},
            {"id": "r1", "request": {"text": "a"}, "batch": {"id": "b1", "index": 1}},
        ]
        with patch.object(self.state.store, "history", return_value=history):
            records = self.call("GET", f"/v1/tasks/{task['id']}")[1]["records"]
        self.assertEqual([record["id"] for record in records], ["r1", "r2"])

    def test_cancel(self):
        self.assertEqual(self.call("POST", "/v1/tasks/task-1/cancel")[0], 404)
        self.call("POST", "/v1/generate", {"text": "a"})
        task = self.state.tasks.current
        status, body = self.call("POST", f"/v1/tasks/{task['id']}/cancel")
        self.assertEqual(status, 200)
        self.assertEqual(body["status"], "stop_requested")
        self.assertTrue((self.state.tasks.task_dir(task) / "stop").exists())
        task["status"] = "completed"
        self.assertEqual(self.call("POST", f"/v1/tasks/{task['id']}/cancel")[0], 409)

    def test_audio_is_served_only_from_generations(self):
        folder = self.state.root / "generations" / "rec-1"
        folder.mkdir(parents=True)
        (folder / "audio.wav").write_bytes(b"RIFF")
        (self.folder / "secret.wav").write_bytes(b"no")
        answer = self.client.get("/v1/audio/rec-1")
        self.assertEqual((answer.status_code, answer.content), (200, b"RIFF"))
        self.assertEqual(answer.headers["content-type"], "audio/wav")
        self.assertEqual(self.client.get("/v1/audio/missing").status_code, 404)
        # Separators and dots never reach the file system: the route does not match them.
        self.assertEqual(self.client.get("/v1/audio/..%2Fsecret").status_code, 404)
        self.assertEqual(self.client.get("/v1/audio/../secret").status_code, 404)

    def test_host_header_must_be_loopback_and_posts_must_be_json(self):
        self.assertTrue(allowed_host("127.0.0.1:7863", 7863))
        self.assertTrue(allowed_host("localhost:7863", 7863))
        self.assertTrue(allowed_host("[::1]:7863", 7863))
        self.assertFalse(allowed_host("evil.example:7863", 7863))
        self.assertFalse(allowed_host("127.0.0.1:80", 7863))
        self.assertFalse(allowed_host(None, 7863))
        evil = self.client.get("/v1/status", headers={"Host": "evil.example"})
        self.assertEqual(evil.status_code, 403)
        plain = self.client.post(
            "/v1/generate", content=b'{"text": "a"}', headers={"Content-Type": "text/plain"}
        )
        self.assertEqual(plain.status_code, 400)
        self.assertEqual(self.started(), [])


def free_port():
    with socket.socket() as probe:
        probe.bind(("127.0.0.1", 0))
        return probe.getsockname()[1]


class SocketTests(unittest.TestCase):
    """The external API's own server, started by the backend while the setting is on."""

    def setUp(self):
        self.folder = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.folder, True)
        patcher = patch.object(model_files, "speech_ready", return_value=True)
        patcher.start()
        self.addCleanup(patcher.stop)
        self.port = free_port()
        write_json(self.folder / "settings.json", {"api_enabled": True, "api_port": self.port})
        self.state = ServerState(self.folder)
        patch.object(self.state.tasks, "_launch").start()
        self.addCleanup(patch.stopall)
        self.app = TestClient(create_app(self.state, "token", poll=False))
        self.app.__enter__()
        self.addCleanup(self.app.__exit__, None, None, None)

    def request(self, method, path, body=None, headers=None):
        data = None if body is None else json.dumps(body).encode()
        request = urllib.request.Request(
            f"http://127.0.0.1:{self.port}{path}",
            data=data,
            method=method,
            headers={"Content-Type": "application/json", **(headers or {})},
        )
        try:
            with urllib.request.urlopen(request, timeout=10) as response:
                return response.status, response.headers, response.read()
        except urllib.error.HTTPError as exc:
            return exc.code, exc.headers, exc.read()

    def test_status_and_lora_models_over_a_socket(self):
        status, headers, raw = self.request("GET", "/v1/status")
        self.assertEqual(status, 200)
        self.assertTrue(headers["Content-Type"].startswith("application/json"))
        self.assertEqual(json.loads(raw)["speech_ready"], True)
        status, _, raw = self.request("GET", "/v1/lora-models")
        self.assertEqual(json.loads(raw), {"lora_models": []})

    def test_post_needs_json_and_a_loopback_host(self):
        status, _, _ = self.request(
            "POST", "/v1/generate", {"text": "a"}, {"Content-Type": "text/plain"}
        )
        self.assertEqual(status, 400)
        status, _, _ = self.request("GET", "/v1/status", headers={"Host": "evil.example"})
        self.assertEqual(status, 403)
        status, _, raw = self.request("POST", "/v1/generate", {"text": "a"})
        self.assertEqual(
            (status, json.loads(raw)), (200, {"task_id": self.state.tasks.current["id"]})
        )

    def test_audio_is_sent_as_wav(self):
        write_json(self.folder / "generations" / "r1" / "generation.json", {})
        (self.folder / "generations" / "r1" / "audio.wav").write_bytes(b"RIFFdata")
        status, headers, raw = self.request("GET", "/v1/audio/r1")
        self.assertEqual((status, headers["Content-Type"], raw), (200, "audio/wav", b"RIFFdata"))

    def test_the_pytorch_source_is_a_site_of_the_manifest(self):
        from irodori_tts.desktop import pytorch_layer

        auth = {"Authorization": "Bearer token"}
        with patch.object(pytorch_layer, "language", return_value="zh_CN"):
            shown = self.app.get("/v1/settings", headers=auth).json()["settings"]
        self.assertEqual(shown["pytorch_source"], "aliyun")
        answer = self.app.patch("/v1/settings", json={"pytorch_source": "elsewhere"}, headers=auth)
        self.assertEqual(answer.status_code, 422)
        answer = self.app.patch("/v1/settings", json={"pytorch_source": "sjtu"}, headers=auth)
        self.assertEqual(answer.json()["settings"]["pytorch_source"], "sjtu")
        self.assertEqual(self.state.store.settings["pytorch_source"], "sjtu")

    def test_switching_off_stops_listening_and_a_port_in_use_is_reported(self):
        auth = {"Authorization": "Bearer token"}
        self.app.patch("/v1/settings", json={"api_enabled": False}, headers=auth)
        with self.assertRaises(OSError):
            urllib.request.urlopen(f"http://127.0.0.1:{self.port}/v1/status", timeout=3)
        with socket.socket() as taken:
            taken.bind(("127.0.0.1", self.port))
            taken.listen(1)
            answer = self.app.patch("/v1/settings", json={"api_enabled": True}, headers=auth).json()
            self.assertFalse(answer["api_running"])
            self.assertEqual(answer["api_problem"]["key"], "page_settings.api_unavailable")
        answer = self.app.patch("/v1/settings", json={"api_port": self.port}, headers=auth).json()
        self.assertTrue(answer["api_running"])
        self.assertEqual(self.request("GET", "/v1/status")[0], 200)


if __name__ == "__main__":
    unittest.main()
