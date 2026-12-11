"""Build the Windows installer.

The backend, its Python runtime, FFmpeg, 7-Zip and the speech recognition add-ons are staged
as one folder whose layout is the installed one, then `bun tauri build` bundles that folder
as the app's resources into an NSIS installer (app/src-tauri/target/release/bundle/nsis).

    .venv/Scripts/python.exe -m scripts.build_desktop [--ffmpeg <zip>]
    .venv/Scripts/python.exe -m scripts.build_desktop --stage-only <dir>

Installed layout (Tauri's resource folder is the folder of the exe; app/src-tauri/src/paths.rs
reads the same names):

    Irodori-TTS-Desktop.exe
    python/       CPython 3.12 with the runtime packages of backend/.venv except PyTorch;
                  Lib/site-packages/irodori-backend.pth puts backend/ on its path and
                  pytorch-layer.pth resources/pytorch/
    backend/      irodori_tts, irodori_cli.py, examples, third_party/Irodori-TTS (the pinned
                  fork), pytorch-manifest.json (the PyTorch wheels this release needs)
    runtime/      ffmpeg/, 7zip/
    resources/    addons/ (shipped); pytorch/, huggingface/ and torch/ (downloads, written at
                  run time and kept across updates)
    data/         the user's data (written at run time)

PyTorch (4 GB of the environment) is not in the installer: the app downloads its wheels on
first run into resources/pytorch/ (irodori_tts/desktop/pytorch_layer.py).
"""

from __future__ import annotations

import argparse
import importlib.metadata
import io
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import tomllib
import zipfile
from collections.abc import Iterable
from pathlib import Path, PurePosixPath

from irodori_tts.upstream import UPSTREAM_COMMIT, UPSTREAM_ROOT, UPSTREAM_URL

REPO = Path(__file__).resolve().parents[1]
APP = REPO.parent / "app"
FFMPEG = REPO / "runtime/ffmpeg"
DEFAULT_STAGE = REPO / "build/desktop/stage"

PYTHON = "python"
BACKEND = "backend"
RUNTIME = "runtime"
RESOURCES = "resources"
BACKEND_PATH_FILE = "irodori-backend.pth"
LAYER_PATH_FILE = "pytorch-layer.pth"
MANIFEST = f"{BACKEND}/package-manifest.json"
PYTORCH_MANIFEST = f"{BACKEND}/pytorch-manifest.json"
# Distributions the app downloads on first run instead of shipping (pytorch_layer).
LAYERED = frozenset({"torch", "torchaudio"})
# Written while the app is used; never part of a build.
USER_STATE = (
    "data",
    f"{RESOURCES}/huggingface",
    f"{RESOURCES}/torch",
    f"{RESOURCES}/pytorch",
    f"{RESOURCES}/pytorch-download",
)
# Optional dependency groups that only development needs.
DEV_EXTRAS = frozenset({"dev"})
# A folder holding this file was made by this script and may be replaced by it.
STAGE_MARKER = ".irodori-stage"
# Standard library parts the app never runs.
STDLIB_SKIP = frozenset({"test", "idlelib", "turtledemo"})


def normalize(name: str) -> str:
    return re.sub(r"[-_.]+", "-", name).lower()


def ignore_artifacts(directory, names):
    return [
        name
        for name in names
        if name in {"__pycache__", ".locks", ".git"} or name.endswith((".pyc", ".lock"))
    ]


def git_at(directory: Path, *arguments: str, check=True):
    return subprocess.run(
        ["git", "-c", f"safe.directory={directory.as_posix()}", "-C", str(directory), *arguments],
        capture_output=True,
        check=check,
    )


def source_provenance() -> dict:
    head = git_at(UPSTREAM_ROOT, "rev-parse", "HEAD").stdout.decode().strip()
    dirty = git_at(
        UPSTREAM_ROOT, "status", "--porcelain=v1", "--untracked-files=all"
    ).stdout.decode()
    link = (
        git_at(REPO, "ls-files", "--stage", "--", "third_party/Irodori-TTS").stdout.decode().split()
    )
    if head != UPSTREAM_COMMIT or dirty or link[:2] != ["160000", UPSTREAM_COMMIT]:
        raise RuntimeError("The build needs the clean pinned fork submodule and its gitlink")
    commit = git_at(REPO, "rev-parse", "--verify", "HEAD", check=False)
    status = git_at(REPO, "status", "--porcelain=v1", "--untracked-files=all").stdout.decode()
    return {
        "upstream": {"url": UPSTREAM_URL, "commit": head, "gitlink": link[1], "clean": True},
        "desktop": {
            "project": "Irodori-TTS-Desktop",
            "commit": commit.stdout.decode().strip() if commit.returncode == 0 else None,
            "state": "uncommitted" if status or commit.returncode != 0 else "committed",
        },
    }


