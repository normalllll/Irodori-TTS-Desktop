"""The task manager: training samples, chaining, the resident worker, stopping, adoption after
a restart and the launch flags, with fake workers instead of GPU work."""

from __future__ import annotations

import json
import os
import shutil
import subprocess
import tempfile
import time
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

import psutil

from irodori_tts.desktop.messages import BusinessError, t
from irodori_tts.desktop.storage import AppStore, read_json, write_json
from irodori_tts.server import tasks as task_module
from irodori_tts.server.tasks import TaskManager, TaskState, TrainingPreviewPhase

REPO = Path(__file__).resolve().parents[1]
FAKE = "tests.fake_worker"


def checkpoint(path, step, *, trainer=True):
    files = {"adapter_config.json": b"{}", "adapter_model.safetensors": b"adapter"}
    if trainer:
        files["trainer_state.pt"] = b"state"
    path.mkdir(parents=True)
    for name, data in files.items():
        (path / name).write_bytes(data)
    write_json(
        path / "complete.json", {"step": step, "files": {k: len(v) for k, v in files.items()}}
    )


class TrainingPreviewTests(unittest.TestCase):
    """The pause, sample, resume cycle, with launches recorded instead of run."""

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.run = self.root / "projects/p/runs/r"
        self.selected = self.run / "checkpoints/checkpoint_0000002"
        self.recovery = self.run / "checkpoints/checkpoint_0000004"
        checkpoint(self.selected, 2)
        checkpoint(self.recovery, 4)
        self.project = self.run.parents[1]
        self.manager = TaskManager(AppStore(self.root), REPO)
        self.launch = patch.object(self.manager, "_launch").start()
        self.addCleanup(patch.stopall)
        self.training = self.manager.start(
            {"kind": "train", "project": str(self.project), "run": str(self.run), "resume": False}
        )
        self.training["status"] = TaskState.RUNNING
        self.training["total"] = 10
        self.payload = {
            "kind": "preview",
            "project": str(self.project),
            "run": str(self.run),
            "output": str(self.run / "samples/test"),
            "request": {"lora_adapter": str(self.selected), "seed": 42, "num_steps": 40},
        }

    def tearDown(self):
        self.manager.training_preview = None
        self.manager.process = None

    def test_poll_reads_everything_in_one_pass_and_writes_the_record_once(self):
        task = self.manager.current
        with (self.manager.task_dir() / "events.jsonl").open("a", encoding="utf-8") as stream:
            for step in range(1, 501):
                event = {"task_id": task["id"], "sequence": step, "type": "progress", "step": step}
                stream.write(json.dumps(event) + "\n")
        changed, events = Mock(), []
        self.manager.change_listeners.append(changed)
        self.manager.event_listeners.append(lambda task, event, fields: events.append(event))
        with (
            patch.object(self.manager, "_owned_process", return_value=Mock()),
            patch("irodori_tts.server.tasks.write_json") as written,
        ):
            self.manager.poll()
        changed.assert_called_once()
        written.assert_called_once()
        self.assertEqual(len(events), 500)
        self.assertEqual(task["step"], 500)
        self.assertEqual(task["sequence"], 500)
        self.assertEqual([step for _when, step in self.manager.samples[task["id"]]], [500])

    def test_release_waits_for_the_exit_and_gives_up_in_time(self):
        self.manager.current["status"] = TaskState.COMPLETED
        process = Mock()
        self.manager.process = process
        self.manager.resident = True
        first, second = Mock(), Mock()
        self.manager.release(first)
        self.manager.release(second)
        process.close_input.assert_called_once()
        first.assert_not_called()
        # A task started now waits for the exit instead of writing to the closing process.
        self.assertFalse(self.manager.resident)
        self.manager._released(True)
        first.assert_called_once_with(True)
        second.assert_called_once_with(True)
        self.assertIsNone(self.manager.release_deadline)
        self.manager.release(first)
        self.assertIsNotNone(self.manager.release_deadline)
        self.manager.process = None
        self.manager._release_timed_out()
        first.assert_called_with(False)
        late = Mock()
        self.manager.release(late)
        late.assert_called_once_with(True)

    def event(self, kind, **values):
        task = self.manager.current
        event = {"task_id": task["id"], "sequence": task["sequence"] + 1, "type": kind, **values}
        with (self.manager.task_dir() / "events.jsonl").open("a", encoding="utf-8") as stream:
            stream.write(json.dumps(event) + "\n")
        with patch.object(self.manager, "_owned_process", return_value=Mock()):
            self.manager.poll()
        self.manager._deliver_finished()

    def pause(self, *, status="stopped", recovery=None):
        self.event(
            "result",
            result={
                "status": status,
                "checkpoint": str((recovery or self.recovery).relative_to(self.project)),
                "step": 4,
            },
        )

    def test_sample_uses_selected_checkpoint_and_training_resumes_latest_saved_state(self):
        self.manager.preview(self.payload)
        self.assertTrue((self.manager.task_dir(self.training) / "stop").exists())
        self.assertTrue(self.training["preview_pause"])
        self.assertEqual(self.launch.call_count, 1)
        self.pause()
        preview = self.manager.current
        request = read_json(self.manager.task_dir() / "request.json")
        self.assertEqual(request["request"], self.payload["request"])
        self.assertEqual(self.manager.training_preview.phase, TrainingPreviewPhase.GENERATING)
        self.event("result", result={"audio": "sample.wav"})
        resumed = self.manager.current
        request = read_json(self.manager.task_dir() / "request.json")
        self.assertEqual(request["run"], str(self.run))
        self.assertTrue(request["resume"])
        self.assertNotIn("lora_adapter", request)
        self.assertNotEqual(resumed["id"], self.training["id"])
        self.assertEqual(preview["status"], TaskState.COMPLETED)
        self.assertEqual(self.launch.call_count, 3)
        self.event("progress", step=5, total=10)
        self.assertIsNone(self.manager.training_preview)
        self.assertTrue(self.manager.busy)

    def test_duplicate_requests_and_other_runs_cannot_replace_the_interlude(self):
        self.manager.preview(self.payload)
        interlude = self.manager.training_preview
        for payload in (self.payload, {**self.payload, "run": str(self.run / "other")}):
            with self.assertRaises(BusinessError):
                self.manager.preview(payload)
            self.assertIs(self.manager.training_preview, interlude)
        self.assertIs(self.manager.start({"kind": "generate"}), self.training)
        self.assertEqual(len(self.manager.tasks), 1)

    def test_a_sample_waiting_for_another_kind_of_task_does_not_mention_training(self):
        other_run = {**self.payload, "run": str(self.run / "other")}
        for kind, key in (
            ("preview", "tasks.preview_wait_for_task"),
            ("train", "tasks.preview_wait_for_training"),
        ):
            self.training["kind"] = kind
            with self.assertRaises(BusinessError) as caught:
                self.manager.preview(other_run)
            self.assertEqual(str(caught.exception), t(key))

    def test_save_failure_does_not_generate_or_resume(self):
        self.manager.preview(self.payload)
        self.event("error", message="Disk full")
        self.assertIsNone(self.manager.training_preview)
        self.assertFalse(self.manager.busy)
        self.assertEqual(self.launch.call_count, 1)
        self.assertEqual(self.training["message"], "Disk full")

    def test_adapter_only_checkpoint_cannot_be_used_as_training_recovery(self):
        adapter_only = self.run / "checkpoints/adapter-only"
        checkpoint(adapter_only, 4, trainer=False)
        self.manager.preview(self.payload)
        self.pause(recovery=adapter_only)
        self.assertEqual(self.training["status"], TaskState.FAILED)
        self.assertIsNone(self.manager.training_preview)
        self.assertEqual(self.launch.call_count, 1)

    def test_a_failed_pause_takes_effect_once_its_record_is_written(self):
        adapter_only = self.run / "checkpoints/adapter-only"
        checkpoint(adapter_only, 4, trainer=False)
        events = []
        self.manager.event_listeners.append(lambda task, event, fields: events.append(event))
        self.manager.preview(self.payload)
        real, refused = self.manager._write, []

        def locked(target, record=None):
            if (record or target).get("status") == TaskState.FAILED and len(refused) < 2:
                refused.append(1)
                return False
            return real(target, record)

        record = self.manager.task_dir(self.training) / "task.json"
        with patch.object(self.manager, "_write", side_effect=locked):
            self.pause(recovery=adapter_only)
            # The record still says stopped; so does the task, and nothing announced failure.
            self.assertEqual(self.training["status"], TaskState.STOPPED)
            self.assertEqual(read_json(record)["status"], "stopped")
            self.assertNotIn("error", events)
            self.manager.tick()
            self.assertEqual(self.training["status"], TaskState.STOPPED)
            self.manager.tick()
        self.assertEqual(len(refused), 2)
        self.assertEqual(self.training["status"], TaskState.FAILED)
        self.assertEqual(read_json(record)["status"], "failed")
        self.assertEqual(events.count("error"), 1)
        self.assertEqual(self.manager.amendments, {})
        self.assertIsNone(self.manager.training_preview)

    def test_cancel_before_training_starts_does_not_claim_it_saved_a_checkpoint(self):
        self.manager.preview(self.payload)
        self.event("cancelled", message="Stopped before starting")
        self.assertEqual(self.training["status"], TaskState.FAILED)
        self.assertEqual(self.launch.call_count, 1)
        self.assertIsNone(self.manager.training_preview)

    def test_sample_failure_resumes_training_and_preserves_the_error(self):
        self.manager.preview(self.payload)
        self.pause()
        self.event("error", message="Sample failed")
        self.assertEqual(self.manager.current["kind"], "train")
        self.assertEqual(self.manager.current["preview_error"], "Sample failed")
        self.assertTrue(read_json(self.manager.task_dir() / "request.json")["resume"])

    def test_explicit_stop_in_each_phase_cancels_automatic_continuation(self):
        for phase in TrainingPreviewPhase:
            with self.subTest(phase=phase):
                self.payload["output"] = str(self.run / "samples" / phase.value)
                if phase != TrainingPreviewPhase.PAUSING:
                    self.training = self.manager.start(
                        {"kind": "train", "project": str(self.project), "run": str(self.run)}
                    )
                    self.training["status"] = TaskState.RUNNING
                    self.training["total"] = 10
                self.manager.preview(self.payload)
                if phase != TrainingPreviewPhase.PAUSING:
                    self.pause()
                if phase == TrainingPreviewPhase.RESUMING:
                    self.event("result", result={"audio": "sample.wav"})
                launches = self.launch.call_count
                self.manager.stop()
                self.assertIsNone(self.manager.training_preview)
                self.event("cancelled", message="Explicit stop")
                self.assertEqual(self.launch.call_count, launches)

    def test_naturally_completed_training_gets_sample_without_redundant_resume(self):
        self.manager.preview(self.payload)
        self.pause(status="completed")
        self.event("result", result={"audio": "sample.wav"})
        self.assertEqual(self.launch.call_count, 2)
        self.assertIsNone(self.manager.training_preview)
        self.assertFalse(self.manager.busy)

    def test_force_stop_cancels_the_interlude(self):
        self.manager.preview(self.payload)
        with patch.object(self.manager, "_owned_process", return_value=Mock()) as owned:
            self.manager.force_stop()
            owned.return_value.terminate.assert_called_once()
        self.assertIsNone(self.manager.training_preview)
        self.event("error", message="Terminated")
        self.assertEqual(self.launch.call_count, 1)

    def test_stop_during_gpu_handoff_never_launches_the_pending_task(self):
        for force in (False, True):
            with self.subTest(force=force):
                if force:
                    self.manager.process = None
                    self.training = self.manager.start(
                        {"kind": "train", "project": str(self.project), "run": str(self.run)}
                    )
                    self.training["status"] = TaskState.RUNNING
                    self.training["total"] = 10
                    self.payload["output"] = str(self.run / "samples/force")
                self.manager.preview(self.payload)
                previous = Mock()
                self.manager.process = previous
                self.pause()
                self.assertIsNotNone(self.manager.pending)
                launches = self.launch.call_count
                if force:
                    self.manager.force_stop()
                else:
                    self.manager.stop()
                self.assertIsNone(self.manager.pending)
                self.assertIsNone(self.manager.training_preview)
                self.manager._exited(previous, 0)
                self.manager._deliver_finished()
                self.assertEqual(self.launch.call_count, launches)
                self.assertFalse(self.manager.busy)

    def test_resumed_training_validation_failure_ends_workflow(self):
        self.manager.preview(self.payload)
        self.pause()
        self.event("result", result={"audio": "sample.wav"})
        self.event("error", message="Training data changed")
        self.assertEqual(self.manager.current["status"], TaskState.FAILED)
        self.assertIsNone(self.manager.training_preview)
        self.assertEqual(self.launch.call_count, 3)

    def test_sample_process_that_cannot_start_still_restores_training(self):
        self.manager.preview(self.payload)
        self.pause()
        sample = self.manager.current
        self.assertEqual(sample["kind"], "preview")
        with patch.object(task_module.subprocess, "Popen", side_effect=OSError("cannot start")):
            TaskManager._launch(
                self.manager, sample, read_json(self.manager.task_dir() / "request.json")
            )
        self.assertEqual(sample["status"], TaskState.FAILED)
        self.assertIsNone(self.manager.process)
        with patch.object(self.manager, "_launch") as relaunch:
            self.manager._deliver_finished()
            relaunch.assert_called_once()
        self.assertEqual(self.manager.current["kind"], "train")
        self.assertIsNone(self.manager.pending)

    def test_selected_checkpoint_is_preserved_when_safe_save_prunes_the_original(self):
        self.manager.preview(self.payload)
        snapshot = Path(self.manager.training_preview.preview["checkpoint_snapshot"])
        self.assertEqual((snapshot / "adapter_model.safetensors").read_bytes(), b"adapter")
        self.assertFalse((snapshot / "trainer_state.pt").exists())
        self.assertTrue(snapshot.is_relative_to(self.run / "samples"))
        shutil.rmtree(self.selected)
        self.pause()
        request = read_json(self.manager.task_dir() / "request.json")
        self.assertEqual(request["checkpoint_snapshot"], str(snapshot))
        self.assertTrue(snapshot.is_dir())
        self.assertEqual(request["request"]["lora_adapter"], str(self.selected))

    def test_unproduced_samples_leave_no_pinned_adapter_behind(self):
        output = self.run / "samples/test"
        self.manager.preview(self.payload)
        self.assertTrue((output / "adapter").is_dir())
        self.manager.stop()  # still pausing: no sample task exists yet
        self.assertFalse(output.exists())
        self.event("cancelled", message="Stopped")
        for outcome in ("pause_failed", "sample_failed"):
            with self.subTest(outcome=outcome):
                self.training = self.manager.start(
                    {"kind": "train", "project": str(self.project), "run": str(self.run)}
                )
                self.training["status"] = TaskState.RUNNING
                self.training["total"] = 10
                self.manager.preview(self.payload)
                self.assertTrue((output / "adapter").is_dir())
                if outcome == "pause_failed":
                    self.event("error", message="Disk full")
                else:
                    self.pause()
                    self.event("error", message="Sample failed")
                    self.event("cancelled", message="Stopped")
                self.assertFalse(output.exists())

    def test_damaged_task_records_do_not_stop_startup(self):
        tasks = self.root / "tasks"
        (tasks / "partial").mkdir(parents=True)
        (tasks / "partial/task.json").write_text('{"id": "partial", "kin', encoding="utf-8")
        (tasks / "old").mkdir()
        write_json(tasks / "old/task.json", {"id": "old", "kind": "generate"})
        manager = TaskManager(AppStore(self.root), REPO)
        ids = {task["id"] for task in manager.tasks}
        self.assertIn("old", ids)
        self.assertNotIn("partial", ids)

    def test_restart_adopted_training_releases_the_gpu_before_the_sample_starts(self):
        # No process handle: the training process was adopted after a backend restart.
        self.training["pid"] = 4242
        self.manager.preview(self.payload)
        adopted = Mock()
        adopted.status.return_value = "running"
        with patch.object(self.manager, "_owned_process", return_value=adopted):
            self.pause()  # the adopted process is still alive while it tears down
        self.assertEqual(self.launch.call_count, 1)
        self.assertIsNotNone(self.manager.pending)
        self.assertIs(self.manager.handoff[0], adopted)
        with patch.object(self.manager, "_owned_process", return_value=None):
            self.manager.poll()  # waiting for the GPU is not an interrupted task
        self.assertEqual(self.manager.current["status"], TaskState.PREPARING)
        self.manager._check_handoff()
        self.assertEqual(self.launch.call_count, 1)
        adopted.is_running.return_value = False
        self.manager._check_handoff()
        self.assertEqual(self.launch.call_count, 2)
        self.assertIsNone(self.manager.pending)
        self.assertIsNone(self.manager.handoff)

    def test_snapshot_rejects_output_outside_the_training_project_before_stopping(self):
        with self.assertRaises(BusinessError):
            self.manager.preview({**self.payload, "output": str(self.root / "outside")})
        self.assertIsNone(self.manager.training_preview)
        self.assertEqual(self.training["status"], TaskState.RUNNING)
        self.assertFalse((self.manager.task_dir(self.training) / "stop").exists())

    def test_ends_the_manager_decides_are_announced_as_events(self):
        events = []
        self.manager.event_listeners.append(lambda task, event, fields: events.append(event))
        self.manager.stop()
        self.assertEqual(events, ["stopping"])
        with patch.object(self.manager, "_owned_process", return_value=None):
            self.manager.poll()
        self.assertEqual(events, ["stopping", "error"])
        self.assertEqual(self.training["status"], TaskState.INTERRUPTED)


