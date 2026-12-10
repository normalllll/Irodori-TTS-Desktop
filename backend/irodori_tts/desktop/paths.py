"""Where the application's code and data live."""

from __future__ import annotations

from pathlib import Path

# The backend folder: the working directory of the server and of every worker.
REPO = Path(__file__).resolve().parents[2]
LAUNCHER = "Irodori-TTS-Desktop.exe"


def package_root() -> Path | None:
    """The package folder when the app runs from a built package: its launcher sits next to
    the backend folder. None for a source checkout."""
    root = REPO.parent
    return root if (root / LAUNCHER).is_file() else None


def default_data_root() -> Path:
    """Data lives next to the software, where users find it: beside the launcher in a package
    (not inside the backend folder, which an update replaces), else in the checkout."""
    return (package_root() or REPO) / "data"