# ---------------------------------------------------------------------------------------------
# Python runtime


def runtime_requirements(pyproject: Path) -> list[str]:
    """The project's dependencies and every optional group except the development ones."""
    project = tomllib.loads(pyproject.read_text(encoding="utf-8"))["project"]
    requirements = list(project.get("dependencies", []))
    for extra, entries in project.get("optional-dependencies", {}).items():
        if extra not in DEV_EXTRAS:
            requirements += entries
    return requirements


def required_distributions(
    requirements: Iterable[str], installed: dict[str, importlib.metadata.Distribution]
) -> set[str]:
    """The normalized names of the installed distributions the requirements need, followed
    through each distribution's own requirements (with the extras asked for)."""
    from packaging.requirements import Requirement

    needed: set[str] = set()
    seen: set[tuple[str, frozenset[str]]] = set()
    pending = [(Requirement(text), frozenset()) for text in requirements]
    while pending:
        requirement, extras = pending.pop()
        name = normalize(requirement.name)
        if requirement.marker and not any(
            requirement.marker.evaluate({"extra": extra}) for extra in (extras or {""})
        ):
            continue
        if name not in installed:
            continue
        wanted = frozenset(requirement.extras)
        if (name, wanted) in seen:
            continue
        seen.add((name, wanted))
        needed.add(name)
        pending += [(Requirement(text), wanted) for text in installed[name].requires or []]
    return needed


def excluded_files(site: Path, keep: set[str]) -> tuple[list[str], set[Path]]:
    """The distributions in site-packages that are not kept, and their files there."""
    names, files = [], set()
    for distribution in importlib.metadata.distributions(path=[str(site)]):
        name = normalize(distribution.metadata["Name"])
        if name in keep:
            continue
        names.append(name)
        for entry in distribution.files or []:
            path = (site / entry).resolve()
            if path.is_relative_to(site.resolve()):
                files.add(path)
    return sorted(names), files


def copy_tree(source: Path, target: Path, skip=lambda path: False):
    """Copy the files of source into target, leaving out bytecode, caches and what skip
    names. Folders left without files are not created (the installer has none either)."""
    for directory, folders, files in os.walk(source):
        here = Path(directory)
        folders[:] = [name for name in folders if not ignore_artifacts(here, [name])]
        folders[:] = [name for name in folders if not skip(here / name)]
        destination = target / here.relative_to(source)
        for name in files:
            path = here / name
            if ignore_artifacts(here, [name]) or skip(path):
                continue
            destination.mkdir(parents=True, exist_ok=True)
            shutil.copy2(path, destination / name)


def stage_python(stage: Path, base: Path, site: Path, pyproject: Path) -> list[str]:
    """The base interpreter of the virtual environment, with the environment's packages in
    its own site-packages: a self-contained Python that needs no pyvenv.cfg. PyTorch is left
    out (its own dependencies stay) and found in the layer folder once the app has it.
    Returns the development distributions left out."""
    installed = {
        normalize(distribution.metadata["Name"]): distribution
        for distribution in importlib.metadata.distributions(path=[str(site)])
    }
    keep = required_distributions(runtime_requirements(pyproject), installed) - LAYERED
    left_out, skipped = excluded_files(site, keep)
    left_out = [name for name in left_out if name not in LAYERED]
    target = stage / PYTHON
    base_site = (base / "Lib/site-packages").resolve()
    stdlib = {(base / "Lib" / name).resolve() for name in STDLIB_SKIP}
    copy_tree(
        base,
        target,
        lambda path: (
            path.resolve() in stdlib
            or path.resolve() == base_site
            or path.resolve() == (base / "Scripts").resolve()
        ),
    )
    copy_tree(
        site,
        target / "Lib/site-packages",
        lambda path: (
            path.resolve() in skipped or path.name in {"_virtualenv.pth", "_virtualenv.py"}
        ),
    )
    (target / "Lib/site-packages" / BACKEND_PATH_FILE).write_text(
        f"../../../{BACKEND}\n", encoding="utf-8"
    )
    # site.py adds the folder once it exists; until then the line is skipped.
    (target / "Lib/site-packages" / LAYER_PATH_FILE).write_text(
        f"../../../{RESOURCES}/pytorch\n", encoding="utf-8"
    )
    return left_out


