"""Packages some recognizers need, installed on demand each into a folder of its own."""

from __future__ import annotations

import json
import os
import queue
import shutil
import subprocess
import sys
import threading
from collections.abc import Callable, Iterable, Mapping
from dataclasses import dataclass
from pathlib import Path
from typing import TYPE_CHECKING

from irodori_tts.desktop.messages import BusinessError, fmt, t
from irodori_tts.desktop.resources import cache_root
from irodori_tts.task_control import check_cancel

if TYPE_CHECKING:
    from .catalog import Backend

GB = 1000**3


@dataclass(frozen=True)
class Addon:
    """Packages installed on demand into their own directory, in front of the app's own.
    Nothing is installed over the application environment, and torch always comes from it."""

    key: str
    packages: tuple[str, ...]
    size: int  # installed size in bytes, shown before the user agrees
    # True when it replaces packages the app itself ships (a different transformers).
    replaces: bool


ADDONS = {
    # qwen-asr's model code needs transformers 4.57 (its decorators and configs predate 5.x),
    # which in turn needs huggingface_hub 0.x: the app ships transformers 5 and hub 1.x.
    # transformers 4.57 refuses tokenizers past 0.23.0 at import, and the app's transformers 5
    # may bring a newer one, so the add-on carries its own.
    "qwen3-asr": Addon(
        "qwen3-asr",
        (
            "transformers==4.57.6",
            "huggingface-hub==0.36.2",
            "tokenizers==0.22.2",
            "qwen-asr==0.0.6",
        ),
        61 * 1024**2,
        replaces=True,
    ),
    # funasr runs on the app's transformers 5; it only brings packages the app lacks.
    "funasr": Addon(
        "funasr",
        (
            "funasr==1.4.16",
            "hydra-core==1.3.8",
            "omegaconf==2.3.1",
            "antlr4-python3-runtime==4.9.3",
            "kaldiio==2.18.1",
            "jieba==0.42.1",
            "jaconv==0.5.0",
            "jamo==0.4.1",
            "torch-complex==0.4.4",
            "tiktoken==0.14.0",
            "rapidfuzz==3.14.5",
            "six==1.17.0",
        ),
        55 * 1024**2,
        replaces=False,
    ),
}


def addons_root() -> Path:
    return cache_root() / "addons"


_addon_sizes: dict[Path, tuple[int | None, int]] = {}


def python_tag() -> str:
    return f"{sys.version_info.major}.{sys.version_info.minor}"


def addon_state(key: str, root: Path | None = None) -> dict:
    """{'ready': bool, 'size': installed bytes or 0} read from the add-on's own record."""
    folder = (root or addons_root()) / key
    record = None
    try:
        record = json.loads((folder / "addon.json").read_text(encoding="utf-8"))
    except (OSError, ValueError):
        pass
    spec = ADDONS[key]
    ready = (
        isinstance(record, dict)
        and record.get("packages") == list(spec.packages)
        and record.get("python") == python_tag()
    )
    return {"ready": bool(ready), "size": addon_size(folder)}


def addon_size(folder: Path) -> int:
    """Installed bytes. Thousands of files are measured once per installation (the record is
    written last), since pages ask whenever they refresh."""
    if not folder.is_dir():
        return 0
    try:
        installed = (folder / "addon.json").stat().st_mtime_ns
    except OSError:
        installed = None
    known = _addon_sizes.get(folder)
    if installed is not None and known and known[0] == installed:
        return known[1]
    size = sum(path.stat().st_size for path in folder.rglob("*") if path.is_file())
    _addon_sizes[folder] = (installed, size)
    return size


def required_addons(backends: Iterable[Backend]) -> list[str]:
    keys = []
    for backend in backends:
        if backend.addon and backend.addon not in keys:
            keys.append(backend.addon)
    return keys


def missing_addons(backends: Iterable[Backend], root: Path | None = None) -> list[str]:
    return [key for key in required_addons(backends) if not addon_state(key, root)["ready"]]


