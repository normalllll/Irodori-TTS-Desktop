"""Crash evidence for the backend and its workers, without any user interface.

`install` points `faulthandler` (native crashes, deadlocks dumped on demand) and the uncaught
exception hooks of the process and its threads at one file under the data folder's logs:
`<data>/logs/crash-<name>-<timestamp>-<pid>.log`. A process that exits leaves an empty file,
which it removes; one that was killed cannot, so the next process to install removes the empty
files of processes that are gone. Anything written there is the evidence of a crash.
"""

from __future__ import annotations

import atexit
import contextlib
import faulthandler
import os
import sys
import threading
import traceback
from datetime import datetime
from pathlib import Path

_stream = None


def crash_log_path(log_dir: Path, name: str) -> Path:
    stamp = datetime.now().strftime("%Y%m%d-%H%M%S")
    return Path(log_dir) / f"crash-{name}-{stamp}-{os.getpid()}.log"


def install(log_dir: Path, name: str) -> Path | None:
    """Record crashes of this process in a file under log_dir. Returns that file, or None when
    the folder cannot be written (diagnostics never stop the process from running)."""
    global _stream
    if _stream is not None:
        return Path(_stream.name)
    try:
        log_dir = Path(log_dir)
        log_dir.mkdir(parents=True, exist_ok=True)
        sweep(log_dir)
        path = crash_log_path(log_dir, name)
        # faulthandler writes to the file descriptor itself; the hooks flush each traceback.
        stream = path.open("a", encoding="utf-8", buffering=1)
    except OSError:
        return None
    _stream = stream
    faulthandler.enable(stream, all_threads=True)

    previous_hook = sys.excepthook

    def excepthook(kind, value, trace):
        write_exception(f"Uncaught exception in {name}", kind, value, trace)
        previous_hook(kind, value, trace)

    def thread_hook(arguments):
        if arguments.exc_type is SystemExit:
            return
        thread = arguments.thread.name if arguments.thread else "?"
        write_exception(
            f"Uncaught exception in {name}, thread {thread}",
            arguments.exc_type,
            arguments.exc_value,
            arguments.exc_traceback,
        )
        threading.__excepthook__(arguments)

    sys.excepthook = excepthook
    threading.excepthook = thread_hook
    atexit.register(_close)
    return path


def sweep(log_dir: Path) -> None:
    """Remove the empty crash logs of processes that no longer run."""
    import psutil

    for path in Path(log_dir).glob("crash-*.log"):
        try:
            pid = int(path.stem.rsplit("-", 1)[1])
            if path.stat().st_size == 0 and not psutil.pid_exists(pid):
                path.unlink()
        except (ValueError, IndexError, OSError):
            continue


def write_exception(title, kind, value, trace) -> None:
    """Append one traceback to the crash log, when one is open."""
    if _stream is None:
        return
    with contextlib.suppress(OSError, ValueError):
        _stream.write(f"[{datetime.now().isoformat(timespec='seconds')}] {title}\n")
        _stream.write("".join(traceback.format_exception(kind, value, trace)))
        _stream.write("\n")
        _stream.flush()


def _close() -> None:
    """A run without a crash leaves no file behind."""
    global _stream
    stream, _stream = _stream, None
    if stream is None:
        return
    with contextlib.suppress(Exception):
        faulthandler.disable()
    path = Path(stream.name)
    with contextlib.suppress(OSError, ValueError):
        stream.close()
    with contextlib.suppress(OSError):
        if path.stat().st_size == 0:
            path.unlink()
