"""A task lane: one task at a time, each in a worker process. The server keeps two lanes,
one for compute work and one for model downloads, so a download does not hold up training.

Workers are started with `subprocess.Popen` and followed by a poll every 150 ms, which reads
the events a worker appends to its task folder (`events.jsonl`). A worker is stopped through
the stop file it checks at safe points; a resident worker (generate, preview, batch) keeps
the model loaded and takes the next task on stdin.

Every method may be called from any thread: one lock serialises them with the poll, so the
event loop's thread never takes it (async callers go through `asyncio.to_thread`). Event
listeners receive each task event as `(task, event, fields)` under that lock and must only hand
it on; finish listeners run after the poll has let go of it.
"""

from __future__ import annotations

import asyncio
import collections
import contextlib
import json
import os
import subprocess
import sys
import threading
import time
from collections.abc import Callable
from dataclasses import dataclass
from datetime import UTC, datetime
from enum import StrEnum
from pathlib import Path

from irodori_tts.desktop import messages
from irodori_tts.desktop.asr import launch_environment
from irodori_tts.desktop.messages import BusinessError, error_message, fmt, restore, t
from irodori_tts.desktop.pytorch_layer import require_ready
from irodori_tts.desktop.resources import hub_environment
from irodori_tts.desktop.storage import AppStore, now, read_json, stamp, write_json
from irodori_tts.desktop.training import (
    complete_checkpoint,
    discard_preview_snapshot,
    snapshot_preview_checkpoint,
)

# How long a launch waits for an adopted compute process (one that outlived a backend
# restart) to release the GPU after its task reported the end.
HANDOFF_TIMEOUT = 60.0
# How long an idle compute process gets to exit when asked, in seconds.
RELEASE_TIMEOUT = 10.0
POLL_INTERVAL = 0.15
# A task record another program has open (a diagnostics export reading it) cannot be replaced
# on Windows for a moment; a write is tried this often, this far apart.
WRITE_ATTEMPTS = 20
WRITE_RETRY = 0.05
RESIDENT_KINDS = frozenset({"generate", "preview", "batch"})
# Tasks that only fetch, install or copy model files; they run in a lane of their own.
DOWNLOAD_KINDS = frozenset(
    {"resources", "models", "addon", "pytorch", "import_models", "export_models"}
)
WORKER_MODULE = "irodori_tts.desktop.worker"

CREATE_NO_WINDOW = getattr(subprocess, "CREATE_NO_WINDOW", 0)
CREATE_BREAKAWAY_FROM_JOB = 0x01000000


class TasksHeld(Exception):
    """No task may start: the manager is held for file work, or the backend is closing.
    `task` is the running task, when one runs."""

    def __init__(self, task: dict | None = None):
        super().__init__("tasks are held")
        self.task = task


class TrainingPreviewPhase(StrEnum):
    PAUSING = "pausing"
    GENERATING = "generating"
    RESUMING = "resuming"


@dataclass
class TrainingPreview:
    """A sample made in the middle of training: training saves and stops, the sample is
    generated, and training resumes from what it saved."""

    training_task_id: str
    training: dict
    preview: dict
    phase: TrainingPreviewPhase = TrainingPreviewPhase.PAUSING
    task_id: str | None = None
    resume: bool = True


class TaskState(StrEnum):
    PREPARING = "preparing"
    RUNNING = "running"
    STOP_REQUESTED = "stop_requested"
    SAVING = "saving"
    COMPLETED = "completed"
    STOPPED = "stopped"
    FAILED = "failed"
    INTERRUPTED = "interrupted"


ACTIVE = {TaskState.PREPARING, TaskState.RUNNING, TaskState.STOP_REQUESTED, TaskState.SAVING}


def resource_action(payload: dict) -> str:
    if payload.get("update"):
        return "update"
    return "repair" if payload.get("repair") else "verify" if payload.get("verify") else "download"


def kill_children(pid: int) -> None:
    """End the processes a compute process started (an installer, say): killing a process on
    Windows leaves its children running."""
    import psutil

    try:
        children = psutil.Process(pid).children(recursive=True)
    except (TypeError, ValueError, OSError, psutil.Error):
        return
    for child in children:
        with contextlib.suppress(psutil.Error):
            child.kill()


