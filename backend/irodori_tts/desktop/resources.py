from __future__ import annotations

import os
import re
from dataclasses import dataclass
from pathlib import Path, PurePosixPath

from irodori_tts.desktop.messages import BusinessError, error_message, fmt, t
from irodori_tts.task_control import check_cancel

from .storage import digest, read_json, write_json

CODEC_REPO = "Aratako/Semantic-DACVAE-Japanese-32dim"
CODEC_REVISION = "47376ee24834d7a05a48ebabfe3cde29b3c5e214"
WATERMARK_REVISION = "a1c4d021905e0dc5b24be5f68db5fc4dba410ee1"
# The pinned resources every base model shares. The base models themselves are not pinned:
# they follow their repository's latest commit (see base_models).
RESOURCE_SPEC = {
    "codec": {"repo": CODEC_REPO, "revision": CODEC_REVISION, "files": ["weights.pth"]},
    "watermark": {
        "repo": "sony/silentcipher",
        "revision": WATERMARK_REVISION,
        "files": [
            f"44_1_khz/73999_iteration/{name}"
            for name in ("enc_c.ckpt", "dec_c.ckpt", "dec_m_0.ckpt", "hparams.yaml")
        ],
    },
}


# Files at least this large are downloaded resumably (see resumable_blob).
LARGE_FILE = 64 * 1024**2
CHUNK = 1024**2


def resumable_blob(repo, filename, revision, *, cancel=None, progress=None) -> None:
    """Download a large file into the Hugging Face cache so that a stop or a dropped connection
    continues where it ended. huggingface_hub deletes a partial download on any failure, which
    would restart gigabytes from zero; the finished blob is where hf_hub_download looks first, and
    it then only links it into the snapshot. progress(n) receives bytes, including those a
    previous attempt already has. With ModelScope chosen, the bytes come from ModelScope when it
    holds the same file."""
    from huggingface_hub import constants, get_hf_file_metadata, hf_hub_url, try_to_load_from_cache
    from huggingface_hub.file_download import repo_folder_name
    from huggingface_hub.utils import build_hf_headers, get_session

    # A file already in the cache needs no network at all (and works offline).
    cached = try_to_load_from_cache(repo, filename, revision=revision, cache_dir=hf_home() / "hub")
    if isinstance(cached, str) and Path(cached).is_file():
        return
    url = hf_hub_url(repo, filename, revision=revision, endpoint=download_endpoint())
    metadata = get_hf_file_metadata(url)
    size, etag = metadata.size, metadata.etag
    if not size or size < LARGE_FILE or not etag:
        return
    blobs = hf_home() / "hub" / repo_folder_name(repo_id=repo, repo_type="model") / "blobs"
    blob = blobs / etag
    if blob.exists():
        return
    blobs.mkdir(parents=True, exist_ok=True)
    partial = blobs / f"{etag}.partial"
    done = partial.stat().st_size if partial.exists() else 0
    if done > size:
        partial.unlink()
        done = 0
    if progress and done:
        progress(done)
    if done < size:
        # The bytes are checked against the SHA-256 below, whichever server sent them.
        mirror = modelscope_url(repo, filename, etag)
        headers = {} if mirror else build_hf_headers()
        if done:
            headers["Range"] = f"bytes={done}-"
        with get_session().stream(
            "GET",
            mirror or url,
            headers=headers,
            follow_redirects=True,
            timeout=constants.HF_HUB_DOWNLOAD_TIMEOUT,
        ) as response:
            response.raise_for_status()
            # A server that ignores the range sends the whole file again.
            append = done and response.status_code == 206
            with partial.open("ab" if append else "wb") as stream:
                for chunk in response.iter_bytes(CHUNK):
                    check_cancel(cancel)
                    stream.write(chunk)
                    if progress:
                        progress(len(chunk))
    if partial.stat().st_size != size:
        raise BusinessError(t("resources.download_incomplete", file=fmt(filename, "", -1)))
    # Large files are stored by their SHA-256, which is their ETag.
    if re.fullmatch(r"[0-9a-f]{64}", etag) and digest(partial) != etag:
        partial.unlink()
        raise BusinessError(t("resources.download_corrupt", file=fmt(filename, "", -1)))
    partial.replace(blob)