def stage_pytorch_manifest(stage: Path, site: Path) -> dict:
    """The PyTorch wheels this release needs: the pins, which must be the versions the
    environment runs."""
    from irodori_tts.desktop.pytorch_layer import PINS, parse_requirement

    data = json.loads(PINS.read_text(encoding="utf-8"))
    requirement = parse_requirement(data)
    expected = f"{requirement.version}+{requirement.tag}"
    found = {
        normalize(distribution.metadata["Name"]): distribution.version
        for distribution in importlib.metadata.distributions(path=[str(site)])
    }
    for name in sorted(LAYERED):
        if found.get(name) != expected:
            raise RuntimeError(
                f"{PINS.name} pins PyTorch {expected}, the environment has {name} "
                f"{found.get(name)}: run scripts.pin_pytorch"
            )
    (stage / PYTORCH_MANIFEST).write_text(json.dumps(data, indent=2) + "\n", encoding="utf-8")
    return data


# ---------------------------------------------------------------------------------------------
# Backend, tools and add-ons


def stage_backend(stage: Path, provenance: dict):
    """The backend code, and the fork at its pinned commit from Git's objects (never the
    working tree of the submodule)."""
    target = stage / BACKEND
    target.mkdir(parents=True)
    for name in ("irodori_tts", "examples"):
        copy_tree(REPO / name, target / name)
    shutil.copy2(REPO / "irodori_cli.py", target / "irodori_cli.py")
    upstream = target / "third_party/Irodori-TTS"
    upstream.mkdir(parents=True)
    archive = git_at(UPSTREAM_ROOT, "archive", "--format=zip", UPSTREAM_COMMIT).stdout
    with zipfile.ZipFile(io.BytesIO(archive)) as baseline:
        for name in baseline.namelist():
            if not (upstream / name).resolve().is_relative_to(upstream.resolve()):
                raise ValueError(f"Unexpected path in the fork's archive: {name}")
        baseline.extractall(upstream)
    (target / "UPSTREAM_SOURCE.json").write_text(
        json.dumps(provenance["upstream"], indent=2), encoding="utf-8"
    )


def stage_addons(stage: Path, source: Path, *, offline=False) -> list[str]:
    """The speech recognition add-ons the checkout has installed (in its .cache/addons), so
    users never install Python packages. A missing one is installed into the stage, or left
    out when offline. Returns the ones left out."""
    from irodori_tts.desktop import asr

    root = stage / RESOURCES / "addons"
    missing = []
    for key in asr.ADDONS:
        if asr.addon_state(key, source)["ready"]:
            print(f"Copying the {key} add-on", flush=True)
            copy_tree(source / key, root / key)
        elif offline:
            print(f"Leaving out the {key} add-on: it is not installed in {source}", flush=True)
            missing.append(key)
        else:
            print(f"Installing the {key} add-on", flush=True)
            asr.install_addon(key, root=root, progress=lambda line: print(line, flush=True))
    return missing


def seven_zip() -> Path:
    for candidate in (
        shutil.which("7z"),
        Path(os.environ.get("ProgramFiles", r"C:\Program Files")) / "7-Zip/7z.exe",
    ):
        if candidate and Path(candidate).is_file():
            return Path(candidate)
    raise RuntimeError("The build needs 7-Zip (7z.exe on PATH or in Program Files)")


def stage_seven_zip(stage: Path):
    """7-Zip's console program imports 7z model packages."""
    source = seven_zip().parent
    target = stage / RUNTIME / "7zip"
    target.mkdir(parents=True)
    for name in ("7z.exe", "7z.dll", "License.txt"):
        shutil.copy2(source / name, target / name)


