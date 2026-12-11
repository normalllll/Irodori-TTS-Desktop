"""PyTorch outside the installer.

An installed copy ships its Python without `torch` and `torchaudio`. They live in
`resources/pytorch/` beside the program, unpacked from the official wheels (their
`.dist-info` kept, so package metadata finds them), and a `.pth` file in the bundled Python's
site-packages puts that folder on the path of every process once it exists. The folder
survives app updates (the installer removes only the files it installed), so PyTorch is
downloaded again only when a release requires another version.

The release's requirement is `backend/pytorch-manifest.json`, written by the build from
`pytorch_wheels.json`: the version, the CUDA tag, each wheel's name, size and SHA-256, and the
base addresses of the sites that serve them (the official index and its mirrors, in the order
they are tried after the chosen one). The installed version is recorded in the layer folder.

A new layer is unpacked into a sibling folder and put in place only while no worker runs:
tasks run one at a time, so the task that installs it swaps it in itself; when the old
folder cannot be moved (a process still holds its files) the server swaps it at its next
start.

A source checkout keeps PyTorch in its virtual environment and needs no layer.
"""

from __future__ import annotations

import json
import shutil
import zipfile
from collections.abc import Callable, Iterable
from dataclasses import dataclass
from pathlib import Path, PurePosixPath
from urllib.parse import quote, urlsplit

from .messages import BusinessError, fmt, language, t
from .paths import REPO, package_root
from .storage import now, read_json, write_json

LAYER = "pytorch"
# The installed version, inside the layer folder.
RECORD = "irodori-pytorch.json"
# What the release requires, written by the build into the shipped backend folder.
MANIFEST = REPO / "pytorch-manifest.json"
PINS = Path(__file__).with_name("pytorch_wheels.json")
# Where wheels are downloaded to, beside the layer (same volume: unpacking never copies).
DOWNLOADS = "pytorch-download"
OFFICIAL = "official"
# The source a user of the Chinese interface starts with, until they choose one.
CHINA_DEFAULT = "aliyun"
# Task kinds whose worker imports torch.
TORCH_KINDS = frozenset({"generate", "preview", "batch", "transcribe", "initialize", "train"})
# Space kept free beyond the unpacked files.
SPACE_MARGIN = 512 * 1024**2
CHUNK = 1024 * 1024

Progress = Callable[[str, int, int, str | None], None]


@dataclass(frozen=True)
class Wheel:
    name: str
    size: int
    sha256: str
    urls: dict[str, str]


@dataclass(frozen=True)
class Requirement:
    version: str
    cuda: str
    tag: str
    wheels: tuple[Wheel, ...]
    # {source key: base address ending in "/"}, in the order they are tried.
    mirrors: dict[str, str]

    @property
    def size(self) -> int:
        return sum(wheel.size for wheel in self.wheels)

    @property
    def label(self) -> str:
        """PyTorch 2.11 · CUDA 12.8"""
        major_minor = ".".join(self.version.split(".")[:2])
        return f"PyTorch {major_minor} · CUDA {self.cuda}"


def parse_requirement(data) -> Requirement:
    """The requirement a manifest describes; ValueError when it is not one."""
    if not isinstance(data, dict):
        raise ValueError("The PyTorch manifest is not an object")
    try:
        version, cuda, tag = (str(data[key]) for key in ("version", "cuda", "tag"))
        entries, bases = data["wheels"], data["mirrors"]
    except KeyError as exc:
        raise ValueError(f"The PyTorch manifest has no {exc.args[0]}") from None
    if not isinstance(bases, dict):
        raise ValueError("The PyTorch manifest's mirrors are not an object")
    mirrors = {}
    for key, base in bases.items():
        if not isinstance(base, str) or not base.startswith("https://") or not key.isidentifier():
            raise ValueError(f"Not an https mirror: {key!r}: {base!r}")
        mirrors[key] = base if base.endswith("/") else base + "/"
    if OFFICIAL not in mirrors:
        raise ValueError("The PyTorch manifest has no official site")
    if not isinstance(entries, list) or not entries:
        raise ValueError("The PyTorch manifest lists no wheels")
    wheels = []
    for entry in entries:
        if not isinstance(entry, dict):
            raise ValueError("A PyTorch wheel entry is not an object")
        name, size, sha = entry.get("name"), entry.get("size"), entry.get("sha256")
        if not isinstance(name, str) or not name.endswith(".whl") or "/" in name or "\\" in name:
            raise ValueError(f"Not a wheel file name: {name!r}")
        if not isinstance(size, int) or isinstance(size, bool) or size <= 0:
            raise ValueError(f"{name}: no size")
        if (
            not isinstance(sha, str)
            or len(sha) != 64
            or not all(c in "0123456789abcdef" for c in sha)
        ):
            raise ValueError(f"{name}: no SHA-256")
        urls = {key: base + quote(name) for key, base in mirrors.items()}
        wheels.append(Wheel(name, size, sha, urls))
    if len({wheel.name for wheel in wheels}) != len(wheels):
        raise ValueError("The PyTorch manifest lists a wheel twice")
    return Requirement(version, cuda, tag, tuple(wheels), mirrors)