def resource_specs(root: Path) -> dict:
    """The pinned shared resources and the installed catalog bases at their recorded commit,
    in the shape {name: {"repo", "revision", "files"}}. A catalog base counts when its files
    are in the download cache, where downloads and model packages place them."""
    from .base_models import load_registry

    specs = dict(RESOURCE_SPEC)
    for base in load_registry(root):
        entry = base.catalog
        if (
            entry is not None
            and base.has_standard
            and base.revision
            and Path(base.checkpoint).resolve().is_relative_to(hf_home().resolve())
        ):
            specs[f"base/{base.id}"] = {
                "repo": entry.repo,
                "revision": base.revision,
                "files": list(entry.files),
            }
    return specs


def resolve_resources(
    root: Path,
    *,
    download=False,
    verify=False,
    progress=None,
    cancel=None,
    repair=False,
    received=None,
    bases=None,
) -> dict:
    """The speech resources' local paths, downloading missing shared files when asked:
    {"codec": path, "bases": {id: base record with "checkpoint" and "variants" paths}}.
    progress gets a message per file; received(n) the bytes a download just added.

    bases names the base ids a task uses: only the shared resources and those are checked,
    so a damaged base the task does not use cannot fail it. None checks every installed
    base. Files are hashed only to verify or repair; a check otherwise compares sizes and
    keeps the hash a verification recorded (or none)."""
    from huggingface_hub import hf_hub_download
    from huggingface_hub.errors import LocalEntryNotFoundError
    from tqdm.auto import tqdm

    from .base_models import base_record, load_registry

    class DownloadProgress(tqdm):
        def update(self, amount=1):
            check_cancel(cancel)
            if received and amount:
                received(int(amount))
            return super().update(amount)

    result = {}
    old = read_json(root / "resource-manifest.json", {})
    specs = resource_specs(root)
    manifest = {"resources": specs, "files": {}}
    if bases is not None:
        wanted = {f"base/{base_id}" for base_id in bases}

        def owner(key):
            return "/".join(key.split("/")[:2])

        # The other bases' records stay as the last full check left them.
        manifest["files"] = {
            key: value
            for key, value in (old.get("files") or {}).items()
            if key.startswith("base/") and owner(key) in specs and owner(key) not in wanted
        }
        specs = {
            name: spec
            for name, spec in specs.items()
            if not name.startswith("base/") or name in wanted
        }
    for name, spec in specs.items():
        for filename in spec["files"]:
            check_cancel(cancel)
            if progress:
                progress(t("resources.checking", p1=fmt(name, "", -1), p3=fmt(filename, "", -1)))
            local = root / name / filename
            if not local.exists() or repair:
                try:
                    if download and not repair:
                        resumable_blob(
                            spec["repo"],
                            filename,
                            spec["revision"],
                            cancel=cancel,
                            progress=received,
                        )
                    local = Path(
                        hf_hub_download(
                            spec["repo"],
                            filename,
                            revision=spec["revision"],
                            local_files_only=not download,
                            force_download=repair,
                            tqdm_class=DownloadProgress,
                            cache_dir=hf_home() / "hub",
                            endpoint=download_endpoint() if download else None,
                        )
                    )
                except LocalEntryNotFoundError as exc:
                    if verify:
                        raise BusinessError(
                            t("resources.verify_found_missing_file", file=fmt(filename, "", -1))
                        ) from exc
                    raise BusinessError(
                        t("resources.resources_are_not_ready_choose_prepare_resources")
                        + error_message(exc)
                    ) from exc
            key = f"{name}/{filename}"
            known = (old.get("files", {}).get(key) or {}).get("sha256")
            checksum = digest(local) if verify or repair else known
            if verify and not repair and known and checksum != known:
                raise BusinessError(
                    t(
                        "resources.resource_verification_failed_prepare_resources_again",
                        p1=fmt(filename, "", -1),
                    )
                )
            manifest["files"][key] = {
                "path": stored_path(local),
                "size": local.stat().st_size,
                "sha256": checksum,
            }
            if filename == "weights.pth":
                result[name] = str(local)
    result["bases"] = {
        base.id: {
            **base_record(base),
            "source": base.source,
            "checkpoint": str(base.checkpoint) if base.has_standard else None,
            "variants": {key: str(path) for key, path in base.variants.items()},
        }
        for base in load_registry(root)
        if bases is None or base.id in bases
    }
    write_json(root / "resource-manifest.json", manifest)
    pin_watermark_revision()
    return result