class WorkerProgressTests(unittest.TestCase):
    def test_copy_progress_reports_a_few_times_a_second_and_always_the_end(self):
        from irodori_tts.desktop.worker import copy_progress

        channel = Mock()
        report = copy_progress(channel, lambda done, total: f"{done}/{total}")
        total = 1000 * 4 * 1024**2
        for chunk in range(1, 1001):
            report(chunk * 4 * 1024**2, total)
        self.assertLess(channel.emit.call_count, 10)
        self.assertEqual(channel.emit.call_args.kwargs["step"], round(total / 1000**2))


class LaunchFlagTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.manager = TaskManager(AppStore(Path(self.temp.name)), REPO, worker_module=FAKE)

    def launched(self, kind, side_effect=None):
        popen = Mock()
        popen.return_value.pid = 4321
        popen.return_value.stdout = None
        popen.side_effect = side_effect
        with patch.object(task_module.subprocess, "Popen", popen):
            self.manager.start({"kind": kind})
        self.manager.current["status"] = TaskState.COMPLETED
        if self.manager.process is not None:
            self.manager.process.finish()
        self.manager.process = None
        return popen

    @unittest.skipUnless(os.name == "nt", "job objects are Windows only")
    def test_training_breaks_away_from_the_apps_job_and_nothing_else_does(self):
        train = self.launched("train")
        flags = train.call_args.kwargs["creationflags"]
        self.assertTrue(flags & task_module.CREATE_BREAKAWAY_FROM_JOB)
        # Training writes its output to its log file, never to a pipe that dies with us.
        self.assertNotEqual(train.call_args.kwargs["stdout"], subprocess.PIPE)
        for kind in ("generate", "initialize", "resources"):
            with self.subTest(kind=kind):
                popen = self.launched(kind)
                flags = popen.call_args.kwargs["creationflags"]
                self.assertFalse(flags & task_module.CREATE_BREAKAWAY_FROM_JOB)

    @unittest.skipUnless(os.name == "nt", "job objects are Windows only")
    def test_a_job_that_refuses_breakaway_still_runs_the_training(self):
        refused = PermissionError(5, "Access is denied")
        popen = self.launched("train", side_effect=[refused, Mock(pid=1, stdout=None)])
        self.assertEqual(popen.call_count, 2)
        self.assertFalse(
            popen.call_args.kwargs["creationflags"] & task_module.CREATE_BREAKAWAY_FROM_JOB
        )

    def test_only_generation_keeps_a_resident_worker(self):
        for kind, resident in (("generate", True), ("batch", True), ("train", False)):
            with self.subTest(kind=kind):
                popen = self.launched(kind)
                self.assertEqual("--serve" in popen.call_args.args[0], resident)
                env = popen.call_args.kwargs["env"]
                self.assertEqual(env.get("HF_HUB_OFFLINE") == "1", resident)
                self.assertTrue(env["IRODORI_TASK_EVENTS"].endswith("events.jsonl"))