def load_requirement(path: Path | None = None) -> Requirement:
    """The shipped manifest, else the pins it is written from (a source checkout)."""
    if path is None:
        path = MANIFEST if MANIFEST.is_file() else PINS
    return parse_requirement(json.loads(path.read_text(encoding="utf-8")))


def layer_root() -> Path | None:
    """The layer folder of an installed copy; None in a source checkout."""
    package = package_root()
    return package / "resources" / LAYER if package else None


def sibling(layer: Path, suffix: str) -> Path:
    return layer.with_name(f"{layer.name}.{suffix}")


def installed_record(layer: Path) -> dict | None:
    record = read_json(layer / RECORD, None)
    return record if isinstance(record, dict) else None


def is_installed(requirement: Requirement, layer: Path) -> bool:
    record = installed_record(layer)
    if not record or not (layer / "torch" / "__init__.py").is_file():
        return False
    hashes = {entry.get("sha256") for entry in record.get("wheels", []) if isinstance(entry, dict)}
    return (
        record.get("version") == requirement.version
        and record.get("tag") == requirement.tag
        and hashes == {wheel.sha256 for wheel in requirement.wheels}
    )


def status(requirement: Requirement | None = None, layer: Path | None = None, *, checkout=None):
    """What the Start page shows: whether a layer is needed, whether it is in place, and what
    it costs to download."""
    requirement = requirement or load_requirement()
    if checkout is None:
        checkout = layer is None and layer_root() is None
    layer = layer or layer_root()
    ready = checkout or (layer is not None and is_installed(requirement, layer))
    return {
        "required": not checkout,
        "ready": ready,
        "version": requirement.version,
        "cuda": requirement.cuda,
        "label": requirement.label,
        "size": requirement.size,
        "missing_size": 0 if ready else requirement.size,
    }


def ready() -> bool:
    """Whether a worker can import torch: always in a source checkout."""
    layer = layer_root()
    if layer is None:
        return True
    try:
        return is_installed(load_requirement(), layer)
    except (OSError, ValueError):
        return False


def require_ready(kind: str) -> None:
    """Refuse a task whose worker needs torch while the layer is missing."""
    if kind in TORCH_KINDS and not ready():
        raise BusinessError(t("pytorch.needed"))


def installed_version() -> str | None:
    """The layer's PyTorch version (2.11.0+cu128), for a process that started without it."""
    layer = layer_root()
    record = installed_record(layer) if layer else None
    if not record or not record.get("version"):
        return None
    return f"{record['version']}+{record['tag']}" if record.get("tag") else record["version"]


def chosen_source(settings, requirement: Requirement | None = None) -> str:
    """The site PyTorch downloads from first: the setting, else the Aliyun mirror for the
    Chinese interface and the official site for any other."""
    requirement = requirement or load_requirement()
    wanted = settings.get("pytorch_source")
    if wanted in requirement.mirrors:
        return wanted
    default = CHINA_DEFAULT if language() == "zh_CN" else OFFICIAL
    return default if default in requirement.mirrors else OFFICIAL


def source_order(chosen: str, requirement: Requirement | None = None) -> list[str]:
    """The chosen site, then the others in the manifest's order, each tried when the one
    before it fails."""
    requirement = requirement or load_requirement()
    return [chosen, *(key for key in requirement.mirrors if key != chosen)]


def sources(requirement: Requirement | None = None) -> list[dict]:
    """The sites to choose from: key and host."""
    requirement = requirement or load_requirement()
    return [
        {"key": key, "host": urlsplit(base).hostname} for key, base in requirement.mirrors.items()
    ]


# ---------------------------------------------------------------------------------------------
# Download


class SourceError(Exception):
    """One source could not deliver the file; the next one is tried."""


def check_cancel(cancel) -> None:
    from irodori_tts.task_control import check_cancel as check

    check(cancel)