def pin_watermark_revision() -> None:
    """Point the cache's main at the pinned revision. silentcipher asks for main with no way to
    name a revision, and offline it finds a snapshot only through this file, which downloads by
    commit do not write."""
    from huggingface_hub.file_download import repo_folder_name

    folder = repo_folder_name(repo_id=RESOURCE_SPEC["watermark"]["repo"], repo_type="model")
    ref = hf_home() / "hub" / folder / "refs/main"
    ref.parent.mkdir(parents=True, exist_ok=True)
    ref.write_text(WATERMARK_REVISION, encoding="utf-8")


def hf_home() -> Path:
    """The Hugging Face cache the resources are downloaded into."""
    return Path(os.environ.get("HF_HOME") or Path.home() / ".cache" / "huggingface")


def stored_path(path: Path) -> str:
    """Manifest paths are relative to the cache, so a moved application folder still finds
    them; a file outside the cache keeps its absolute path. Symbolic links are kept, not
    followed: a snapshot file links to a blob without its name, and a checkpoint is found by
    its name and by the tokenizer folder beside it."""
    try:
        return Path(os.path.abspath(path)).relative_to(os.path.abspath(hf_home())).as_posix()
    except ValueError:
        return str(path)


def manifest_file(value: str) -> Path:
    """Resolve a manifest path, including absolute paths written before the cache moved."""
    path = Path(value)
    if not path.is_absolute():
        return hf_home() / path
    if not path.exists() and "hub" in path.parts:
        return hf_home().joinpath(*path.parts[path.parts.index("hub") :])
    return path


def resource_state(root: Path) -> tuple[bool, float | None]:
    """(ready, size in GB or None when nothing is recorded) from the manifest, by size only.
    Ready means the shared resources are there and at least one base model is installed."""
    from .base_models import load_registry

    manifest = read_json(root / "resource-manifest.json")
    if not isinstance(manifest, dict) or not isinstance(manifest.get("files"), dict):
        return False, None
    entries = manifest["files"]
    expected = {
        f"{name}/{filename}" for name, spec in RESOURCE_SPEC.items() for filename in spec["files"]
    }
    ready = expected <= set(entries)
    size = 0
    # Files of a base removed since the manifest was written are no longer wanted.
    names = resource_specs(root)
    for key, entry in entries.items():
        if not any(key.startswith(f"{name}/") for name in names):
            continue
        try:
            path = manifest_file(entry["path"])
            size += entry["size"]
            ready = ready and path.is_file() and path.stat().st_size == entry["size"]
        except (KeyError, TypeError, OSError):
            ready = False
    bases = load_registry(root)
    for base in bases:
        if base.source == "imported" and base.checkpoint.is_file():
            size += base.checkpoint.stat().st_size
    # Decimal gigabytes, like every other size the application shows.
    return ready and bool(bases), size / 1000**3


def adopt_cached_resources(root: Path) -> bool:
    """Record resources that the cache already holds, without network access or hashing, so
    a new data folder does not ask for a download the cache has already satisfied. Catalog
    bases found complete in the cache are registered too."""
    from huggingface_hub import try_to_load_from_cache

    from .base_models import adopt_cached_bases

    adopt_cached_bases(root)
    old = read_json(root / "resource-manifest.json", {}) or {}
    specs = resource_specs(root)
    manifest = {"resources": specs, "files": {}}
    for name, spec in specs.items():
        for filename in spec["files"]:
            found = try_to_load_from_cache(
                spec["repo"], filename, revision=spec["revision"], cache_dir=hf_home() / "hub"
            )
            if not isinstance(found, str) or not Path(found).is_file():
                return False
            key = f"{name}/{filename}"
            local = Path(found)
            manifest["files"][key] = {
                "path": stored_path(local),
                "size": local.stat().st_size,
                # Hashing happens in the resource task (worker process), not here.
                "sha256": (old.get("files", {}).get(key) or {}).get("sha256"),
            }
    write_json(root / "resource-manifest.json", manifest)
    return True