def wait_until(manager, condition, timeout=20.0):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        manager.tick()
        if condition():
            return
        time.sleep(0.05)
    raise AssertionError(f"timed out; current task: {manager.current}")


class FakeWorkerTests(unittest.TestCase):
    """Real worker processes running tests.fake_worker."""

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.store = AppStore(self.root)
        self.manager = self.new_manager()
        self.events = []
        self.manager.event_listeners.append(
            lambda task, event, fields: self.events.append((task["id"], event, fields))
        )

    def new_manager(self):
        manager = TaskManager(self.store, REPO, worker_module=FAKE)
        self.addCleanup(self.reap, manager)
        return manager

    def reap(self, manager):
        process = manager.process
        if process is not None:
            process.kill()
            process.popen.wait(10)
            process.finish()
        current = manager.current
        if current and current.get("pid"):
            try:
                owned = psutil.Process(current["pid"])
                if FAKE in owned.cmdline():
                    owned.kill()
                    owned.wait(10)
            except psutil.Error:
                pass

    def finished(self, task):
        return lambda: task["status"] not in task_module.ACTIVE

    def test_a_completed_task_starts_the_one_it_carries(self):
        follow = {"kind": "transcribe", "fake": {"events": [["result", {"result": {"n": 2}}]]}}
        first = self.manager.start(
            {"kind": "models", "fake": {"events": [["result", {"result": {}}]]}, "then": follow}
        )
        wait_until(self.manager, lambda: self.manager.current["kind"] == "transcribe")
        second = self.manager.current
        wait_until(self.manager, self.finished(second))
        self.assertEqual(first["status"], TaskState.COMPLETED)
        self.assertEqual(second["status"], TaskState.COMPLETED)
        self.assertEqual(second["result"], {"n": 2})
        kinds = [event for task_id, event, _fields in self.events if task_id == second["id"]]
        self.assertEqual(kinds, ["queued", "running", "result"])
        self.assertIn("fake worker", (self.manager.task_dir(first) / "worker.log").read_text())

    def test_a_failed_task_does_not_start_the_next(self):
        follow = {"kind": "transcribe", "fake": {}}
        first = self.manager.start(
            {"kind": "models", "fake": {"events": [["error", {"message": "no"}]]}, "then": follow}
        )
        wait_until(self.manager, self.finished(first))
        for _ in range(5):
            self.manager.tick()
        self.assertIs(self.manager.current, first)
        self.assertEqual(first["status"], TaskState.FAILED)

    def test_the_resident_worker_serves_generations_and_is_released_for_other_work(self):
        done = {"fake": {"events": [["result", {"result": {"id": "a"}}]]}}
        first = self.manager.start({"kind": "generate", **done})
        wait_until(self.manager, self.finished(first))
        pid = self.manager.process.pid
        second = self.manager.start({"kind": "batch", **done})
        wait_until(self.manager, self.finished(second))
        self.assertEqual(self.manager.process.pid, pid)
        self.assertEqual(second["pid"], pid)
        self.assertIn(
            "runs " + second["id"], (self.manager.task_dir(second) / "worker.log").read_text()
        )
        # Other work waits for the resident worker to let go of the GPU.
        third = self.manager.start({"kind": "initialize", **done})
        self.assertIsNotNone(self.manager.pending)
        wait_until(self.manager, self.finished(third))
        self.assertNotEqual(third["pid"], pid)
        self.assertFalse(psutil.pid_exists(pid) and psutil.Process(pid).status() != "zombie")

    def test_release_lets_an_idle_resident_worker_exit(self):
        task = self.manager.start(
            {"kind": "generate", "fake": {"events": [["result", {"result": {}}]]}}
        )
        wait_until(self.manager, self.finished(task))
        answers = []
        self.manager.release(answers.append)
        wait_until(self.manager, lambda: answers)
        self.assertEqual(answers, [True])
        self.assertIsNone(self.manager.process)

    def speak(self):
        """Run a generation that loads the speech model, up to its end."""
        events = [["loaded", {"process_id": 1}], ["result", {"result": {}}]]
        task = self.manager.start({"kind": "generate", "fake": {"events": events}})
        wait_until(self.manager, self.finished(task))
        return task

    def test_the_loaded_model_is_known_until_its_process_is_gone(self):
        changes = []
        self.manager.model_listeners.append(changes.append)
        self.assertFalse(self.manager.model_loaded)
        self.speak()
        self.assertTrue(self.manager.model_loaded)
        pid = self.manager.process.pid
        self.speak()
        self.assertEqual(self.manager.process.pid, pid)
        self.assertEqual(changes, [True])
        # A crash counts as well.
        self.manager.process.kill()
        wait_until(self.manager, lambda: self.manager.process is None)
        self.assertEqual(changes, [True, False])
        # The next generation loads it again, and other work takes its place.
        self.speak()
        other = self.manager.start(
            {"kind": "initialize", "fake": {"events": [["result", {"result": {}}]]}}
        )
        wait_until(self.manager, self.finished(other))
        self.assertEqual(changes, [True, False, True, False])
        self.assertFalse(self.new_manager().model_loaded)

    def test_an_idle_model_is_unloaded_after_the_time_the_settings_give(self):
        self.speak()
        process = self.manager.process
        self.manager.idle_since -= 6 * 60
        self.manager.tick()
        self.assertIsNone(self.manager.release_deadline)
        self.store.settings["unload_after_minutes"] = 15
        self.manager.tick()
        self.assertIsNone(self.manager.release_deadline)
        self.store.settings["unload_after_minutes"] = 5
        self.manager.tick()
        self.assertIsNotNone(self.manager.release_deadline)
        # A generation started while it goes waits for a new process instead of being lost.
        task = self.speak()
        self.assertEqual(task["status"], TaskState.COMPLETED)
        self.assertIsNot(self.manager.process, process)
        self.assertTrue(self.manager.model_loaded)
        self.manager.tick()
        self.assertIsNone(self.manager.release_deadline)

    def test_a_running_task_is_never_unloaded(self):
        self.store.settings["unload_after_minutes"] = 5
        self.speak()
        task = self.manager.start({"kind": "generate", "fake": {"wait_stop": True}})
        self.manager.idle_since -= 60 * 60
        for _ in range(3):
            self.manager.tick()
        self.assertIsNone(self.manager.release_deadline)
        self.manager.stop()
        wait_until(self.manager, self.finished(task))
        self.assertTrue(self.manager.model_loaded)

    def test_stop_waits_for_the_worker_to_reach_a_safe_point(self):
        task = self.manager.start(
            {
                "kind": "train",
                "fake": {
                    "events": [["running", {"step": 0, "total": 10}]],
                    "wait_stop": True,
                    "stopped_events": [
                        ["saving", {"step": 3}],
                        ["result", {"result": {"status": "stopped", "step": 3}}],
                    ],
                },
            }
        )
        wait_until(self.manager, lambda: task.get("total") == 10)
        self.manager.stop()
        self.assertEqual(task["status"], TaskState.STOP_REQUESTED)
        wait_until(self.manager, self.finished(task))
        self.assertEqual(task["status"], TaskState.STOPPED)
        names = [event for task_id, event, _fields in self.events if task_id == task["id"]]
        self.assertEqual(names[-3:], ["stopping", "saving", "result"])

    def test_force_stop_ends_the_worker_and_its_children(self):
        task = self.manager.start({"kind": "resources", "fake": {"child": True, "hang": True}})
        pid_file = self.manager.task_dir(task) / "child.pid"
        wait_until(self.manager, pid_file.exists)
        child = psutil.Process(int(pid_file.read_text()))
        self.manager.force_stop()
        child.wait(10)
        wait_until(self.manager, self.finished(task))
        self.assertEqual(task["status"], TaskState.INTERRUPTED)
        self.assertEqual(self.events[-1][1], "error")
        self.assertIsNone(self.manager.process)

    def test_training_runs_again_after_saving_a_checkpoint(self):
        task = self.manager.start(
            {
                "kind": "train",
                "fake": {
                    "events": [
                        ["progress", {"step": 1, "total": 10}],
                        ["saving", {"step": 1}],
                        ["saved", {"step": 1}],
                        ["progress", {"step": 2, "total": 10}],
                    ],
                    "wait_stop": True,
                },
            }
        )
        wait_until(self.manager, lambda: task.get("step") == 2)
        self.assertEqual(task["status"], TaskState.RUNNING)
        self.manager.force_stop()
        wait_until(self.manager, self.finished(task))

    def test_a_worker_that_exits_without_an_answer_interrupts_its_task(self):
        task = self.manager.start({"kind": "initialize", "fake": {"exit_code": 3}})
        wait_until(self.manager, self.finished(task))
        self.assertEqual(task["status"], TaskState.INTERRUPTED)
        self.assertEqual(self.events[-1][1], "error")
        self.assertEqual(self.events[-1][2]["message"].params["p1"].value, 3)
        # Nothing but training leaves a checkpoint to resume from.
        self.assertEqual(self.events[-1][2]["message"].key, "tasks.compute_process_exited")

    def test_a_training_worker_that_exits_without_an_answer_points_to_its_checkpoints(self):
        task = self.manager.start({"kind": "train", "fake": {"exit_code": 3}})
        wait_until(self.manager, self.finished(task))
        self.assertEqual(task["status"], TaskState.INTERRUPTED)
        self.assertEqual(
            self.events[-1][2]["message"].key,
            "tasks.compute_process_exited_recover_from_the_latest",
        )

    def test_a_new_backend_adopts_the_training_that_outlived_the_old_one(self):
        task = self.manager.start({"kind": "train", "fake": {"wait_stop": True}})
        wait_until(self.manager, lambda: task["status"] == TaskState.RUNNING)
        worker = self.manager.process
        # The old backend goes away without stopping its training.
        self.manager.process = None
        worker.finish()
        adopter = self.new_manager()
        self.assertEqual(adopter.current["id"], task["id"])
        self.assertTrue(adopter.busy)
        adopter.tick()
        self.assertTrue(adopter.busy)
        # Its events keep arriving, and stopping it works through the stop file.
        adopter.stop()
        wait_until(adopter, lambda: not adopter.busy)
        self.assertEqual(adopter.current["status"], TaskState.STOPPED)
        worker.popen.wait(10)
        # A task that is not this app's worker is never adopted.
        record = read_json(adopter.task_dir() / "task.json")
        record.update(status="running", pid=os.getpid())
        write_json(adopter.task_dir() / "task.json", record)
        self.assertIsNone(self.new_manager().current)