def _fetch(client, url: str, part: Path, size: int, received, cancel) -> None:
    """Bring part up to size bytes from url, continuing what it holds; received(bytes held)."""
    import httpx

    have = part.stat().st_size if part.exists() else 0
    if have > size:
        part.unlink()
        have = 0
    if have == size:
        return
    # The file as stored: some mirrors compress for a client that accepts it, and a range of
    # a compressed answer is not a range of the file.
    headers = {"Accept-Encoding": "identity"}
    if have:
        headers["Range"] = f"bytes={have}-"
    try:
        with client.stream("GET", url, headers=headers) as response:
            if have and response.status_code == 206:
                start = response.headers.get("content-range", "").removeprefix("bytes ")
                if not start.startswith(f"{have}-"):
                    raise SourceError(f"unexpected range {start!r}")
                mode = "ab"
            elif response.status_code == 200:
                mode, have = "wb", 0
            else:
                raise SourceError(f"HTTP {response.status_code}")
            if response.headers.get("content-encoding", "identity") != "identity":
                raise SourceError("the server compressed the file")
            received(have)
            with part.open(mode) as out:
                for chunk in response.iter_bytes(CHUNK):
                    check_cancel(cancel)
                    out.write(chunk)
                    have += len(chunk)
                    if have > size:
                        raise SourceError("more data than the manifest's size")
                    received(have)
    except httpx.HTTPError as exc:
        from .connection import network_cause

        cause = network_cause(exc)
        raise SourceError(str(cause) if cause else str(exc) or type(exc).__name__) from exc
    if have != size:
        raise SourceError(f"the connection closed after {have} of {size} bytes")


def download_wheel(
    wheel: Wheel,
    folder: Path,
    order: Iterable[str],
    *,
    received: Callable[[int, str], None] = lambda done, source: None,
    cancel=None,
    client=None,
) -> Path:
    """The wheel in folder, downloaded from the first source that delivers it; a partial
    download continues where it stopped, from whichever source serves it."""
    import httpx

    folder.mkdir(parents=True, exist_ok=True)
    target = folder / wheel.name
    if target.is_file() and target.stat().st_size == wheel.size:
        return target
    part = folder / f"{wheel.name}.part"
    own = client is None
    client = client or httpx.Client(follow_redirects=True, timeout=httpx.Timeout(30.0, read=120.0))
    problems = []
    try:
        for source in order:
            url = wheel.urls.get(source)
            if not url:
                continue
            check_cancel(cancel)
            try:
                _fetch(
                    client,
                    url,
                    part,
                    wheel.size,
                    lambda done, source=source: received(done, source),
                    cancel,
                )
            except SourceError as exc:
                problems.append(f"{source}: {exc}")
                continue
            part.replace(target)
            return target
    finally:
        if own:
            client.close()
    raise BusinessError(
        t("pytorch.download_failed", name=fmt(wheel.name), reason=fmt("; ".join(problems)))
    )


def sha256_of(path: Path, progress: Callable[[int], None], cancel) -> str:
    import hashlib

    result = hashlib.sha256()
    done = 0
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(CHUNK), b""):
            check_cancel(cancel)
            result.update(block)
            done += len(block)
            progress(done)
    return result.hexdigest()


def verify_download(wheel: Wheel, path: Path, progress, cancel) -> None:
    """A downloaded wheel matches the manifest, or is removed so the next try starts over."""
    if path.stat().st_size != wheel.size or sha256_of(path, progress, cancel) != wheel.sha256:
        path.unlink(missing_ok=True)
        raise BusinessError(t("pytorch.damaged", name=fmt(wheel.name)))


def match_files(paths: Iterable[Path], requirement: Requirement, progress, cancel) -> dict:
    """The wheel each picked file is, by size and SHA-256, whatever it is named. Every wheel
    of the requirement must be among them."""
    by_size: dict[int, list[Wheel]] = {}
    for wheel in requirement.wheels:
        by_size.setdefault(wheel.size, []).append(wheel)
    found: dict[str, Path] = {}
    hashed = 0
    for path in paths:
        path = Path(path)
        if not path.is_file():
            raise BusinessError(t("pytorch.file_missing", path=fmt(str(path))))
        candidates = [w for w in by_size.get(path.stat().st_size, []) if w.name not in found]
        offset = hashed
        sha = (
            sha256_of(path, lambda done, offset=offset: progress(offset + done), cancel)
            if candidates
            else None
        )
        hashed += path.stat().st_size
        wheel = next((w for w in candidates if w.sha256 == sha), None)
        if wheel is None:
            raise BusinessError(
                t(
                    "pytorch.not_a_wheel",
                    file=fmt(path.name),
                    names=fmt(", ".join(w.name for w in requirement.wheels)),
                )
            )
        found[wheel.name] = path
    missing = [wheel.name for wheel in requirement.wheels if wheel.name not in found]
    if missing:
        raise BusinessError(t("pytorch.wheels_missing", names=fmt(", ".join(missing))))
    return found


# ---------------------------------------------------------------------------------------------
# Unpacking and the swap


