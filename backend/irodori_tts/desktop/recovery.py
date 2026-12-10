"""Settle what an ended worker left behind in the projects it worked on."""

from __future__ import annotations

from pathlib import Path

from irodori_tts.desktop.messages import t

from .materials import remember_peaks, settle_transcribing
from .storage import (
    AppStore,
    load_project,
    project_lock,
    reconcile_sources,
    save_project,
    write_json,
)
from .training import latest_checkpoint


def recover_records(store: AppStore, *, busy_project: str | None = None, only: Path | None = None):
    """Every project at startup, then the one whose task just ended (it checks each recording,
    too much for all of them each time). The project a running task works on is left alone."""

    def busy(root):
        return busy_project is not None and Path(busy_project).resolve() == root

    for root, _project in store.projects():
        if busy(root) or (only and root != only):
            continue
        try:
            # A project another job holds (an import in progress) is checked next time.
            with project_lock(root):
                project = load_project(root)
                # Recordings a transcription listed and never finished leave with their audio.
                if settle_transcribing(root, project):
                    save_project(root, project)
                    remember_peaks(root, project)
                reconcile_sources(root, project)
                init = project.get("initialization")
                if init and init["status"] == "running":
                    init.update(
                        status="interrupted",
                        error=t("app.previous_initialization_was_interrupted_initialize_again"),
                    )
                    save_project(root, project)
        except (OSError, ValueError):
            continue
    for root, _project, run_root, run in store.runs(only):
        if run["status"] in {"preparing", "running"} and not busy(root):
            checkpoint, step = latest_checkpoint(run_root)
            run.update(
                status="completed"
                if step >= run["config"]["train"]["max_steps"]
                else "interrupted",
                step=step,
            )
            if checkpoint:
                run.update(checkpoint=checkpoint.relative_to(root).as_posix(), registered=True)
            write_json(run_root / "run.json", run)
