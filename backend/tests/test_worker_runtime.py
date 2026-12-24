"""The speech model a worker process keeps between tasks."""

import json
import os
import shutil
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from irodori_tts.desktop import worker
from tests.test_desktop_core import FakeRuntime, base_resources


class SwitchingBasesTests(unittest.TestCase):
    """Tasks run one after another in the same worker process."""

    def setUp(self):
        self.root = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.root, True)
        self.loads = []
        self.failing = set()
        self.held = worker.SpeechModel()
        resources = base_resources()
        other = {**resources["bases"]["v5-small"], "id": "other", "checkpoint": "other"}
        resources["bases"]["other"] = other
        for target, options in (
            ("irodori_tts.desktop.worker.resolve_resources", {"return_value": resources}),
            ("irodori_tts.desktop.worker.runtime_sources", {"return_value": {}}),
            ("irodori_tts.inference_runtime.InferenceRuntime.from_key", {"side_effect": self.load}),
            ("irodori_tts.inference_runtime.save_wav", {"side_effect": self.save}),
            ("torch.cuda.is_available", {"return_value": True}),
            ("torch.cuda.is_bf16_supported", {"return_value": True}),
        ):
            patcher = patch(target, **options)
            patcher.start()
            self.addCleanup(patcher.stop)

    def load(self, key):
        self.loads.append(key.checkpoint)
        if key.checkpoint in self.failing:
            raise RuntimeError("the file is damaged")
        return UnusableOnceUnloaded(key.checkpoint)

    @staticmethod
    def save(path, *_):
        Path(path).touch()

    def generate(self, base, **extra):
        """Runs one generation; the events it reported."""
        task = self.root / f"task{len(list(self.root.iterdir()))}"
        task.mkdir()
        payload = {
            "kind": "generate",
            "resource_root": str(self.root),
            "base": base,
            "output": str(task / "out"),
            "request": {"text": "こんにちは", "num_steps": 1, "seed": 1},
            **extra,
        }
        environment = {
            "IRODORI_TASK_ID": task.name,
            "IRODORI_TASK_EVENTS": str(task / "events.jsonl"),
            "IRODORI_TASK_STOP": str(task / "stop"),
        }
        with patch.dict(os.environ, environment):
            worker.execute(payload, self.held)
        lines = (task / "events.jsonl").read_text("utf-8").splitlines()
        return [json.loads(line)["type"] for line in lines]

    def test_a_base_that_fails_to_load_does_not_leave_the_unloaded_one_in_use(self):
        self.failing.add("other")
        self.assertEqual(self.generate("v5-small")[-1], "result")
        events = self.generate("other")
        self.assertEqual(events[-1], "error")
        self.assertIn("unloaded", events)
        self.assertNotIn("loaded", events)
        self.assertEqual(self.generate("v5-small")[-1], "result")
        self.assertEqual(self.loads, ["model", "other", "model"])


class UnusableOnceUnloaded(FakeRuntime):
    def synthesize_batch(self, requests, **kwargs):
        if self.unloaded:
            raise RuntimeError("the model is unloaded")
        return super().synthesize_batch(requests, **kwargs)


if __name__ == "__main__":
    unittest.main()