def member_path(name: str) -> PurePosixPath | None:
    """Where a wheel member goes in the layer: as it is, its .data purelib and platlib parts
    at the top; scripts, headers and data are not needed. ValueError for a path that leaves
    the folder."""
    path = PurePosixPath(name)
    if path.is_absolute() or ".." in path.parts or ":" in path.parts[0]:
        raise ValueError(f"Unexpected path in a wheel: {name}")
    if path.parts[0].endswith(".data"):
        if len(path.parts) < 3 or path.parts[1] not in ("purelib", "platlib"):
            return None
        return PurePosixPath(*path.parts[2:])
    return path


def unpacked_size(paths: Iterable[Path]) -> int:
    total = 0
    for path in paths:
        with zipfile.ZipFile(path) as wheel:
            total += sum(info.file_size for info in wheel.infolist())
    return total


def unpack(paths: Iterable[Path], target: Path, progress: Callable[[int], None], cancel) -> None:
    done = 0
    for path in paths:
        with zipfile.ZipFile(path) as wheel:
            for info in wheel.infolist():
                check_cancel(cancel)
                relative = member_path(info.filename)
                if relative is None or info.is_dir():
                    continue
                destination = target.joinpath(*relative.parts)
                destination.parent.mkdir(parents=True, exist_ok=True)
                with wheel.open(info) as source, destination.open("wb") as out:
                    shutil.copyfileobj(source, out, CHUNK)
                done += info.file_size
                progress(done)


def apply_pending(layer: Path) -> bool:
    """Put an unpacked layer in place of the current one. False when there is none, or the
    current one is still held by a process (it stays pending)."""
    pending, old = sibling(layer, "next"), sibling(layer, "old")
    if old.exists():
        shutil.rmtree(old, ignore_errors=True)
    if not pending.is_dir():
        return False
    try:
        if layer.exists():
            layer.rename(old)
        pending.rename(layer)
    except OSError:
        if not layer.exists() and old.exists():
            old.rename(layer)
        return False
    shutil.rmtree(old, ignore_errors=True)
    return True


def install(
    paths: dict[str, Path], requirement: Requirement, layer: Path, progress, cancel
) -> bool:
    """Unpack the wheels into a sibling folder and swap it in; False when the swap has to
    wait for the next start."""
    staging = sibling(layer, "unpacking")
    shutil.rmtree(staging, ignore_errors=True)
    files = [paths[wheel.name] for wheel in requirement.wheels]
    total = unpacked_size(files)
    layer.parent.mkdir(parents=True, exist_ok=True)
    free = shutil.disk_usage(layer.parent).free
    if free < total + SPACE_MARGIN:
        raise BusinessError(t("pytorch.no_space", size=fmt(total / 1024**3, ".1f")))
    try:
        unpack(files, staging, lambda done: progress(done, total), cancel)
        write_json(
            staging / RECORD,
            {
                "format_version": 1,
                "version": requirement.version,
                "cuda": requirement.cuda,
                "tag": requirement.tag,
                "wheels": [{"name": w.name, "sha256": w.sha256} for w in requirement.wheels],
                "installed": now(),
            },
        )
        pending = sibling(layer, "next")
        shutil.rmtree(pending, ignore_errors=True)
        staging.rename(pending)
    except BaseException:
        shutil.rmtree(staging, ignore_errors=True)
        raise
    return apply_pending(layer)


def run_task(payload: dict, report: Progress, cancel) -> dict:
    """Download (or take the picked files), check, unpack and put in place.

    report(stage, done, total, source) follows each stage: download, verify, unpack."""
    requirement = load_requirement(Path(payload["manifest"]) if payload.get("manifest") else None)
    layer = Path(payload["layer"])
    apply_pending(layer)
    if is_installed(requirement, layer):
        return {"status": "completed", "version": requirement.version, "installed": False}
    downloads = layer.parent / DOWNLOADS
    if payload.get("files"):
        total = sum(Path(path).stat().st_size for path in payload["files"] if Path(path).is_file())
        paths = match_files(
            payload["files"], requirement, lambda done: report("verify", done, total, None), cancel
        )
    else:
        paths = {}
        order = list(payload.get("order") or requirement.mirrors)
        total = requirement.size
        finished = 0
        for wheel in requirement.wheels:

            def received(done, source, finished=finished):
                report("download", finished + done, total, source)

            path = download_wheel(wheel, downloads, order, received=received, cancel=cancel)
            verify_download(
                wheel,
                path,
                lambda done, wheel=wheel: report("verify", done, wheel.size, None),
                cancel,
            )
            finished += wheel.size
            paths[wheel.name] = path
    swapped = install(paths, requirement, layer, lambda d, n: report("unpack", d, n, None), cancel)
    if not payload.get("files"):
        shutil.rmtree(downloads, ignore_errors=True)
    if not swapped:
        raise BusinessError(t("pytorch.restart_to_finish"))
    return {"status": "completed", "version": requirement.version, "installed": True}
