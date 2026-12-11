"""What every route shares: the data folder, the task manager and the event hub."""

from __future__ import annotations

import contextlib
import threading
import time
import traceback
from pathlib import Path

from irodori_tts.desktop import base_models, messages, model_files, pytorch_layer
from irodori_tts.desktop.exports import device_report
from irodori_tts.desktop.messages import BusinessError, english, t
from irodori_tts.desktop.paths import REPO
from irodori_tts.desktop.recovery import recover_records
from irodori_tts.desktop.storage import AppStore, project_lock, read_json
from irodori_tts.desktop.training import create_run, delete_run
from irodori_tts.desktop.voices import model_sample_finished, training_preview_payload
from irodori_tts.desktop.voices import voice_entries as list_voices

from .events import EventHub
from .tasks import WORKER_MODULE, TaskManager, TasksHeld, TaskState

# How long a run created after preprocessing waits for a project another request holds.
PROJECT_LOCK_WAIT = 10.0


class ServerState:
    def __init__(self, data_root: Path, *, repo: Path = REPO, worker_module: str = WORKER_MODULE):
        self.store = AppStore(Path(data_root))
        if self.store.settings.get("language") in messages.LANGUAGES:
            messages.set_language(self.store.settings["language"])
        self.repo = repo
        # No worker runs yet: a compute environment unpacked while the old one was held
        # goes in place now.
        if (layer := pytorch_layer.layer_root()) is not None:
            pytorch_layer.apply_pending(layer)
        self.hub = EventHub()
        self.tasks = TaskManager(self.store, repo, worker_module=worker_module)
        self.tasks.event_listeners.append(self.hub.task_event)
        self.tasks.finish_listeners.append(self.task_finished)
        self.device: dict | None = None
        self.device_lock = threading.Lock()
        # The external API's own server, while the settings switch it on.
        self.external = None
        self.external_problem = None
        recover_records(self.store, busy_project=self.busy_project())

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

    def voice_entries(self) -> dict:
        return list_voices(self.store, self.bases())

    def voice(self, voice_id: str | None) -> dict | None:
        if voice_id is None:
            return None
        voices = self.voice_entries()
        if voice_id not in voices:
            from .errors import ApiError

            raise ApiError(404, t("api.unknown_voice", voice=str(voice_id)))
        return voices[voice_id]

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

    def busy_project(self) -> str | None:
        current = self.tasks.current
        return current.get("project") if current and self.tasks.busy else None

    def require_idle(self) -> None:
        if self.tasks.busy:
            from .errors import ApiError

            current = self.tasks.current
            raise ApiError(409, t("api.busy"), task_id=current["id"] if current else None)

    def start(self, payload: dict) -> dict:
        """Start a task; refused while another runs."""
        with self.tasks.lock:
            self.require_idle()
            return self.tasks.start(payload)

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
                busy_project=self.busy_project(),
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
        """Preprocessing that was started by "start training" has finished: start the run.
        When it cannot start, the preprocessing task gets an `error` event that says why."""
        request = read_json(self.tasks.task_dir(task) / "request.json", {}) or {}
        then = request.get("train")
        if not then or task["status"] != TaskState.COMPLETED:
            return
        root = Path(task["project"])
        run = None
        try:
            if self.tasks.busy:
                raise TasksHeld(self.tasks.current)
            base = self.training_base(then.get("base"))
            run = self._create_run_when_unlocked(root, then, base)
            # Another task may have started while the run was being created.
            self.tasks.start_idle({"kind": "train", "project": str(root), "run": str(run)})
        except (BusinessError, TasksHeld, OSError, ValueError) as exc:
            if run is not None:
                self._discard_untrained_run(root, run)
            reason = getattr(exc, "message", None) or str(exc)
            if isinstance(exc, TasksHeld):
                reason = t("api.busy")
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
