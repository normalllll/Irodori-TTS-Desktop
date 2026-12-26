"""What every route shares: the data folder, the task lanes and the event hub."""

from __future__ import annotations

import asyncio
import contextlib
import threading
import time
import traceback
from pathlib import Path

from irodori_tts.desktop import base_models, messages, model_files, pytorch_layer
from irodori_tts.desktop.data_upgrade import upgrade_data
from irodori_tts.desktop.exports import device_report
from irodori_tts.desktop.lora_models import lora_model_entries as list_lora_models
from irodori_tts.desktop.lora_models import model_sample_finished, training_preview_payload
from irodori_tts.desktop.messages import BusinessError, english, t
from irodori_tts.desktop.paths import REPO
from irodori_tts.desktop.recovery import recover_records
from irodori_tts.desktop.storage import AppStore, project_lock, read_json
from irodori_tts.desktop.training import create_run, delete_run

from .errors import ApiError, busy_key
from .events import EventHub
from .tasks import (
    DOWNLOAD_KINDS,
    WORKER_MODULE,
    TaskManager,
    TasksHeld,
    TaskState,
    resource_action,
)

# How long a run created after preprocessing waits for a project another request holds.
PROJECT_LOCK_WAIT = 10.0


class ServerState:
    def __init__(self, data_root: Path, *, repo: Path = REPO, worker_module: str = WORKER_MODULE):
        # First: everything below reads the current names only.
        failed = upgrade_data(Path(data_root))
        self.store = AppStore(Path(data_root))
        self.data_notice = t("storage.data_upgrade_incomplete", count=failed) if failed else None
        if self.store.settings.get("language") in messages.LANGUAGES:
            messages.set_language(self.store.settings["language"])
        self.repo = repo
        # No worker runs yet: a compute environment unpacked while the old one was held
        # goes in place now.
        if (layer := pytorch_layer.layer_root()) is not None:
            pytorch_layer.apply_pending(layer)
        self.hub = EventHub()
        # Two lanes decided under one lock: compute work (the GPU), and model downloads.
        lock = threading.RLock()
        self.tasks = TaskManager(
            self.store,
            repo,
            worker_module=worker_module,
            owns=lambda kind: kind not in DOWNLOAD_KINDS,
            lock=lock,
        )
        self.downloads = TaskManager(
            self.store,
            repo,
            worker_module=worker_module,
            owns=lambda kind: kind in DOWNLOAD_KINDS,
            lock=lock,
        )
        for lane in self.lanes:
            lane.event_listeners.append(self.hub.task_event)
            lane.finish_listeners.append(self.task_finished)
            lane.hand_on = self.hand_on
        self.tasks.model_listeners.append(self.model_changed)
        self.store.busy_projects = self.busy_projects
        self.device: dict | None = None
        self.device_lock = threading.Lock()
        # The external API's own server, while the settings switch it on.
        self.external = None
        self.external_problem = None
        recover_records(self.store, busy_projects=self.busy_projects())

    def model_changed(self, loaded: bool) -> None:
        """Tell the clients that the speech model was loaded or is gone; no task's event."""
        self.hub.publish(
            {"task_id": "", "kind": "compute", "event": "model_state", "loaded": loaded}
        )

    # Shared lookups

    @property
    def root(self) -> Path:
        return self.store.root

    @property
    def resource_root(self) -> Path:
        """The data folder's resources: the manifest and the base model registry."""
        return self.store.root / "resources"

    def bases(self) -> list:
        """The installed base models, catalog ones first."""
        return base_models.load_registry(self.resource_root)

    def lora_model_entries(self) -> dict:
        return list_lora_models(self.store, self.bases())

    def lora_model(self, lora_model_id: str | None) -> dict | None:
        if lora_model_id is None:
            return None
        lora_models = self.lora_model_entries()
        if lora_model_id not in lora_models:
            raise ApiError(404, t("api.unknown_lora_model", id=str(lora_model_id)))
        return lora_models[lora_model_id]

    def device_info(self, *, refresh=False) -> dict:
        """The GPU and system, looked at once (nvidia-smi takes a moment) and kept."""
        with self.device_lock:
            if self.device is None or refresh:
                self.device = device_report()
            return self.device

    def card_memory(self) -> int | None:
        """The graphics card's nominal GB, None until it is known or without a card."""
        gpu = (self.device or {}).get("gpu")
        return model_files.card_memory_gb(gpu["total_mib"]) if gpu else None

    # Lanes

    @property
    def lanes(self) -> tuple[TaskManager, TaskManager]:
        return (self.tasks, self.downloads)

    def lane_for(self, kind: str) -> TaskManager:
        return self.downloads if kind in DOWNLOAD_KINDS else self.tasks

    def find_task(self, task_id: str) -> tuple[TaskManager, dict] | tuple[None, None]:
        """The task with this id and the lane it belongs to."""
        for lane in self.lanes:
            if (task := lane.find(task_id)) is not None:
                return lane, task
        return None, None

    def all_tasks(self) -> list[dict]:
        """Every lane's tasks, newest first."""
        with self.tasks.lock:
            tasks = [task for lane in self.lanes for task in lane.tasks]
        return sorted(tasks, key=lambda task: task.get("created") or "", reverse=True)

    def running(self) -> list[tuple[TaskManager, dict]]:
        """The task each busy lane runs, compute first."""
        with self.tasks.lock:
            return [(lane, lane.current) for lane in self.lanes if lane.busy and lane.current]

    def busy_projects(self) -> set[str]:
        return {task["project"] for _lane, task in self.running() if task.get("project")}

    def project_busy(self, root: Path) -> bool:
        root = root.resolve()
        return any(Path(project).resolve() == root for project in self.busy_projects())

    @staticmethod
    def _refusal(task: dict | None) -> ApiError:
        return ApiError(409, t(busy_key(task)), task_id=task["id"] if task else None)

    @staticmethod
    def _conflict(step: dict, running: dict) -> bool:
        """Whether a task of one lane must wait for what the other lane runs: installing the
        compute environment or an add-on replaces code a compute task loads, and a repair or
        update rewrites model files a compute task reads."""
        kinds = {step["kind"], running["kind"]}
        if "pytorch" in kinds or kinds == {"addon", "transcribe"}:
            return True
        actions = {resource_action(step) if step["kind"] == "resources" else None}
        actions.add(running.get("action"))
        return "resources" in kinds and bool(actions & {"repair", "update"})

    def check_start(self, payload: dict) -> None:
        """Refuse a task, with what holds it up, when a lane any step of its chain runs in is
        busy or the other lane runs work it conflicts with."""
        with self.tasks.lock:
            step = payload
            while step:
                lane = self.lane_for(step["kind"])
                if lane.busy:
                    raise self._refusal(lane.current)
                self.check_conflicts(step)
                step = step.get("then")

    def check_conflicts(self, step: dict) -> None:
        """Refuse a task the other lane's running work conflicts with; its own lane decides
        the rest (a sample made while its run trains)."""
        lane = self.lane_for(step["kind"])
        with self.tasks.lock:
            for other in self.lanes:
                if other is not lane and other.busy and other.current:
                    if self._conflict(step, other.current):
                        raise self._refusal(other.current)

    def require_idle(self) -> None:
        """Before compute work: the compute lane is free and no download conflicts with it."""
        self.check_start({"kind": "generate"})

    def require_all_idle(self) -> None:
        """Before work on the model files themselves: neither lane runs anything."""
        with self.tasks.lock:
            for _lane, task in self.running():
                raise self._refusal(task)

    def start(self, payload: dict) -> dict:
        """Start a task in its lane; refused while that lane is busy or the work conflicts."""
        with self.tasks.lock:
            self.check_start(payload)
            return self.lane_for(payload["kind"]).start(payload)

    def hand_on(self, task: dict, follow: dict) -> None:
        """A finished download's chained task belongs to the other lane (a transcription that
        waited for its models): start it there, or tell why it did not start."""
        try:
            self.start(follow)
        except Exception as exc:
            reason = getattr(exc, "message", None) or str(exc)
            self.lane_for(task["kind"]).announce(
                task,
                "error",
                message=t("tasks.follow_up_did_not_start", reason=reason),
                status=task["status"],
            )

    @contextlib.asynccontextmanager
    async def exclusive_files(self):
        """Hold both lanes for work on model files: no download may write them meanwhile and
        the compute process lets go of them. The value is whether it did."""

        def hold():
            with self.tasks.lock:
                lane = self.downloads
                if lane.held or lane.closing or lane.busy:
                    raise TasksHeld(lane.current if lane.busy else None)
                lane.held = True

        def unhold():
            with self.tasks.lock:
                self.downloads.held = False

        await asyncio.to_thread(hold)
        try:
            async with self.tasks.exclusive() as released:
                yield released
        finally:
            await asyncio.to_thread(unhold)

    # What follows a finished task

    def task_finished(self, task: dict) -> None:
        try:
            self._task_finished(task)
        except Exception:
            # The next task must still be able to start.
            traceback.print_exc()

    def _task_finished(self, task: dict) -> None:
        if task.get("project"):
            recover_records(
                self.store,
                busy_projects={
                    other["project"]
                    for _lane, other in self.running()
                    if other is not task and other.get("project")
                },
                only=Path(task["project"]).resolve(),
            )
        if task["kind"] == "generate" and task["status"] == TaskState.COMPLETED:
            model_sample_finished(self.store, task)
        if task["kind"] == "initialize":
            self.continue_training(task)
        if (
            task["kind"] == "train"
            and task["status"] in {TaskState.COMPLETED, TaskState.STOPPED}
            and not task.get("preview_pause")
            and not self.tasks.busy
            and (read_json(Path(task["run"]) / "run.json", {}) or {}).get("checkpoint")
        ):
            # A run that ended gets a sample of its last checkpoint.
            with contextlib.suppress(BusinessError, TasksHeld, OSError, ValueError):
                self.tasks.preview(
                    training_preview_payload(Path(task["project"]), Path(task["run"]), self.bases())
                )

    def continue_training(self, task: dict) -> None:
        """Preprocessing that was started by "start training" has finished: start the run in the
        lane it kept. When it cannot start, the preprocessing task gets an `error` event that
        says why."""
        request = read_json(self.tasks.task_dir(task) / "request.json", {}) or {}
        then = request.get("train")
        if not then or task["status"] != TaskState.COMPLETED:
            return
        root = Path(task["project"])
        run = None
        try:
            self.check_conflicts({"kind": "train"})
            base = self.training_base(then.get("base"))
            run = self._create_run_when_unlocked(root, then, base)
            payload = {"kind": "train", "project": str(root), "run": str(run)}
            if self.tasks.start_next(task, payload) is None:
                self._discard_untrained_run(root, run)
        except (ApiError, BusinessError, TasksHeld, OSError, ValueError) as exc:
            if run is not None:
                self._discard_untrained_run(root, run)
            reason = getattr(exc, "message", None) or str(exc)
            if isinstance(exc, TasksHeld):
                reason = t("api.busy")
            # Whoever hears of the failure finds the lane free.
            self.tasks.continuing = None
            self.tasks.announce(
                task,
                "error",
                message=t("tasks.training_did_not_start", reason=reason),
                status=task["status"],
            )

    def _discard_untrained_run(self, root: Path, run: Path) -> None:
        """Delete a run created for training that did not start, unless it holds a checkpoint."""
        if (read_json(run / "run.json", {}) or {}).get("checkpoint"):
            return
        try:
            self._when_unlocked(lambda: delete_run(root, run))
        except (BusinessError, OSError, ValueError):
            traceback.print_exc()

    def _create_run_when_unlocked(self, root: Path, then: dict, base) -> Path:
        """Create the run, waiting a while for a project another request holds."""

        def create():
            with project_lock(root):
                return create_run(root, then["name"], then["values"], base, self.resource_root)

        return self._when_unlocked(create)

    @staticmethod
    def _when_unlocked(action):
        """Run a project action, trying again for a while when another request holds it."""
        deadline = time.monotonic() + PROJECT_LOCK_WAIT
        while True:
            try:
                return action()
            except BusinessError as exc:
                held = (
                    getattr(exc.message, "key", None)
                    == "storage.a_project_task_is_running_wait_for"
                )
                if not held or time.monotonic() >= deadline:
                    raise
                time.sleep(0.2)

    def training_base(self, base_id: str | None):
        """The installed base a new run trains on: base_id, else the generation base, else the
        first one with its standard checkpoint."""
        bases = [base for base in self.bases() if base.has_standard]
        wanted = base_id or self.store.settings.get("generation_base")
        base = next((b for b in bases if b.id == wanted), None) or (bases[0] if bases else None)
        if base is None:
            generation_only = self.bases()
            if generation_only:
                raise BusinessError(t("training.base_needs_standard", name=generation_only[0].name))
            raise BusinessError(t("resources.resources_are_not_ready_choose_prepare_resources"))
        return base

    def log(self, message) -> None:
        print(english(message), flush=True)