class Worker:
    """A launched worker process. Its output goes to the worker.log of the task it runs: a
    resident worker's through a pipe, since it moves on to other tasks; any other worker's
    straight into the file, so a training run that outlives the backend keeps logging."""

    def __init__(self, popen: subprocess.Popen, task_id: str, directory: Path, log=None):
        self.popen = popen
        self.task_id = task_id
        self.task_directory = directory
        self.log = log
        self.reader = None
        if popen.stdout is not None:
            self.reader = threading.Thread(
                target=self._copy_output, name=f"worker-log-{popen.pid}", daemon=True
            )
            self.reader.start()

    @property
    def pid(self) -> int:
        return self.popen.pid

    def _copy_output(self):
        stream = self.popen.stdout
        while True:
            try:
                data = stream.read1(65536)
            except (OSError, ValueError):
                return
            if not data:
                return
            # Output that follows a new task line belongs to the task the worker now runs.
            with (
                contextlib.suppress(OSError),
                (self.task_directory / "worker.log").open("ab") as log,
            ):
                log.write(data)

    def write(self, data: bytes) -> bool:
        if self.popen.stdin is None:
            return False
        try:
            self.popen.stdin.write(data)
            self.popen.stdin.flush()
            return True
        except (OSError, ValueError):
            return False

    def close_input(self) -> None:
        if self.popen.stdin is not None:
            with contextlib.suppress(OSError, ValueError):
                self.popen.stdin.close()

    def poll(self):
        return self.popen.poll()

    def kill(self) -> None:
        kill_children(self.pid)
        with contextlib.suppress(OSError):
            self.popen.kill()

    def finish(self) -> None:
        """Release the handles of an exited process."""
        if self.reader is not None:
            self.reader.join(2)
        for stream in (self.popen.stdin, self.popen.stdout, self.log):
            if stream is not None:
                with contextlib.suppress(OSError, ValueError):
                    stream.close()


EventListener = Callable[[dict, str, dict], None]
TaskListener = Callable[[dict], None]