def unpack_ffmpeg(archive: Path, target: Path = FFMPEG):
    """Keep what the application uses of an FFmpeg 'shared' build zip (BtbN's FFmpeg-Builds
    layout): the libraries torchcodec loads, the programs, and the license."""
    with zipfile.ZipFile(archive) as source:
        wanted = {}
        for info in source.infolist():
            path = PurePosixPath(info.filename)
            if path.name == "LICENSE.txt" and len(path.parts) == 2:
                wanted[path.name] = info
            elif path.parent.name == "bin" and (
                path.suffix.lower() == ".dll" or path.name in ("ffmpeg.exe", "ffprobe.exe")
            ):
                wanted[path.name] = info
        if not any(name.startswith("avcodec-") for name in wanted):
            raise RuntimeError(f"{archive} is not an FFmpeg 'shared' build: it has no libraries")
        shutil.rmtree(target, ignore_errors=True)
        target.mkdir(parents=True)
        for name, info in wanted.items():
            with source.open(info) as stream, (target / name).open("wb") as out:
                shutil.copyfileobj(stream, out)


def stage_ffmpeg(stage: Path, source: Path = FFMPEG):
    """Speech cannot be read or written without FFmpeg."""
    if not any(source.glob("avcodec-*.dll")):
        raise RuntimeError(
            "The build needs FFmpeg: pass --ffmpeg with a win64 'shared' build zip once"
        )
    shutil.copytree(source, stage / RUNTIME / "ffmpeg")


def precompile(stage: Path):
    """Ship bytecode, compiled by the staged Python, so the first start does not compile
    thousands of modules. The runtime and add-ons never change after the build, so their
    bytecode is not checked against the sources; the backend's is."""
    print("Compiling bytecode", flush=True)
    for folder, invalidation in (
        (stage / PYTHON / "Lib", "unchecked-hash"),
        (stage / RESOURCES / "addons", "unchecked-hash"),
        (stage / BACKEND, "checked-hash"),
    ):
        if not folder.is_dir():
            continue
        # -qq: a few third-party files only parse on other Python versions, and old ones
        # warn about their escapes; they are never imported, so neither is the build's concern.
        subprocess.run(
            [
                str(stage / PYTHON / "python.exe"),
                "-I",
                "-W",
                "ignore",
                "-m",
                "compileall",
                "-qq",
                "-j",
                "0",
                "--invalidation-mode",
                invalidation,
                str(folder),
            ],
            env=isolated_environment(),
        )


# ---------------------------------------------------------------------------------------------
# Checks and the manifest


def isolated_environment() -> dict[str, str]:
    """The environment without anything that points Python at other packages."""
    return {
        key: value
        for key, value in os.environ.items()
        if not key.upper().startswith(("PYTHON", "VIRTUAL_ENV", "UV_", "CONDA"))
    }


def check_stage(stage: Path):
    """The staged Python finds the server and the worker on its own: isolated mode (-I), run
    from outside the backend folder, with no Python variables set."""
    python = stage / PYTHON / "python.exe"
    code = (
        "import importlib.util as i, irodori_tts.server.app, irodori_tts.desktop.worker,"
        " irodori_tts.upstream as u;"
        "assert i.find_spec('torch') is None, 'torch is in the staged Python';"
        "print(u.UPSTREAM_ROOT)"
    )
    with tempfile.TemporaryDirectory() as elsewhere:
        result = subprocess.run(
            [str(python), "-I", "-c", code],
            cwd=elsewhere,
            env=isolated_environment(),
            capture_output=True,
            text=True,
        )
    if result.returncode:
        raise RuntimeError(f"The staged Python cannot import the backend:\n{result.stderr}")
    upstream = Path(result.stdout.strip())
    if upstream.resolve() != (stage / BACKEND / "third_party/Irodori-TTS").resolve():
        raise RuntimeError(f"The staged backend loads the fork from {upstream}")


