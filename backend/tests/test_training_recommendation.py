"""Fast planning and its no-training boundary."""

from __future__ import annotations

import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from irodori_tts.desktop.messages import BusinessError
from irodori_tts.desktop.storage import create_project, load_project, save_project
from irodori_tts.desktop.training_recommendation import (
    material_profile,
    plan_training,
    recommend_training,
)
from irodori_tts.task_control import TaskCancelled


def project_with_lengths(lengths):
    return {
        "materials": [
            {
                "id": str(i),
                "file_name": f"{i}.wav",
                "path": f"recordings/{i}.wav",
                "included": True,
                "text": f"sentence {i}",
                "duration": seconds,
            }
            for i, seconds in enumerate(lengths)
        ]
    }


def gpu(free=12, capability=8.9):
    return {
        "name": "test card",
        "total_mib": 16 * 1024,
        "used_mib": (16 - free) * 1024,
        "compute_cap": capability,
    }


class PlanningTests(unittest.TestCase):
    def test_duration_and_available_memory_change_layout_without_changing_quality_budget(self):
        short = plan_training(project_with_lengths([3] * 50), {}, gpu(free=8))
        long = plan_training(project_with_lengths([60] * 50), {}, gpu(free=8))
        busy = plan_training(project_with_lengths([3] * 50), {}, gpu(free=7))
        self.assertGreater(short["values"]["batch_size"], long["values"]["batch_size"])
        self.assertGreater(short["values"]["batch_size"], busy["values"]["batch_size"])
        for result in (short, long, busy):
            values = result["values"]
            self.assertEqual(values["batch_size"] * values["gradient_accumulation_steps"], 8)
            self.assertTrue(values["gradient_checkpointing"])
            self.assertEqual(values["max_steps"], 625)
        self.assertGreater(long["profile"]["total_seconds"], short["profile"]["total_seconds"])

    def test_rare_long_recording_is_not_hidden_by_percentiles(self):
        short = project_with_lengths([1] * 100)
        tail = project_with_lengths([1] * 99 + [60])
        result = plan_training(tail, {}, gpu(free=8))
        self.assertEqual(result["profile"]["p90_seconds"], 1)
        self.assertEqual(result["profile"]["maximum_seconds"], 60)
        self.assertLess(
            result["values"]["batch_size"],
            plan_training(short, {}, gpu(free=8))["values"]["batch_size"],
        )

    def test_unknown_low_memory_fp32_and_expanded_training_use_conservative_layouts(self):
        project = project_with_lengths([12] * 50)
        for device, settings in (
            (None, {}),
            (gpu(free=2), {}),
            (gpu(capability=7), {}),
            (gpu(), {"lora_r": 64}),
            (gpu(), {"lora_enabled": False}),
        ):
            values = plan_training(project, settings, device)["values"]
            self.assertEqual(values["batch_size"], 1)
            self.assertEqual(values["gradient_accumulation_steps"], 8)
            self.assertTrue(values["gradient_checkpointing"])

    def test_validation_changes_budget_count_but_statistics_cover_all_included_materials(self):
        project = project_with_lengths([2] * 20 + [12])
        project["materials"][-1]["included"] = False
        result = plan_training(project, {"valid_every": 10, "valid_ratio": 0.25}, gpu())
        self.assertEqual(result["training_count"], 15)
        self.assertEqual(result["profile"]["count"], 20)
        self.assertEqual(result["profile"]["maximum_seconds"], 2)
        self.assertEqual(result["values"]["max_steps"], 188)

    def test_large_projects_stop_at_the_step_cap(self):
        values = plan_training(project_with_lengths([3] * 886), {}, gpu())["values"]
        self.assertEqual(values["max_steps"], 3500)
        self.assertEqual(values["save_every"], 700)
        self.assertEqual(values["warmup_steps"], 175)
        below = plan_training(project_with_lengths([3] * 260), {}, gpu())["values"]
        self.assertEqual(below["max_steps"], 3250)

    def test_small_projects_do_not_repeat_recordings_to_fill_a_large_batch(self):
        for count in range(1, 20):
            with self.subTest(count=count):
                values = plan_training(project_with_lengths([3] * count), {}, gpu())["values"]
                self.assertLessEqual(
                    values["batch_size"] * values["gradient_accumulation_steps"], count
                )
                self.assertLess(values["warmup_steps"], values["max_steps"])
        for lengths in ([], [0], [float("nan")], [float("inf")]):
            with self.assertRaises(BusinessError):
                material_profile(project_with_lengths(lengths)["materials"])


# A shape larger than any catalog base.
LARGE = {"model_dim": 2560, "num_layers": 24}