class RecordWriteTests(unittest.TestCase):
    """A task record another program holds open for a moment (a diagnostics export)."""

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.root = Path(self.temp.name)
        self.manager = TaskManager(AppStore(self.root), REPO)
        self.launch = patch.object(self.manager, "_launch").start()
        self.addCleanup(patch.stopall)
        self.events = []
        self.manager.event_listeners.append(
            lambda task, event, fields: self.events.append((task["id"], event))
        )

    def append(self, task, kind, **values):
        task_dir = self.manager.task_dir(task)
        sequence = (
            sum(1 for _ in (task_dir / "events.jsonl").open()) + 1
            if (task_dir / "events.jsonl").exists()
            else 1
        )
        with (task_dir / "events.jsonl").open("a", encoding="utf-8") as stream:
            event = {"task_id": task["id"], "sequence": sequence, "type": kind, **values}
            stream.write(json.dumps(event) + "\n")

    def tick(self):
        with patch.object(self.manager, "_owned_process", return_value=Mock()):
            self.manager.tick()

    def test_a_locked_record_delays_the_end_until_it_can_be_written(self):
        first = self.manager.start({"kind": "models", "then": {"kind": "transcribe"}})
        self.append(first, "running", process_id=1)
        self.append(first, "result", result={"status": "completed"})
        real = task_module.write_json

        def locked(path, value):
            if value.get("status") == TaskState.COMPLETED:
                raise PermissionError(32, "in use")
            return real(path, value)

        with (
            patch.object(task_module, "write_json", side_effect=locked),
            patch.object(task_module, "WRITE_ATTEMPTS", 2),
            patch.object(task_module, "WRITE_RETRY", 0),
        ):
            self.tick()
            self.tick()
        # Nothing claims the end the record does not hold yet.
        self.assertEqual(first["status"], TaskState.RUNNING)
        self.assertEqual(read_json(self.manager.task_dir(first) / "task.json")["status"], "running")
        self.assertNotIn((first["id"], "result"), self.events)
        self.assertEqual(self.launch.call_count, 1)
        self.tick()
        self.assertEqual(first["status"], TaskState.COMPLETED)
        self.assertEqual(
            read_json(self.manager.task_dir(first) / "task.json")["status"], "completed"
        )
        self.assertEqual(self.events.count((first["id"], "result")), 1)
        # Its follow-up starts once the end is written.
        self.assertEqual(self.manager.current["kind"], "transcribe")
        self.assertEqual(self.launch.call_count, 2)

    @unittest.skipUnless(os.name == "nt", "Windows refuses to replace an open file")
    def test_a_record_held_open_for_a_moment_is_still_written(self):
        import threading

        task = self.manager.start({"kind": "models"})
        path = self.manager.task_dir(task) / "task.json"
        stream = path.open("rb")
        threading.Timer(0.2, stream.close).start()
        self.assertTrue(self.manager._write({**task, "status": "completed"}))
        self.assertEqual(read_json(path)["status"], "completed")

    def test_the_diagnostics_export_reads_a_record_that_is_being_replaced(self):
        import zipfile

        from irodori_tts.desktop.exports import export_diagnostics

        task = self.manager.start({"kind": "models"})
        path = self.manager.task_dir(task) / "task.json"
        real = Path.read_bytes
        calls = []

        def busy_once(self_path):
            if self_path == path and not calls:
                calls.append(1)
                raise PermissionError(32, "being replaced")
            return real(self_path)

        destination = self.root / "diagnostics.zip"
        with patch.object(Path, "read_bytes", busy_once):
            export_diagnostics(self.manager.store, destination)
        with zipfile.ZipFile(destination) as archive:
            record = json.loads(archive.read(f"tasks/{task['id']}.json"))
        self.assertEqual(record["id"], task["id"])
        self.assertEqual(calls, [1])

    def test_an_adopted_worker_that_ends_after_writing_its_result_completes(self):
        task = self.manager.start({"kind": "train"})
        task["status"] = TaskState.RUNNING

        def gone(_task):
            # The worker writes its result and exits between the read and the look.
            if not (self.manager.task_dir(task) / "events.jsonl").exists():
                self.append(task, "result", result={"status": "completed"})
            return None

        with patch.object(self.manager, "_owned_process", side_effect=gone):
            self.manager.tick()
        self.assertEqual(task["status"], TaskState.COMPLETED)
        self.assertEqual(task["result"], {"status": "completed"})
        self.assertNotIn((task["id"], "error"), self.events)

    def test_finish_listeners_run_without_the_lock(self):
        import threading

        held = []

        def listener(_task):
            outcome = []

            def probe():
                acquired = self.manager.lock.acquire(blocking=False)
                outcome.append(acquired)
                if acquired:
                    self.manager.lock.release()

            thread = threading.Thread(target=probe)
            thread.start()
            thread.join()
            held.append(not outcome[0])

        self.manager.finish_listeners.append(listener)
        task = self.manager.start({"kind": "models"})
        self.append(task, "result", result={})
        self.tick()
        self.assertEqual(held, [False])

    def test_a_result_written_before_the_exit_wins_over_a_locked_record(self):
        for handle in (True, False):
            with self.subTest(handle=handle):
                task = self.manager.start({"kind": "models"})
                task["status"] = TaskState.RUNNING
                if handle:
                    worker = Mock()
                    worker.poll.return_value = 0
                    worker.popen.returncode = 0
                    self.manager.process = worker
                # The worker wrote its result and exited; the record is locked while the end
                # is read, and free again by the time an interruption would be written.
                self.append(task, "result", result={"n": 1})
                real, refused = self.manager._write, []

                def locked(target, record=None, real=real, refused=refused):
                    if (record or target).get("status") == TaskState.COMPLETED and len(refused) < 3:
                        refused.append(1)
                        return False
                    return real(target, record)

                with (
                    patch.object(self.manager, "_write", side_effect=locked),
                    patch.object(self.manager, "_owned_process", return_value=None),
                ):
                    self.manager.tick()
                    self.assertTrue(self.manager.busy)
                    for _ in range(3):
                        self.manager.tick()
                self.assertEqual(len(refused), 3)
                self.assertIsNone(self.manager.process)
                self.assertEqual(task["status"], TaskState.COMPLETED)
                self.assertEqual(task["result"], {"n": 1})
                record = read_json(self.manager.task_dir(task) / "task.json")
                self.assertEqual(record["status"], "completed")
                events = [event for task_id, event in self.events if task_id == task["id"]]
                self.assertEqual(events.count("result"), 1)
                self.assertNotIn("error", events)

    def test_closing_lets_go_of_exited_workers_outside_the_lock(self):
        import threading

        held = []

        def finish():
            outcome = []

            def probe():
                acquired = self.manager.lock.acquire(blocking=False)
                outcome.append(acquired)
                if acquired:
                    self.manager.lock.release()

            thread = threading.Thread(target=probe)
            thread.start()
            thread.join()
            held.append(not outcome[0])

        worker = Mock()
        worker.finish.side_effect = finish
        self.manager.exited_workers.append(worker)
        self.assertIsNone(self.manager._close(False))
        self.assertEqual(held, [False])
        self.assertEqual(self.manager.exited_workers, [])