def isolation_environment(
    keys: Iterable[str], base: Mapping[str, str], root: Path | None = None
) -> dict[str, str]:
    """Environment overrides that layer the add-ons over the application's packages.

    The worker is the application's own interpreter, so torch and everything else the add-on
    does not carry come from the application environment; PYTHONPATH puts the add-ons in
    front of it before anything is imported. User site-packages stay out of it."""
    folders = [str((root or addons_root()) / key) for key in keys]
    if not folders:
        return {}
    inherited = base.get("PYTHONPATH")
    return {
        "PYTHONPATH": os.pathsep.join(folders + ([inherited] if inherited else [])),
        "PYTHONNOUSERSITE": "1",
    }


def launch_environment(payload: Mapping, base: Mapping[str, str]) -> dict[str, str]:
    """What a task's worker needs on top of the inherited environment (usually nothing)."""
    return isolation_environment(payload.get("addons") or [], base)


def find_installer() -> list[str]:
    """The command that installs wheels into a directory: uv, else the interpreter's pip."""
    python = Path(sys.executable)
    names = ("uv.exe", "uv") if os.name == "nt" else ("uv",)
    candidates = [python.parent / name for name in names]
    # A checkout keeps uv in its own runtime/; an installed copy beside its backend folder.
    here = Path(__file__).resolve()
    candidates += [here.parents[i] / "runtime" / name for i in (3, 4) for name in names]
    found = next((str(path) for path in candidates if path.is_file()), None) or shutil.which("uv")
    if found:
        return [found, "pip", "install", "--python", str(python), "--link-mode", "copy"]
    import importlib.util

    if importlib.util.find_spec("pip"):
        return [str(python), "-m", "pip", "install", "--disable-pip-version-check", "--no-input"]
    raise BusinessError(t("asr.no_installer"))


def install_addon(
    key: str,
    *,
    root: Path | None = None,
    progress: Callable[[str], None] | None = None,
    cancel: Callable[[], bool] | None = None,
) -> Path:
    """Install an add-on into <root>/<key>; the previous one stays until the new one is whole."""
    check_cancel(cancel)
    spec = ADDONS[key]
    root = root or addons_root()
    root.mkdir(parents=True, exist_ok=True)
    partial, final = root / f"{key}.partial", root / key
    shutil.rmtree(partial, ignore_errors=True)
    command = [*find_installer(), "--target", str(partial), "--no-deps", *spec.packages]
    process = subprocess.Popen(
        command,
        stdout=subprocess.PIPE,
        stderr=subprocess.STDOUT,
        stdin=subprocess.DEVNULL,
        text=True,
        encoding="utf-8",
        errors="replace",
        creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0),
    )
    lines: queue.Queue[str | None] = queue.Queue()

    def pump():
        for line in process.stdout:
            lines.put(line.rstrip())
        lines.put(None)

    reader = threading.Thread(target=pump, daemon=True)
    reader.start()
    tail: list[str] = []
    try:
        while True:
            try:
                line = lines.get(timeout=0.2)
            except queue.Empty:
                line = ""
            else:
                if line is None:
                    break
                tail = [*tail, line][-8:]
                print(line, flush=True)
                if progress and line:
                    progress(line)
            check_cancel(cancel)
        code = process.wait()
    except BaseException:
        process.kill()
        process.wait()
        shutil.rmtree(partial, ignore_errors=True)
        raise
    finally:
        reader.join(timeout=5)
        process.stdout.close()
    if code != 0:
        shutil.rmtree(partial, ignore_errors=True)
        raise BusinessError(
            t("asr.addon_install_failed", name=fmt(key, "", -1), output=fmt("\n".join(tail)))
        )
    for package in spec.packages:
        name, version = package.split("==")
        if not any(partial.glob(f"{name.replace('-', '_')}-{version}.dist-info")):
            shutil.rmtree(partial, ignore_errors=True)
            raise BusinessError(t("asr.addon_incomplete", name=fmt(package, "", -1)))
    (partial / "addon.json").write_text(
        json.dumps({"key": key, "packages": list(spec.packages), "python": python_tag()}),
        encoding="utf-8",
    )
    shutil.rmtree(final, ignore_errors=True)
    partial.replace(final)
    return final


def remove_addon(key: str, root: Path | None = None) -> None:
    folder = (root or addons_root()) / key
    if folder.is_dir():
        shutil.rmtree(folder)
