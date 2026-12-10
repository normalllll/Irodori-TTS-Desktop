"""A stand-in for the compute worker: the same command line and file channel, no models.

`python -m tests.fake_worker <task_dir> [--serve]` reads `request.json` and plays its `fake`
section: `events` ([type, fields] pairs emitted in order), `wait_stop` (wait for the stop
file, then emit `stopped_events`), `child` (start a child process that runs until killed),
`exit_code` (exit without a final event), `hang` (never exit on its own)."""

from __future__ import annotations

import argparse
import json
import os
import subprocess
import sys
import time
from pathlib import Path

from irodori_tts.desktop.storage import read_json
from irodori_tts.task_control import TaskChannel


def play(task: Path, channel: TaskChannel) -> None:
    payload = read_json(task / "request.json") or {}
    fake = payload.get("fake") or {}
    channel.emit("running", process_id=os.getpid())
    print(f"fake worker {os.getpid()} runs {task.name}", flush=True)
    if fake.get("child"):
        child = subprocess.Popen(
            [sys.executable, "-c", "import time\nwhile True: time.sleep(0.1)"],
            creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
        )
        (task / "child.pid").write_text(str(child.pid), encoding="utf-8")
    for kind, fields in fake.get("events", []):
        channel.emit(kind, **fields)
        time.sleep(fake.get("pause", 0))
    if fake.get("wait_stop"):
        deadline = time.monotonic() + 60
        while not channel.stopped() and time.monotonic() < deadline:
            time.sleep(0.02)
        for kind, fields in fake.get("stopped_events", [["cancelled", {"message": "stopped"}]]):
            channel.emit(kind, **fields)
    if fake.get("hang"):
        while True:
            time.sleep(0.1)
    if "exit_code" in fake:
        sys.stdout.flush()
        os._exit(fake["exit_code"])


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("task", type=Path)
    parser.add_argument("--serve", action="store_true")
    args = parser.parse_args()
    play(args.task, TaskChannel())
    if args.serve:
        for line in sys.stdin:
            message = json.loads(line)
            if message.get("command") == "shutdown":
                print("fake worker shuts down", flush=True)
                return
            task = Path(message["task"])
            os.environ.update(
                IRODORI_TASK_ID=task.name,
                IRODORI_TASK_EVENTS=str(task / "events.jsonl"),
                IRODORI_TASK_STOP=str(task / "stop"),
            )
            play(task, TaskChannel())


if __name__ == "__main__":
    main()