def cache_root(repo: Path | None = None) -> Path:
    """Where downloaded resources and add-ons live: IRODORI_CACHE (the app sets it), else the
    resources folder of an installed copy, else the checkout's .cache."""
    from .paths import package_root

    repo = repo or Path(__file__).resolve().parents[2]
    package = package_root()
    fallback = package / "resources" if package else repo / ".cache"
    return Path(os.environ.get("IRODORI_CACHE") or fallback)


def configure_environment(repo: Path) -> None:
    cache = cache_root(repo)
    os.environ.setdefault("HF_HOME", str(cache / "huggingface"))
    os.environ.setdefault("TORCH_HOME", str(cache / "torch"))
    # cuDNN attention compiles an execution plan for every new sequence shape. Recordings of
    # varying length make that compilation dominate: training ran ~6x slower on 150 clips.
    os.environ.setdefault("IRODORI_SDPA_CUDNN", "0")
    # Xet transfers ignore a stop until the whole file is in, and keep a second copy of every
    # file in their chunk cache (6 GB on disk for a 3 GB model).
    os.environ.setdefault("HF_HUB_DISABLE_XET", "1")
    os.environ["PYTHONUTF8"] = "1"
    os.environ["PYTHONIOENCODING"] = "utf-8"


# Where models download from. Every download is described by the Hugging Face API (repository,
# commit, files) at the source's endpoint, so the cache and the pinned revisions are the same
# whichever source filled them. ModelScope has commits of its own and no Hugging Face API: with
# it, hf-mirror.com describes the files and ModelScope sends the large ones it holds unchanged.
HUGGING_FACE = "https://huggingface.co"
HF_MIRROR = "https://hf-mirror.com"
MODELSCOPE = "https://modelscope.cn"
HUB_SOURCES = ("huggingface", "hf_mirror", "modelscope", "custom")
DEFAULT_HUB_SOURCE = "huggingface"
# Repositories ModelScope keeps under another name; the others have the Hugging Face name.
MODELSCOPE_REPOS = {"openai/whisper-large-v3": "AI-ModelScope/whisper-large-v3"}


def custom_endpoint(value) -> str | None:
    """A typed address as an endpoint (scheme, host and path, no trailing slash), or None
    when it is not an http(s) address."""
    from urllib.parse import urlsplit

    try:
        parts = urlsplit(str(value or "").strip())
    except ValueError:
        return None
    if parts.scheme not in ("http", "https") or not parts.hostname:
        return None
    return f"{parts.scheme}://{parts.netloc}{parts.path}".rstrip("/")


def hub_source(settings) -> str:
    """The chosen source; a custom source without a usable address counts as the default."""
    source = settings.get("download_source")
    if source == "custom" and custom_endpoint(settings.get("download_endpoint")) is None:
        return DEFAULT_HUB_SOURCE
    return source if source in HUB_SOURCES else DEFAULT_HUB_SOURCE


def hub_endpoint(settings) -> str:
    """The Hugging Face API that describes downloads for the chosen source."""
    source = hub_source(settings)
    if source == "custom":
        return custom_endpoint(settings.get("download_endpoint"))
    return {"huggingface": HUGGING_FACE, "hf_mirror": HF_MIRROR, "modelscope": HF_MIRROR}[source]


def hub_token(settings):
    """A Hugging Face login goes to Hugging Face only: other sources get anonymous requests."""
    return None if hub_source(settings) == "huggingface" else False


def hub_environment(settings) -> dict[str, str]:
    """What a worker needs to download from the chosen source. huggingface_hub reads these
    once, on import, so they are set before the worker starts; each worker is its own process,
    so the source a running task uses never changes under it."""
    environment = {"HF_ENDPOINT": hub_endpoint(settings)}
    environment["HF_HUB_DISABLE_IMPLICIT_TOKEN"] = "" if hub_token(settings) is None else "1"
    environment["IRODORI_MODELSCOPE"] = "1" if hub_source(settings) == "modelscope" else ""
    return environment