def check_server(stage: Path, timeout=120.0):
    """The staged Python starts the server (which needs no PyTorch) and it listens."""
    import queue
    import threading

    with tempfile.TemporaryDirectory() as elsewhere:
        environment = {**isolated_environment(), "IRODORI_CACHE": str(Path(elsewhere) / "cache")}
        process = subprocess.Popen(
            [
                str(stage / PYTHON / "python.exe"),
                "-I",
                "-m",
                "irodori_tts.server",
                "--token",
                "stage-check",
                "--data-dir",
                str(Path(elsewhere) / "data"),
            ],
            cwd=stage / BACKEND,
            env=environment,
            stdout=subprocess.PIPE,
            stderr=subprocess.STDOUT,
            text=True,
            encoding="utf-8",
            errors="replace",
        )
        lines: queue.Queue = queue.Queue()

        def read():
            for line in process.stdout:
                lines.put(line)
            lines.put(None)

        threading.Thread(target=read, daemon=True).start()
        output = []
        try:
            while True:
                try:
                    line = lines.get(timeout=timeout)
                except queue.Empty:
                    raise RuntimeError(
                        "The staged server did not start:\n" + "".join(output)
                    ) from None
                if line is None:
                    raise RuntimeError("The staged server exited:\n" + "".join(output))
                output.append(line)
                if line.startswith('{"event": "ready"'):
                    return
        finally:
            process.kill()
            process.wait()


def fill_layer(layer: Path, site: Path):
    """The layer folder as the app unpacks it, from the environment's installed torch and
    torchaudio (hard links where the volume allows, copies otherwise)."""
    for distribution in importlib.metadata.distributions(path=[str(site)]):
        if normalize(distribution.metadata["Name"]) not in LAYERED:
            continue
        for entry in distribution.files or []:
            source = (site / entry).resolve()
            if not source.is_relative_to(site.resolve()) or not source.is_file():
                continue
            if "__pycache__" in source.parts:
                continue
            target = layer / source.relative_to(site.resolve())
            target.parent.mkdir(parents=True, exist_ok=True)
            try:
                os.link(source, target)
            except OSError:
                shutil.copy2(source, target)


def check_layer(stage: Path, site: Path):
    """With a layer folder filled from this environment, a worker-style process of the staged
    Python imports torch and torchaudio from it and sees CUDA. The folder is removed after."""
    layer = stage / RESOURCES / "pytorch"
    print("Checking the staged Python with a local PyTorch layer", flush=True)
    try:
        fill_layer(layer, site)
        code = (
            "import json, torch, torchaudio;"
            "print(json.dumps({'torch': torch.__file__, 'torchaudio': torchaudio.__file__,"
            " 'cuda': torch.cuda.is_available()}))"
        )
        with tempfile.TemporaryDirectory() as elsewhere:
            result = subprocess.run(
                [str(stage / PYTHON / "python.exe"), "-I", "-c", code],
                cwd=elsewhere,
                env=isolated_environment(),
                capture_output=True,
                text=True,
            )
        if result.returncode:
            raise RuntimeError(f"The staged Python cannot import the layer:\n{result.stderr}")
        found = json.loads(result.stdout.strip().splitlines()[-1])
        for name in ("torch", "torchaudio"):
            if not Path(found[name]).resolve().is_relative_to(layer.resolve()):
                raise RuntimeError(f"The staged Python loads {name} from {found[name]}")
        if not found["cuda"]:
            raise RuntimeError("PyTorch from the layer sees no CUDA device")
        print("PyTorch from the layer imports and sees CUDA", flush=True)
    finally:
        shutil.rmtree(layer, ignore_errors=True)


def manifest_files(stage: Path) -> dict[str, dict]:
    from irodori_tts.desktop.storage import digest

    user_state = [stage / state for state in USER_STATE]
    files = {}
    for path in sorted(stage.rglob("*")):
        relative = path.relative_to(stage).as_posix()
        if (
            path.is_file()
            and relative not in (MANIFEST, STAGE_MARKER)
            and not any(path.is_relative_to(state) for state in user_state)
            and "__pycache__" not in path.parts
            and not path.name.endswith(".pyc")
        ):
            files[relative] = {"size": path.stat().st_size, "sha256": digest(path)}
    return files


def write_manifest(stage: Path, provenance: dict, left_out: list[str]):
    from irodori_tts.desktop.exports import environment_report
    from irodori_tts.desktop.resources import RESOURCE_SPEC
    from irodori_tts.desktop.storage import now, write_json

    print("Hashing the staged files", flush=True)
    files = manifest_files(stage)
    write_json(
        stage / MANIFEST,
        {
            "format_version": 4,
            "created": now(),
            **provenance,
            "left_out_distributions": left_out,
            "resources": RESOURCE_SPEC,
            "environment": environment_report(),
            "files": files,
            "total_bytes": sum(entry["size"] for entry in files.values()),
        },
    )
    return files