class AsyncManagerTests(unittest.TestCase):
    """What the event loop's thread does with the manager."""

    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.manager = TaskManager(AppStore(Path(self.temp.name)), REPO, worker_module=FAKE)
        self.addCleanup(FakeWorkerTests.reap, None, self.manager)

    def test_the_event_loop_keeps_running_while_a_pass_holds_the_lock(self):
        import asyncio
        import threading

        async def scenario():
            beats = []

            async def heartbeat():
                while True:
                    beats.append(time.monotonic())
                    await asyncio.sleep(0.02)

            beating = asyncio.create_task(heartbeat())
            entered = threading.Event()

            def slow_pass():
                with self.manager.lock:
                    entered.set()
                    time.sleep(0.5)

            worker = threading.Thread(target=slow_pass)
            worker.start()
            entered.wait()
            released = await self.manager.released()
            worker.join()
            beating.cancel()
            return released, beats

        released, beats = asyncio.run(scenario())
        self.assertTrue(released)
        # The loop went on beating while the release waited for the lock.
        self.assertGreater(len(beats), 10)

    def test_no_task_starts_while_the_manager_is_held(self):
        import asyncio

        from irodori_tts.server.tasks import TasksHeld

        async def scenario():
            self.manager.start_polling()
            task = await asyncio.to_thread(
                self.manager.start,
                {"kind": "generate", "fake": {"events": [["result", {"result": {}}]]}},
            )
            while task["status"] in task_module.ACTIVE:
                await asyncio.sleep(0.05)
            resident = self.manager.process
            self.assertIsNotNone(resident)
            async with self.manager.exclusive() as released:
                self.assertTrue(released)
                self.assertIsNone(self.manager.process)
                with self.assertRaises(TasksHeld):
                    await asyncio.to_thread(self.manager.start, {"kind": "generate"})
                # The deletion would run here; nothing was queued behind it.
                await asyncio.sleep(0.3)
                self.assertIsNone(self.manager.process)
                self.assertIsNone(self.manager.pending)
            follow = await asyncio.to_thread(
                self.manager.start, {"kind": "generate", "fake": {"hang": True}}
            )
            self.assertIs(self.manager.current, follow)
            with self.assertRaises(TasksHeld):
                async with self.manager.exclusive():
                    pass
            await self.manager.close(kill=True)

        asyncio.run(scenario())

    def test_closing_waits_for_the_pass_in_flight(self):
        import asyncio
        import threading

        task = self.manager.start({"kind": "models", "fake": {"hang": True}})
        self.manager.pending = (task, {"kind": "models", "fake": {"hang": True}})
        dead = Mock()
        dead.is_running.return_value = False
        self.manager.handoff = (dead, time.monotonic() + 60)
        self.manager.process.kill()
        self.manager.process.popen.wait(10)
        self.manager.process.finish()
        self.manager.process = None
        check = self.manager._check_handoff
        entered = threading.Event()

        def checking():
            entered.set()
            check()

        async def scenario():
            with patch.object(self.manager, "_check_handoff", side_effect=checking):
                self.manager.start_polling()
                # A pass is now inside the handoff check, about to launch.
                self.assertTrue(await asyncio.to_thread(entered.wait, 10))
                await self.manager.close(kill=True)
            return self.manager.process

        process = asyncio.run(scenario())
        # The launch of that pass was seen and ended; nothing launches afterwards.
        self.assertIsNotNone(process)
        self.assertIsNotNone(process.poll())
        self.manager.pending = (task, {"kind": "models"})
        with patch.object(task_module.subprocess, "Popen") as popen:
            self.manager._launch(task, {"kind": "train"})
            self.manager.tick()
        popen.assert_not_called()


if __name__ == "__main__":
    unittest.main()