class MeasuredLayoutTests(unittest.TestCase):
    def test_short_clips_on_a_card_shared_with_other_programs_train_in_batches_of_eight(self):
        # 132 game LoRA model lines up to 13 s on a 16 GB card with 6 GB taken by other programs.
        project = project_with_lengths([4] * 131 + [13.4])
        device = {**gpu(), "used_mib": 6 * 1024}
        values = plan_training(project, {}, device)["values"]
        self.assertEqual(values["batch_size"], 8)
        self.assertEqual(values["gradient_accumulation_steps"], 1)
        self.assertTrue(values["gradient_checkpointing"])

    def test_an_eight_gigabyte_card_trains_in_batches_of_four_when_the_desktop_leaves_room(self):
        # Game LoRA model lines on an 8 GB card with the desktop holding 0.8 GiB.
        project = project_with_lengths([3] * 259 + [12])
        device = {**gpu(), "total_mib": 8151, "used_mib": 820, "compute_cap": 12.0}
        values = plan_training(project, {}, device)["values"]
        self.assertEqual(values["batch_size"], 4)
        self.assertEqual(values["gradient_accumulation_steps"], 2)
        # With more of the card taken, the batch shrinks rather than running past its memory.
        busy = plan_training(project, {}, {**device, "used_mib": 1536})["values"]
        self.assertEqual(busy["batch_size"], 1)


class BaseMemoryTests(unittest.TestCase):
    def large(self):
        from irodori_tts.desktop.base_models import SMALL_ARCHITECTURE

        return {"id": "imported-bbbbbbbbbbbb", "architecture": {**SMALL_ARCHITECTURE, **LARGE}}

    def test_the_runs_base_sets_the_memory_envelope(self):
        from irodori_tts.desktop.base_models import SMALL_ARCHITECTURE, catalog_base
        from irodori_tts.desktop.training_recommendation import base_memory

        envelope = catalog_base("v5-small").training_memory
        self.assertEqual(base_memory(None), envelope)
        # A record of only the repository resolves to its catalog base.
        record = {"repo": "Aratako/Irodori-TTS-v5-Small", "revision": "r"}
        self.assertEqual(base_memory(record), envelope)
        # A base outside the catalog scales Small's envelope by width times depth.
        imported = {
            "id": "imported-aaaaaaaaaaaa",
            "architecture": {**SMALL_ARCHITECTURE, "model_dim": 2560, "num_layers": 12},
        }
        self.assertEqual(base_memory(imported), (envelope[0] * 2, envelope[1] * 2))

    def test_a_larger_base_gets_a_smaller_physical_batch(self):
        project = project_with_lengths([3] * 50)
        small = plan_training(project, {}, gpu(free=16))
        large = plan_training(project, {}, gpu(free=16), self.large())
        self.assertLess(large["values"]["batch_size"], small["values"]["batch_size"])
        self.assertEqual(large["values"]["max_steps"], small["values"]["max_steps"])

    def test_a_base_whose_fixed_memory_exceeds_the_free_memory_is_flagged(self):
        project = project_with_lengths([3] * 50)
        self.assertTrue(plan_training(project, {}, gpu(free=12), self.large())["memory_short"])
        self.assertFalse(plan_training(project, {}, gpu(free=12))["memory_short"])
        self.assertFalse(plan_training(project, {}, None, self.large())["memory_short"])

    def test_the_reference_is_no_longer_than_the_recordings(self):
        few = plan_training(project_with_lengths([12] * 2), {}, gpu(free=16))
        capped = plan_training(
            project_with_lengths([12] * 2), {"ref_max_seconds": 600.0}, gpu(free=16)
        )
        self.assertEqual(few["values"], capped["values"])


class RecommendationWorkerTests(unittest.TestCase):
    def setUp(self):
        temporary = tempfile.TemporaryDirectory()
        self.addCleanup(temporary.cleanup)
        self.root = create_project(Path(temporary.name), "recordings")
        project = load_project(self.root)
        project.update(project_with_lengths([3] * 50))
        save_project(self.root, project)
        self.channel = Mock()
        self.channel.stopped.return_value = False

    def test_worker_needs_no_models_preprocessing_or_trainer(self):
        import sys

        from irodori_tts.desktop.worker import SpeechModel, execute

        with (
            patch("irodori_tts.desktop.worker.TaskChannel", return_value=self.channel),
            patch(
                "irodori_tts.desktop.worker.resolve_resources",
                side_effect=AssertionError("model access"),
            ),
            patch(
                "irodori_tts.desktop.worker.initialize", side_effect=AssertionError("preprocessing")
            ),
            patch("irodori_tts.desktop.exports.device_report", return_value={"gpu": gpu()}),
            patch.dict(sys.modules, {"train": None, "torch": None}),
        ):
            execute(
                {
                    "kind": "recommend",
                    "project": str(self.root),
                    "settings": {},
                    "resource_root": "missing",
                },
                SpeechModel(),
            )
        results = [
            call.kwargs["result"]
            for call in self.channel.emit.call_args_list
            if call.args == ("result",)
        ]
        self.assertEqual(len(results), 1, self.channel.emit.call_args_list)
        self.assertEqual(results[0]["values"]["max_steps"], 625)
        self.assertFalse((self.root / "preprocessed").exists())
        self.assertFalse(list((self.root / "runs").iterdir()))
        self.assertFalse(list((self.root / "temp").iterdir()))

    def test_cancel_does_not_publish_a_plan(self):
        self.channel.stopped.return_value = True
        with self.assertRaises(TaskCancelled):
            recommend_training({"project": str(self.root), "settings": {}}, self.channel)


if __name__ == "__main__":
    unittest.main()