# ---------------------------------------------------------------------------------------------
# The stage and the installer


def prepare_stage(stage: Path):
    """An empty folder for the stage. Only a folder this script staged before (or an empty
    one) is replaced."""
    if stage.exists():
        if any(stage.iterdir()) and not (stage / STAGE_MARKER).is_file():
            raise ValueError(f"{stage} is not empty and was not staged by this script")
        shutil.rmtree(stage)
    stage.mkdir(parents=True)
    (stage / STAGE_MARKER).write_text("", encoding="utf-8")


def tauri_resources(stage: Path) -> dict[str, str]:
    """Tauri's bundle.resources: each top-level folder of the stage at the same name in the
    resource folder."""
    return {
        path.resolve().as_posix(): path.name for path in sorted(stage.iterdir()) if path.is_dir()
    }


def build_stage(stage: Path, *, compile_bytecode=True, offline=False, layer_check=False) -> dict:
    provenance = source_provenance()
    prepare_stage(stage)
    print("Copying the Python runtime", flush=True)
    site = Path(sys.prefix) / "Lib/site-packages"
    left_out = stage_python(stage, Path(sys.base_prefix), site, REPO / "pyproject.toml")
    print(f"Left out (development only): {', '.join(left_out) or 'nothing'}", flush=True)
    print("Copying the backend", flush=True)
    stage_backend(stage, provenance)
    pytorch = stage_pytorch_manifest(stage, site)
    stage_ffmpeg(stage)
    stage_seven_zip(stage)
    missing_addons = stage_addons(stage, REPO / ".cache/addons", offline=offline)
    if compile_bytecode:
        precompile(stage)
    check_stage(stage)
    check_server(stage)
    if layer_check:
        check_layer(stage, site)
    files = write_manifest(stage, provenance, left_out)
    total = sum(entry["size"] for entry in files.values())
    print(f"Staged {len(files)} files, {total / 1024**3:.2f} GiB, in {stage}", flush=True)
    print(
        f"PyTorch {pytorch['version']}+{pytorch['tag']} is downloaded on first run "
        f"({sum(wheel['size'] for wheel in pytorch['wheels']) / 1024**3:.2f} GiB of wheels)",
        flush=True,
    )
    if missing_addons:
        print(f"Add-ons left out: {', '.join(missing_addons)}", flush=True)
    return provenance


def build_installer(stage: Path):
    config = stage.parent / "tauri.bundle.json"
    config.write_text(
        json.dumps({"bundle": {"resources": tauri_resources(stage)}}, indent=2), encoding="utf-8"
    )
    bun = shutil.which("bun")
    if not bun:
        raise RuntimeError("The build needs Bun on PATH")
    print("Building the installer", flush=True)
    subprocess.run([bun, "run", "tauri", "build", "--config", str(config)], cwd=APP, check=True)
    bundle = APP / "src-tauri/target/release/bundle/nsis"
    for installer in sorted(bundle.glob("*.exe")):
        print(f"Built {installer}", flush=True)


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument(
        "--stage-only",
        type=Path,
        metavar="DIR",
        help="stage the installed layout into DIR and check it, without building the installer",
    )
    parser.add_argument(
        "--ffmpeg",
        type=Path,
        help="an FFmpeg win64 'shared' build zip, unpacked into runtime/ffmpeg for this and "
        "later builds",
    )
    parser.add_argument(
        "--no-bytecode", action="store_true", help="skip compiling the staged Python files"
    )
    parser.add_argument(
        "--offline",
        action="store_true",
        help="leave out add-ons the checkout has not installed instead of downloading them",
    )
    args = parser.parse_args(argv)
    if args.ffmpeg:
        unpack_ffmpeg(args.ffmpeg)
    stage = (args.stage_only or DEFAULT_STAGE).resolve()
    build_stage(
        stage,
        compile_bytecode=not args.no_bytecode,
        offline=args.offline,
        layer_check=bool(args.stage_only),
    )
    if not args.stage_only:
        build_installer(stage)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
