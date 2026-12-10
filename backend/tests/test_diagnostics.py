"""Crash logs of the backend and its workers."""

from __future__ import annotations

import sys
import tempfile
import unittest
from pathlib import Path

from irodori_tts import diagnostics
from tests.processes import run_process

REPO = Path(__file__).resolve().parents[1]


def run(code: str, logs: Path):
    script = f"from irodori_tts import diagnostics; diagnostics.install({str(logs)!r}, 'probe')\n"
    return run_process(
        [sys.executable, "-c", script + code], timeout=60, capture_output=True, cwd=REPO
    )


class CrashLogTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.logs = Path(self.temp.name) / "logs"

    def test_a_clean_exit_leaves_no_crash_log(self):
        result = run("print('fine')", self.logs)
        self.assertEqual(result.returncode, 0, result.stderr)
        self.assertEqual(list(self.logs.glob("crash-*.log")), [])

    def test_uncaught_exceptions_of_the_process_and_its_threads_are_written_down(self):
        code = (
            "import threading\n"
            "thread = threading.Thread(target=lambda: 1 / 0, name='helper')\n"
            "thread.start(); thread.join()\n"
            "raise RuntimeError('deliberate failure')\n"
        )
        result = run(code, self.logs)
        self.assertNotEqual(result.returncode, 0)
        [log] = self.logs.glob("crash-probe-*.log")
        text = log.read_text(encoding="utf-8")
        self.assertIn("thread helper", text)
        self.assertIn("ZeroDivisionError", text)
        self.assertIn("RuntimeError: deliberate failure", text)

    def test_a_native_crash_leaves_the_fatal_error_trace(self):
        result = run("import faulthandler; faulthandler._sigsegv()", self.logs)
        self.assertNotEqual(result.returncode, 0)
        [log] = self.logs.glob("crash-probe-*.log")
        self.assertIn("Fatal Python error", log.read_text(encoding="utf-8"))

    def test_empty_logs_of_killed_processes_are_swept(self):
        self.logs.mkdir()
        gone = self.logs / "crash-worker-20260101-000000-999999999.log"
        gone.write_bytes(b"")
        kept = self.logs / "crash-worker-20260101-000000-999999998.log"
        kept.write_text("Fatal Python error", encoding="utf-8")
        diagnostics.sweep(self.logs)
        self.assertFalse(gone.exists())
        self.assertTrue(kept.exists())


if __name__ == "__main__":
    unittest.main()
