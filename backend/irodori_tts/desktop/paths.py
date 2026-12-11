"""Where the application's code and data live."""

from __future__ import annotations

from pathlib import Path

# The backend folder: the working directory of the server and of every worker.
REPO = Path(__file__).resolve().parents[2]
LAUNCHER = "Irodori-TTS-Desktop.exe"


def package_root() -> Path | None:
    """The installed folder when the backend runs from an installed copy: the app's program
    sits next to the backend folder. None for a source checkout."""
    root = REPO.parent
    return root if (root / LAUNCHER).is_file() else None


def default_data_root() -> Path:
    """Data lives next to the software, where users find it: beside the program in an
    installed copy (not inside the backend folder, which an update replaces), else in the
    checkout."""
    return (package_root() or REPO) / "data"