_download_endpoint = None


def download_endpoint() -> str:
    """The endpoint this process downloads from: HF_ENDPOINT, or the host it redirects to.
    hf-mirror.com sends visitors from some networks (an overseas proxy, for one) on to
    huggingface.co, and huggingface_hub refuses a redirect to another host, so every download
    would fail. Asked once per process, at the first download, so work without a download
    never waits on the network."""
    global _download_endpoint
    if _download_endpoint is None:
        from urllib.parse import urlsplit

        import httpx

        endpoint = (os.environ.get("HF_ENDPOINT") or HUGGING_FACE).rstrip("/")
        if endpoint != HUGGING_FACE:
            try:
                response = httpx.get(f"{endpoint}/api/models/{CODEC_REPO}", timeout=10)
                target = urlsplit(response.headers.get("location") or "")
                if response.is_redirect and target.scheme in ("http", "https") and target.netloc:
                    if target.netloc != urlsplit(endpoint).netloc:
                        endpoint = f"{target.scheme}://{target.netloc}"
            except Exception:
                pass
        _download_endpoint = endpoint
    return _download_endpoint


def modelscope_url(repo: str, filename: str, sha256: str) -> str | None:
    """Where ModelScope sends this file, when the copy it holds has the expected SHA-256; None
    when it is off, lacks the file, holds another version or cannot be asked. The file then
    comes from the Hugging Face endpoint."""
    if os.environ.get("IRODORI_MODELSCOPE") != "1" or not re.fullmatch(r"[0-9a-f]{64}", sha256):
        return None
    from urllib.parse import quote

    import httpx

    name = MODELSCOPE_REPOS.get(repo, repo)
    try:
        response = httpx.get(
            f"{MODELSCOPE}/api/v1/models/{name}/repo/files",
            params={"Revision": "master", "Recursive": "true"},
            timeout=15,
            follow_redirects=True,
        )
        files = response.json()["Data"]["Files"]
    except Exception:
        return None
    for entry in files:
        if entry.get("Path") == filename and entry.get("Sha256") == sha256:
            # The commit that last wrote the file, so a newer upload cannot replace it midway.
            revision = entry.get("Revision") or "master"
            return f"{MODELSCOPE}/models/{name}/resolve/{revision}/{quote(filename)}"
    return None


def hide_child_consoles() -> None:
    """On Windows, start every child process without a console window unless the caller asks
    for flags of its own. The window-less worker (pythonw) has no console to share, so each
    command a library runs (ffmpeg, nvidia-smi, cmd /c ver) flashed a black window of its own."""
    if os.name != "nt":
        return
    import subprocess

    if getattr(subprocess.Popen, "_hides_consoles", False):
        return
    start = subprocess.Popen.__init__

    def __init__(self, *args, creationflags=0, **kwargs):
        if not creationflags:
            creationflags = subprocess.CREATE_NO_WINDOW
        start(self, *args, creationflags=creationflags, **kwargs)

    subprocess.Popen.__init__ = __init__
    subprocess.Popen._hides_consoles = True


# Windows paths stop at 259 characters unless long paths are enabled for the system. Measured
# deepest files, plus a margin: under the data folder a checkpoint being published, 165
# (projects/<id>/runs/<id>/checkpoints/.ckpt-<id>.partial/irodori_lora_metadata.json); under
# the cache a speech recognition model's snapshot file, 139.
MAX_PATH = 259
DATA_DEPTH = 175
CACHE_DEPTH = 150


def long_paths_enabled() -> bool:
    if os.name != "nt":
        return True
    import winreg

    try:
        with winreg.OpenKey(
            winreg.HKEY_LOCAL_MACHINE, r"SYSTEM\CurrentControlSet\Control\FileSystem"
        ) as key:
            return bool(winreg.QueryValueEx(key, "LongPathsEnabled")[0])
    except OSError:
        return False


def paths_too_long(data_root: Path, cache: Path) -> list[Path]:
    """The folders whose path leaves too little room for the files the application writes."""
    if long_paths_enabled():
        return []
    folders = ((Path(data_root).resolve(), DATA_DEPTH), (Path(cache).resolve(), CACHE_DEPTH))
    return [folder for folder, depth in folders if len(str(folder)) + depth > MAX_PATH]