class TaskManager:
    """`owns` says which task kinds belong to this lane (all by default): it adopts only those
    after a restart. `lock` is shared by lanes whose starts must be decided together. A chained
    task of a kind the lane does not own goes to `hand_on(task, follow)`."""

    def __init__(
        self,
        store: AppStore,
        repo: Path,
        *,
        worker_module: str = WORKER_MODULE,
        owns: Callable[[str], bool] | None = None,
        lock: threading.RLock | None = None,
    ):
        self.store, self.repo = store, repo
        self.worker_module = worker_module
        self.owns = owns or (lambda kind: True)
        self.hand_on: Callable[[dict, dict], None] | None = None
        self.lock = lock or threading.RLock()
        self.process: Worker | None = None
        self.current: dict | None = None
        self.resident = False
        self.pending: tuple[dict, dict] | None = None
        # A completed preprocessing whose training is about to start (see start_next). The lane
        # stays busy meanwhile, so that no other task takes the training's place.
        self.continuing: dict | None = None
        # An interlude belongs to this backend session. After a crash, the normal task
        # recovery keeps the saved training resumable without starting work on its own.
        self.training_preview: TrainingPreview | None = None
        self.offsets: dict[str, int] = {}
        self.tasks: list[dict] = []
        self.finished_tasks: list[dict] = []
        # Live step timestamps (for the remaining-time estimate) and per-step losses read from
        # each task's event log. Neither is persisted beyond the logs the worker already writes.
        self.samples: dict[str, collections.deque] = {}
        self.series: dict[str, dict] = {}
        # Waits for an adopted process to exit before the pending launch (no Popen handle
        # exists for it, so its exit is only seen by looking).
        self.handoff = None
        # Who waits for the compute process to exit (release), and until when.
        self.releasing: list[Callable[[bool], None]] = []
        self.release_deadline: float | None = None
        # Whether the compute process holds a speech model, and who is told when that changes.
        self.model_loaded = False
        self.model_listeners: list[Callable[[bool], None]] = []
        self.idle_since = time.monotonic()
        self.event_listeners: list[EventListener] = []
        self.change_listeners: list[TaskListener] = []
        self.finish_listeners: list[TaskListener] = []
        self._runner: asyncio.Task | None = None
        # Held for file work that needs the compute process gone (deleting a LoRA model); closing
        # once the backend shuts down. Neither lets a task start.
        self.held = False
        self.closing = False
        # A whole poll pass, so closing can wait for the one in flight.
        self.pass_lock = threading.Lock()
        # Exited workers whose handles (and output reader) are let go outside the lock.
        self.exited_workers: list[Worker] = []
        # Changes to ended tasks whose record was locked: (task, changes, event), by task id.
        self.amendments: dict[str, tuple[dict, dict, str | None]] = {}
        self._load()

    # Listeners

    def _event(self, task: dict, event: str, **fields) -> None:
        for listener in list(self.event_listeners):
            listener(task, event, fields)

    def _changed(self, task: dict) -> None:
        for listener in list(self.change_listeners):
            listener(task)

    def announce(self, task: dict, event: str, **fields) -> None:
        """Send an event about a task that the worker did not write (a follow-up that failed)."""
        with self.lock:
            self._event(task, event, **fields)

    def _model_loaded(self, loaded: bool) -> None:
        if loaded != self.model_loaded:
            self.model_loaded = loaded
            for listener in list(self.model_listeners):
                listener(loaded)

    # Records

    def _write(self, task: dict, record: dict | None = None) -> bool:
        """Write a task record; False when it stayed locked through every attempt."""
        path = self.task_dir(task) / "task.json"
        for attempt in range(WRITE_ATTEMPTS):
            try:
                write_json(path, record if record is not None else task)
                return True
            except PermissionError:
                if attempt + 1 < WRITE_ATTEMPTS:
                    time.sleep(WRITE_RETRY)
        return False

    def _load(self):
        for path in sorted((self.store.root / "tasks").glob("*/task.json"), reverse=True):
            # One damaged or half-written record must not stop the backend from starting.
            try:
                task = read_json(path)
                if not isinstance(task, dict) or not task.get("id") or not task.get("kind"):
                    continue
                if not self.owns(task["kind"]):
                    continue
                if task.get("status") in ACTIVE:
                    # Only this app's verified command line can remain active after a crash.
                    if self._owned_process(task):
                        self.current = task
                    else:
                        task.update(
                            status=TaskState.INTERRUPTED,
                            message=t("tasks.previous_process_ended_check_the_complete_recovery"),
                        )
                        write_json(path, task)
            except (OSError, ValueError, KeyError, TypeError):
                continue
            task.setdefault("status", TaskState.INTERRUPTED)
            task.setdefault("created", "")
            self.tasks.append(task)
        self.tasks.sort(key=lambda task: task.get("created") or "", reverse=True)

    def _owned_process(self, task):
        try:
            import psutil

            process = psutil.Process(task.get("pid", -1))
            command = process.cmdline()
            return (
                process
                if self.worker_module in command and any(task["id"] in part for part in command)
                else None
            )
        except (ValueError, OSError, psutil.Error):
            return None

    def find(self, task_id: str) -> dict | None:
        with self.lock:
            return next((task for task in self.tasks if task["id"] == task_id), None)

    def task_dir(self, task=None) -> Path:
        return self.store.root / "tasks" / (task or self.current)["id"]

    @property
    def busy(self) -> bool:
        return (
            self.training_preview is not None
            or self.continuing is not None
            or (self.current is not None and self.current["status"] in ACTIVE)
        )

    # Training samples

    def can_preview_training(self, run_root) -> bool:
        task = self.current
        return bool(
            self.training_preview is None
            and task
            and task["kind"] == "train"
            and task["status"] == TaskState.RUNNING
            and task.get("total", 0) > 0
            and task.get("run") == str(run_root)
        )

    def preview(self, payload: dict) -> dict:
        """Start a sample of a training run; while that run trains, pause it for the sample
        and resume it afterwards."""
        require_ready(payload["kind"])
        with self.lock:
            self._check_open()
            if not self.busy:
                return self._start(payload)
            if not self.can_preview_training(payload["run"]):
                training = self.current is not None and self.current["kind"] == "train"
                raise BusinessError(
                    t(
                        "tasks.preview_wait_for_training"
                        if training
                        else "tasks.preview_wait_for_task"
                    )
                )
            checkpoint = Path(payload["request"]["lora_adapter"])
            if not complete_checkpoint(checkpoint):
                raise BusinessError(t("page_models.select_a_complete_checkpoint"))
            training = read_json(self.task_dir() / "request.json")
            training_id = self.current["id"]
        # The copy is the slow part; the poll goes on meanwhile.
        snapshot = snapshot_preview_checkpoint(
            Path(training["project"]), checkpoint, Path(payload["output"]) / "adapter"
        )
        with self.lock:
            if (
                self.current is None
                or self.current["id"] != training_id
                or not self.can_preview_training(payload["run"])
                or self.held
                or self.closing
            ):
                self._discard_snapshot({**payload, "checkpoint_snapshot": str(snapshot)})
                raise BusinessError(t("tasks.preview_wait_for_training"))
            self.training_preview = TrainingPreview(
                self.current["id"],
                {**training, "resume": True},
                {**payload, "checkpoint_snapshot": str(snapshot)},
            )
            # Suppress the ordinary end-of-training sample for this intentional pause.
            self.current["preview_pause"] = True
            self._request_stop()
            return self.current

    def preview_phase(self) -> str | None:
        return self.training_preview.phase.value if self.training_preview else None

    # Starting

    def start(self, payload: dict) -> dict:
        """Start a task; while another runs, that one is returned instead."""
        require_ready(payload["kind"])
        with self.lock:
            self._check_open()
            if self.busy:
                return self.current
            return self._start(payload)

    def start_next(self, task: dict, payload: dict) -> dict | None:
        """Start what a completed task kept the lane for; None when it was stopped meanwhile."""
        require_ready(payload["kind"])
        with self.lock:
            self._check_open()
            if self.continuing is not task:
                return None
            self.continuing = None
            return self._start(payload)

    def _drop_next(self) -> None:
        """Stop between two tasks: what the completed one kept the lane for does not start."""
        task, self.continuing = self.continuing, None
        self._event(task, "cancelled", message=t("tasks.stopped"), status=task["status"])
        self._changed(task)

    def _check_open(self) -> None:
        if self.held or self.closing:
            raise TasksHeld(self.current if self.busy else None)

    def _start(self, payload: dict) -> dict:
        previous = self.current
        task = {
            "id": stamp(),
            "kind": payload["kind"],
            "status": TaskState.PREPARING,
            "created": now(),
            "step": 0,
            "total": 0,
            "message": t("tasks.preparing"),
            "sequence": 0,
            "project": payload.get("project"),
            "run": payload.get("run"),
        }
        if payload["kind"] == "batch":
            # Finds the items a stopped or failed batch did finish.
            task["batch"] = payload.get("batch")
        if payload["kind"] == "resources":
            task["action"] = resource_action(payload)
        if payload.get("lora_model_id"):
            task["lora_model_id"] = payload["lora_model_id"]
        directory = self.task_dir(task)
        directory.mkdir(parents=True)
        payload = {**payload, "resource_root": str(self.store.root / "resources")}
        if payload["kind"] in RESIDENT_KINDS:
            payload["watermark"] = bool(self.store.settings.get("watermark"))
        write_json(directory / "request.json", payload)
        write_json(directory / "task.json", task)
        self.tasks.insert(0, task)
        self.current = task
        adopted = (
            None
            if self.process or not previous or not previous.get("pid")
            else self._owned_process(previous)
        )
        self._event(task, "queued", status=task["status"], message=task["message"])
        if self.process and self.resident:
            if payload["kind"] in RESIDENT_KINDS and self.process.write(
                (json.dumps({"task": str(directory)}) + "\n").encode()
            ):
                # Output that follows belongs to the task the resident worker now runs.
                self.process.task_directory = directory
                task["pid"] = self.process.pid
                self._write(task)
                self._changed(task)
                return task
            self.pending = (task, payload)
            self.process.write(b'{"command":"shutdown"}\n')
            self.resident = False
            self.release_deadline = time.monotonic() + RELEASE_TIMEOUT
            task["message"] = t("tasks.releasing_inference_resources")
        elif self.process or adopted:
            self.pending = (task, payload)
            task["message"] = t("tasks.waiting_for_the_compute_process_to_release")
            if adopted:
                self.handoff = (adopted, time.monotonic() + HANDOFF_TIMEOUT)
        else:
            self._launch(task, payload)
        self._changed(task)
        return task

    def _check_handoff(self):
        if self.pending is None or self.handoff is None:
            self.handoff = None
            return
        process, deadline = self.handoff
        try:
            alive = process.is_running() and process.status() != "zombie"
        except Exception:
            alive = False
        if alive and time.monotonic() < deadline:
            return
        self.handoff = None
        task, payload = self.pending
        self.pending = None
        self._launch(task, payload)

    def worker_command(self, directory: Path, serve: bool) -> list[str]:
        return [sys.executable, "-m", self.worker_module, str(directory)] + (
            ["--serve"] if serve else []
        )

    def worker_environment(self, task: dict, payload: dict) -> dict[str, str]:
        directory = self.task_dir(task)
        env = dict(os.environ)
        env.update(
            {
                "IRODORI_TASK_ID": task["id"],
                "IRODORI_TASK_EVENTS": str(directory / "events.jsonl"),
                "IRODORI_TASK_STOP": str(directory / "stop"),
                "PYTHONUTF8": "1",
                "PYTHONIOENCODING": "utf-8",
                messages.LANGUAGE_VARIABLE: messages.language(),
                **hub_environment(self.store.settings),
            }
        )
        # Backends whose packages conflict with the application's run with their add-on first.
        inherited = {"PYTHONPATH": env["PYTHONPATH"]} if "PYTHONPATH" in env else {}
        env.update(launch_environment(payload, inherited))
        # Generating only reads what the resource task verified. Online, silentcipher would
        # fetch the newest revision of its whole repository instead of the pinned files.
        if payload["kind"] in RESIDENT_KINDS:
            env["HF_HUB_OFFLINE"] = "1"
        return env

    def _launch(self, task: dict, payload: dict) -> None:
        if self.closing:
            # The next backend finds the record without a process and marks it interrupted.
            return
        directory = self.task_dir(task)
        self.resident = payload["kind"] in RESIDENT_KINDS
        command = self.worker_command(directory, self.resident)
        options = {
            "cwd": str(self.repo),
            "env": self.worker_environment(task, payload),
            "stderr": subprocess.STDOUT,
        }
        log = None
        try:
            if self.resident:
                options.update(stdin=subprocess.PIPE, stdout=subprocess.PIPE)
            else:
                log = (directory / "worker.log").open("ab")
                options.update(stdin=subprocess.DEVNULL, stdout=log)
            flags = CREATE_NO_WINDOW
            # A training run survives the backend: the app's job object would end it with
            # the app, and the next backend adopts it instead.
            if payload["kind"] == "train" and os.name == "nt":
                try:
                    popen = subprocess.Popen(
                        command, creationflags=flags | CREATE_BREAKAWAY_FROM_JOB, **options
                    )
                except PermissionError:
                    # A job that does not allow breakaway refuses the flag.
                    popen = subprocess.Popen(command, creationflags=flags, **options)
            else:
                popen = subprocess.Popen(command, creationflags=flags, **options)
        except OSError as exc:
            if log is not None:
                log.close()
            self.resident = False
            self._finish(TaskState.FAILED, str(exc))
            return
        self.process = Worker(popen, task["id"], directory, log)
        task["pid"] = popen.pid
        self._write(task)

    # Following

    def tick(self) -> None:
        """One pass of the poll: exits, events, waits, then the finished tasks' follow-ups
        outside the lock."""
        with self.pass_lock:
            with self.lock:
                if self.closing:
                    return
                process = self.process
                if process is not None and process.poll() is not None:
                    self._exited(process, process.popen.returncode)
                self._poll()
                self._check_handoff()
                if self.release_deadline is not None and time.monotonic() >= self.release_deadline:
                    self._release_timed_out()
                self._unload_when_idle()
                for task, _changes, _event in list(self.amendments.values()):
                    self._amend(task, {})
            self._deliver_finished()

    def _unload_when_idle(self) -> None:
        """Release a speech model nobody has used for as long as the settings keep one. The
        pass holds the lock, so a task that starts now waits for the process to go."""
        minutes = self.store.settings.get("unload_after_minutes")
        if (
            minutes
            and self.model_loaded
            and not self.busy
            and not self.held
            and self.release_deadline is None
            and time.monotonic() - self.idle_since >= minutes * 60
        ):
            self.release(lambda _released: None)

    def _exited(self, process: Worker, code) -> None:
        self._poll()
        self.exited_workers.append(process)
        if self.process is process:
            self.process = None
            self._model_loaded(False)
            self._released(True)
        if self.pending:
            task, payload = self.pending
            self.pending = None
            self._launch(task, payload)
            return
        self.resident = False
        # An end the worker wrote but a locked record held back is applied by a later pass.
        if self.busy and not self._unread_end(self.current):
            # Only training leaves checkpoints to resume from.
            key = (
                "tasks.compute_process_exited_recover_from_the_latest"
                if self.current["kind"] == "train"
                else "tasks.compute_process_exited"
            )
            self._finish(TaskState.INTERRUPTED, t(key, p1=fmt(code, "", -1)))

    def poll(self) -> None:
        with self.lock:
            self._poll()

    def _poll(self) -> None:
        if not self.current:
            return
        task = self.current
        self._read_events(task)
        if (
            self.busy
            and self.process is None
            and self.pending is None
            and not self._owned_process(task)
        ):
            # The process may have written its last events just before it went.
            self._read_events(task)
            if task["status"] in ACTIVE and not self._unread_end(task):
                self._finish(
                    TaskState.INTERRUPTED,
                    t("tasks.previous_compute_process_ended_check_the_complete"),
                )

    def _unread_end(self, task: dict) -> bool:
        """Whether the task's event log still holds a final event not yet applied (its record
        was locked): a task whose process is gone then ends as the worker said, not interrupted."""
        path = self.task_dir(task) / "events.jsonl"
        if not path.exists():
            return False
        with path.open("rb") as stream:
            stream.seek(self.offsets.get(task["id"], 0))
            while line := stream.readline():
                if not line.endswith(b"\n"):
                    break
                try:
                    event = json.loads(line)
                except ValueError:
                    continue
                if (
                    isinstance(event, dict)
                    and event.get("task_id") == task["id"]
                    and event.get("type") in {"result", "error", "cancelled"}
                    and event.get("sequence", 0) > task["sequence"]
                ):
                    return True
        return False

    def _read_events(self, task: dict) -> None:
        """Apply the events the worker appended since the last pass; everything read in one
        pass updates the record once. A final event moves the offset past itself only once
        the task's end is written down, so a locked record is tried again next pass."""
        path = self.task_dir(task) / "events.jsonl"
        if task["status"] not in ACTIVE or not path.exists():
            return
        updated = stepped = False
        with path.open("rb") as stream:
            stream.seek(self.offsets.get(task["id"], 0))
            while line := stream.readline():
                if not line.endswith(b"\n"):
                    break
                after = stream.tell()
                try:
                    event = restore(json.loads(line))
                except ValueError:
                    self.offsets[task["id"]] = after
                    continue
                if event["task_id"] != task["id"] or event["sequence"] <= task["sequence"]:
                    self.offsets[task["id"]] = after
                    continue
                kind = event["type"]
                fields = {
                    key: value
                    for key, value in event.items()
                    if key not in {"task_id", "type", "sequence"}
                }
                if kind in {"result", "error", "cancelled"}:
                    if kind == "result":
                        result_status = event["result"].get("status")
                        status = (
                            TaskState.STOPPED if result_status == "stopped" else TaskState.COMPLETED
                        )
                        message = t("tasks.task_complete")
                        extra = {"result": event["result"]}
                    else:
                        status = TaskState.FAILED if kind == "error" else TaskState.STOPPED
                        message = event.get("message", "")
                        # Where it stopped: the step and the file, when the worker knows them.
                        extra = {k: event[k] for k in ("phase", "item", "items") if k in event}
                    extra["sequence"] = event["sequence"]
                    if not self._finish(status, message, announce=False, extra=extra):
                        break
                    self.offsets[task["id"]] = after
                    self._event(task, kind, **fields)
                    updated = False
                    break
                self.offsets[task["id"]] = after
                task["sequence"] = event["sequence"]
                if kind in {"loaded", "unloaded"}:
                    # Of the worker this backend runs: an earlier one's has gone with it.
                    self._model_loaded(kind == "loaded" and self.process is not None)
                self._event(task, kind, **fields)
                if kind == "stopped":
                    task.update(step=event["step"], message=t("tasks.complete_checkpoint_saved"))
                else:
                    if (
                        kind == "progress"
                        and self.training_preview
                        and self.training_preview.phase == TrainingPreviewPhase.RESUMING
                        and task["id"] == self.training_preview.task_id
                    ):
                        self.training_preview = None
                    if kind in {"running", "saving"} and task["status"] != TaskState.STOP_REQUESTED:
                        task["status"] = TaskState(kind)
                    elif kind in {"saved", "progress"} and task["status"] == TaskState.SAVING:
                        # Training goes on after a checkpoint without saying it runs again.
                        task["status"] = TaskState.RUNNING
                    for key in ("step", "total", "message", "loss", "phase", "item"):
                        if key in event:
                            task[key] = event[key]
                    stepped = stepped or "step" in event
                    updated = True
        if updated:
            if stepped:
                queue = self.samples.setdefault(task["id"], collections.deque(maxlen=200))
                if not queue or queue[-1][1] != task["step"]:
                    queue.append((time.monotonic(), task["step"]))
            # Progress is written when it can be; the next update carries it otherwise.
            self._write(task)
            self._changed(task)

    def _finish(self, status, message, *, announce=True, extra=None) -> bool:
        """End the current task, once its record says so: a record that cannot be written
        leaves the task running in memory too, to be ended on a later pass. A worker's own
        final event is sent by the caller; an end the manager decides is announced as an
        `error` (interrupted or failed) or `cancelled` (stopped) event."""
        if self.current is None or self.current["status"] not in ACTIVE:
            return False
        task = self.current
        changes = {**(extra or {}), "status": status, "message": message, "ended": now()}
        if not self._write(task, {**task, **changes}):
            return False
        task.update(changes)
        if status == TaskState.COMPLETED and task["kind"] == "initialize":
            request = read_json(self.task_dir(task) / "request.json", {}) or {}
            if request.get("train"):
                self.continuing = task
        self.idle_since = time.monotonic()
        if announce:
            if status == TaskState.STOPPED:
                self._event(task, "cancelled", message=message, status=status)
            elif status != TaskState.COMPLETED:
                self._event(task, "error", message=message, status=status)
        self._changed(task)
        # Delivered after the pass, never from inside the old process's event iteration.
        self.finished_tasks.append(task)
        return True

    def _amend(self, task: dict, changes: dict, event: str | None = None) -> bool:
        """Change an ended task once its record says so; a locked record keeps the change
        waiting (merged with any earlier one) for the next pass. `event` is sent with the
        task's status and message once the change is written."""
        waiting = self.amendments.pop(task["id"], None)
        if waiting is not None:
            changes = {**waiting[1], **changes}
            event = event or waiting[2]
        if not self._write(task, {**task, **changes}):
            self.amendments[task["id"]] = (task, changes, event)
            return False
        task.update(changes)
        if event:
            self._event(task, event, message=task["message"], status=task["status"])
        self._changed(task)
        return True

    def _deliver_finished(self) -> None:
        """The follow-ups of finished tasks: the sample interlude moves on under the lock;
        finish listeners (which may copy files or start work themselves) and the chained
        task run outside it."""
        with self.lock:
            tasks, self.finished_tasks = self.finished_tasks, []
            exited, self.exited_workers = self.exited_workers, []
            for task in tasks:
                if task["kind"] == "preview" and task["status"] != TaskState.COMPLETED:
                    self._discard_snapshot(read_json(self.task_dir(task) / "request.json", {}))
                try:
                    self._advance_training_preview(task)
                except Exception as exc:
                    interlude, self.training_preview = self.training_preview, None
                    if interlude and interlude.task_id is None:
                        self._discard_snapshot(interlude.preview)
                    # The task itself ended as recorded; only the automatic continuation failed.
                    reason = t("tasks.preview_transition_failed", reason=error_message(exc))
                    self._amend(task, {"message": reason, "preview_error": reason})
        for worker in exited:
            worker.finish()
        for task in tasks:
            try:
                for listener in list(self.finish_listeners):
                    listener(task)
            finally:
                with self.lock:
                    if self.continuing is task:
                        self.continuing = None
            with self.lock:
                self._continue_chain(task)

    def _continue_chain(self, task: dict) -> None:
        """A task may carry the one that follows it (installing an add-on before the work that
        needs it). It starts only when this one completed."""
        if task["status"] != TaskState.COMPLETED or self.held or self.closing:
            return
        follow = (read_json(self.task_dir(task) / "request.json", {}) or {}).get("then")
        if not follow:
            return
        if not self.owns(follow["kind"]):
            if self.hand_on is not None:
                self.hand_on(task, follow)
        elif not self.busy:
            self._start(follow)

    @staticmethod
    def _discard_snapshot(payload) -> None:
        """Remove the adapter pinned for a sample that will not be produced."""
        snapshot, project = payload.get("checkpoint_snapshot"), payload.get("project")
        if snapshot and project:
            with contextlib.suppress(OSError, ValueError):
                discard_preview_snapshot(Path(project), Path(snapshot))

    def _advance_training_preview(self, task: dict) -> None:
        interlude = self.training_preview
        if interlude is None:
            return
        if interlude.phase == TrainingPreviewPhase.PAUSING:
            if task["id"] != interlude.training_task_id:
                return
            result = task.get("result", {})
            checkpoint = result.get("checkpoint")
            if (
                task["status"] not in {TaskState.STOPPED, TaskState.COMPLETED}
                or not checkpoint
                or not complete_checkpoint(
                    Path(interlude.training["project"]) / checkpoint, require_trainer=True
                )
            ):
                self.training_preview = None
                self._discard_snapshot(interlude.preview)
                if task["status"] in {TaskState.STOPPED, TaskState.COMPLETED}:
                    self._amend(
                        task,
                        {"status": TaskState.FAILED, "message": t("tasks.preview_pause_failed")},
                        "error",
                    )
                return
            interlude.resume = task["status"] == TaskState.STOPPED
            interlude.phase = TrainingPreviewPhase.GENERATING
            preview = self._start(interlude.preview)
            interlude.task_id = preview["id"]
        elif task["id"] == interlude.task_id:
            if interlude.phase == TrainingPreviewPhase.GENERATING and interlude.resume:
                interlude.phase = TrainingPreviewPhase.RESUMING
                resumed = self._start(interlude.training)
                interlude.task_id = resumed["id"]
                if task["status"] != TaskState.COMPLETED:
                    resumed["preview_error"] = task["message"]
                    self._changed(resumed)
            else:
                self.training_preview = None
                self._changed(task)

    # Figures for the pages

    def eta_seconds(self, task) -> float | None:
        """Seconds left, from the recent step rate of a running task; None until it is known."""
        queue = self.samples.get(task["id"])
        total = task.get("total") or 0
        if task["status"] != TaskState.RUNNING or not queue or len(queue) < 3 or not total:
            return None
        (first_time, first_step), (last_time, last_step) = queue[0], queue[-1]
        if last_step <= first_step or last_time <= first_time:
            return None
        return max(0.0, (total - last_step) * (last_time - first_time) / (last_step - first_step))

    def rate(self, task, window=15.0) -> float | None:
        """Steps per second over the last seconds of a running task (MB/s for downloads),
        or None until two samples are known."""
        queue = self.samples.get(task["id"])
        if not queue or task["status"] != TaskState.RUNNING:
            return None
        last_time, last_step = queue[-1]
        recent = [(when, step) for when, step in queue if last_time - when <= window]
        first_time, first_step = recent[0]
        if last_time - first_time < 1.0 or last_step <= first_step:
            return None
        return (last_step - first_step) / (last_time - first_time)

    def loss_points(self, task) -> list[tuple[int, float]]:
        """(step, loss) pairs from a task's event log, read incrementally and cached."""
        with self.lock:
            state = self.series.setdefault(task["id"], {"offset": 0, "points": []})
            path = self.task_dir(task) / "events.jsonl"
            if path.exists():
                with path.open("rb") as stream:
                    stream.seek(state["offset"])
                    while line := stream.readline():
                        if not line.endswith(b"\n"):
                            break
                        state["offset"] = stream.tell()
                        try:
                            event = json.loads(line)
                        except ValueError:
                            continue
                        if event.get("type") == "progress" and "loss" in event:
                            state["points"].append((event["step"], event["loss"]))
            return state["points"]

    def run_tasks(self, run_root) -> list[dict]:
        return [
            task
            for task in self.tasks
            if task["kind"] == "train" and task.get("run") == str(run_root)
        ]

    def run_series(self, run_root) -> list[tuple[int, float]]:
        """Losses of every task that trained this run (a resumed run has several), by step."""
        merged = {}
        for task in reversed(self.run_tasks(run_root)):
            merged.update(self.loss_points(task))
        return sorted(merged.items())

    def run_elapsed(self, run_root) -> float:
        """Seconds spent training this run, summed over its tasks."""
        total = 0.0
        for task in self.run_tasks(run_root):
            if not task.get("created"):
                continue
            start = datetime.fromisoformat(task["created"])
            if task.get("ended"):
                end = datetime.fromisoformat(task["ended"])
            elif task["status"] in ACTIVE:
                end = datetime.now(UTC)
            else:
                continue
            total += max(0.0, (end - start).total_seconds())
        return total

    # Stopping

    def _cancel_interlude(self) -> None:
        interlude, self.training_preview = self.training_preview, None
        if interlude and interlude.task_id is None:
            # Still pausing: the sample task does not exist yet to clean up after itself.
            self._discard_snapshot(interlude.preview)

    def stop(self) -> None:
        """Ask the running task to stop at its next safe point (training saves first)."""
        with self.lock:
            if self.training_preview and self.current and self.current["kind"] == "train":
                self.current["preview_pause"] = True
            self._cancel_interlude()
            self._request_stop()

    def _request_stop(self) -> None:
        if self.pending:
            # GPU handoff may still be waiting for the previous process to exit.
            # Cancelling here must remove the launch, not just stop its future worker.
            self.pending = None
            self.handoff = None
            self.current["preview_pause"] = True
            self._finish(TaskState.STOPPED, t("tasks.stopped"))
            return
        if self.continuing:
            self._drop_next()
            return
        if self.busy:
            (self.task_dir() / "stop").touch()
            self.current.update(
                status=TaskState.STOP_REQUESTED,
                message=t("tasks.waiting_for_a_safe_compute_boundary"),
            )
            self._write(self.current)
            self._event(
                self.current,
                "stopping",
                status=self.current["status"],
                message=self.current["message"],
            )
            self._changed(self.current)

    def force_stop(self) -> None:
        """End the compute process now; unsaved work is lost."""
        with self.lock:
            self._cancel_interlude()
            if self.continuing:
                self._drop_next()
            if self.pending:
                self.pending = None
                self.handoff = None
                self._finish(TaskState.INTERRUPTED, t("tasks.stopped"))
            if self.process:
                self.process.kill()
            elif self.current:
                owned = self._owned_process(self.current)
                if owned:
                    kill_children(owned.pid)
                    owned.terminate()

    def release(self, done: Callable[[bool], None]) -> None:
        """Ask an idle compute process to exit, which lets go of the files it holds open;
        done(released) says how it went."""
        with self.lock:
            if self.busy:
                done(False)
            elif not self.process:
                done(True)
            else:
                self.releasing.append(done)
                if len(self.releasing) > 1:
                    return
                # A task started while it exits waits for it (pending) instead of writing to it.
                self.resident = False
                self.release_deadline = time.monotonic() + RELEASE_TIMEOUT
                self.process.write(b'{"command":"shutdown"}\n')
                self.process.close_input()

    async def released(self) -> bool:
        """`release`, awaited."""
        loop = asyncio.get_running_loop()
        future = loop.create_future()

        def done(value):
            loop.call_soon_threadsafe(lambda: future.done() or future.set_result(value))

        await asyncio.to_thread(self.release, done)
        return await future

    @contextlib.asynccontextmanager
    async def exclusive(self):
        """Hold the manager for file work that needs the compute process gone: refused
        (TasksHeld) while a task runs, and no task starts until it is left. The resident
        worker is asked to exit; the value is whether it did."""

        def hold():
            with self.lock:
                if self.held or self.closing or self.busy:
                    raise TasksHeld(self.current if self.busy else None)
                self.held = True

        def unhold():
            with self.lock:
                self.held = False

        await asyncio.to_thread(hold)
        try:
            yield await self.released()
        finally:
            await asyncio.to_thread(unhold)

    def _release_timed_out(self) -> None:
        """An idle compute process that did not exit when asked is ended; its exit then
        releases whoever waits, a task to start or the closing backend."""
        self.release_deadline = None
        if self.process:
            self.process.kill()
        else:
            self._released(False)

    def _released(self, released: bool) -> None:
        self.release_deadline = None
        waiting, self.releasing = self.releasing, []
        for done in waiting:
            done(released)

    # Running

    async def run(self) -> None:
        """Poll until cancelled."""
        while True:
            try:
                await asyncio.to_thread(self.tick)
            except Exception:
                # A failed pass (a file another program holds, say) is tried again.
                import traceback

                traceback.print_exc()
            await asyncio.sleep(POLL_INTERVAL)

    def start_polling(self) -> None:
        if self._runner is None:
            self._runner = asyncio.get_running_loop().create_task(self.run())

    async def close(self, *, kill: bool = False) -> None:
        """Stop polling. A resident worker is asked to exit (and ended when it does not);
        a training run is left running for the next backend to adopt, unless `kill`."""
        runner, self._runner = self._runner, None
        if runner is not None:
            runner.cancel()
            with contextlib.suppress(asyncio.CancelledError):
                await runner
        process = await asyncio.to_thread(self._close, kill)
        if process is None:
            return
        deadline = time.monotonic() + RELEASE_TIMEOUT
        while process.poll() is None and time.monotonic() < deadline:
            await asyncio.sleep(0.05)
        if process.poll() is None:
            await asyncio.to_thread(process.kill)
            await asyncio.to_thread(process.popen.wait, 5)
        await asyncio.to_thread(process.finish)

    def _close(self, kill: bool) -> Worker | None:
        """Forbid launches, wait for a pass still in flight, then ask the worker to go. The
        worker to wait for is returned."""
        with self.lock:
            self.closing = True
        # A pass that started before the flag may still launch; it is let finish first.
        with self.pass_lock:
            pass
        with self.lock:
            exited, self.exited_workers = self.exited_workers, []
            process = self.process
            if process is None:
                pass
            elif kill:
                process.kill()
            elif self.resident and not self.busy:
                process.write(b'{"command":"shutdown"}\n')
                process.close_input()
            elif self.resident:
                process.kill()
            else:
                # Its output goes to its log file, not to this process.
                process = None
        # Joining an output reader takes a moment; the lock is not held for it.
        for worker in exited:
            worker.finish()
        return process