@dataclass(frozen=True)
class ModelSpec:
    """Files of one Hugging Face repository at an exact revision, with their total size."""

    repo: str
    revision: str
    files: tuple[str, ...]
    size: int


def _snapshot_of(path: Path, filename: str) -> Path:
    folder = Path(path)
    for _ in PurePosixPath(filename).parts:
        folder = folder.parent
    return folder


def cached_snapshot(spec: ModelSpec) -> Path | None:
    """The revision's folder in the cache when every file is there, else None. No network."""
    from huggingface_hub import try_to_load_from_cache

    folder = None
    for filename in spec.files:
        found = try_to_load_from_cache(
            spec.repo, filename, revision=spec.revision, cache_dir=hf_home() / "hub"
        )
        if not isinstance(found, str) or not Path(found).is_file():
            return None
        folder = _snapshot_of(Path(found), filename)
    return folder


def fetch_snapshot(spec: ModelSpec, *, download=True, cancel=None, progress=None) -> Path:
    """Download the pinned files into the cache. Partial files resume on the next call, and a
    cancel stops at the next chunk. progress(n) receives the bytes just received."""
    from huggingface_hub import hf_hub_download
    from huggingface_hub.errors import LocalEntryNotFoundError
    from tqdm.auto import tqdm

    class Meter(tqdm):
        def update(self, amount=1):
            check_cancel(cancel)
            result = super().update(amount)
            if progress and amount and self.unit == "B":
                progress(int(amount))
            return result

    folder = None
    for filename in spec.files:
        check_cancel(cancel)
        try:
            if download:
                resumable_blob(spec.repo, filename, spec.revision, cancel=cancel, progress=progress)
            local = Path(
                hf_hub_download(
                    spec.repo,
                    filename,
                    revision=spec.revision,
                    local_files_only=not download,
                    tqdm_class=Meter,
                    endpoint=download_endpoint() if download else None,
                )
            )
        except LocalEntryNotFoundError as exc:
            raise BusinessError(
                t("resources.resources_are_not_ready_choose_prepare_resources") + error_message(exc)
            ) from exc
        folder = _snapshot_of(local, filename)
    return folder


def snapshot_size(spec: ModelSpec) -> int:
    """Bytes the cached files occupy, 0 when the revision is not (fully) there."""
    folder = cached_snapshot(spec)
    if folder is None:
        return 0
    return sum((folder / name).stat().st_size for name in spec.files)


def remove_snapshot(spec: ModelSpec) -> None:
    """Delete the revision's files from the cache; blobs another revision shares are kept, and so
    is what somebody else put into its folder and what a link leads to outside the cache."""
    from huggingface_hub import scan_cache_dir

    info = scan_cache_dir(cache_dir=hf_home() / "hub")
    for repo in info.repos:
        if repo.repo_id != spec.repo or repo.repo_type != "model":
            continue
        for revision in repo.revisions:
            if revision.commit_hash != spec.revision:
                continue
            folder = revision.snapshot_path
            own = {folder / name for name in spec.files}
            foreign = [path for path in folder.rglob("*") if path.is_file() and path not in own]
            cache = repo.repo_path.resolve()
            if not foreign and all(path.resolve().is_relative_to(cache) for path in own):
                info.delete_revisions(revision.commit_hash).execute()
                continue
            shared = {
                file.blob_path
                for other in repo.revisions
                for file in other.files
                if other is not revision or file.file_path not in own
            }
            for path in own:
                if not path.parent.resolve().is_relative_to(cache):
                    continue
                blob = path.resolve()
                path.unlink(missing_ok=True)
                # Without links (Windows) the file itself was the only copy.
                if blob not in shared and blob.is_relative_to(cache):
                    blob.unlink(missing_ok=True)
            _drop_empty_folders(folder)


def _drop_empty_folders(folder: Path) -> None:
    for path in sorted(folder.rglob("*"), reverse=True):
        if path.is_dir() and not any(path.iterdir()):
            path.rmdir()
