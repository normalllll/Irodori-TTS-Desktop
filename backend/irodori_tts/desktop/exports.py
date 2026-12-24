from __future__ import annotations

import importlib.metadata
import json
import os
import platform
import re
import shutil
import stat
import subprocess
import time
import zipfile
from pathlib import Path, PurePosixPath

from irodori_tts.desktop.messages import BusinessError, fmt, restore, t

from . import APP_VERSION
from .avatars import AVATAR_FILE
from .base_models import CATALOG, architecture_of_config, normalize_record
from .file_names import named_path, speech_path
from .project_upgrade import BACKUP, PLAN, upgrade_project
from .resources import RESOURCE_SPEC, hf_home
from .storage import (
    CACHE,
    LOCK,
    folder_name,
    free_folder,
    identity,
    load_project,
    lora_model_folder,
    now,
    project_lock,
    read_json,
    save_project,
    within,
    write_json,
)


def export_audio_file(source: Path, destination: Path):
    # Short: the destination may be as long as Windows allows.
    temporary = destination.with_name(f".{identity()[:8]}.tmp")
    try:
        shutil.copyfile(source, temporary)
        temporary.replace(destination)
    finally:
        temporary.unlink(missing_ok=True)


def record_path(record: dict, folder: Path, *, with_line: bool) -> Path:
    """Where a generation is exported to in folder: under the file name its batch gave it, else
    its LoRA model, the beginning of its line (with_line) and its time. Never a file that exists."""
    given = (record.get("batch") or {}).get("file_name")
    if given:
        return named_path(folder, given, ".wav")
    request = record.get("request") or {}
    model = record.get("lora_model") or ""
    if not model and not request.get("lora_adapter"):
        model = t("page_generate.base_model")
    text = request.get("text") if with_line else None
    return speech_path(folder, str(model), record.get("created"), text)


def export_records(records: list[dict], folder: Path, *, with_line: bool) -> list[Path]:
    """Copy the audio of generations into folder, oldest first and a batch in its order.
    Records without audio on disk are skipped."""
    folder.mkdir(parents=True, exist_ok=True)

    def order(record):
        batch = record.get("batch") or {}
        return str(batch.get("id") or record.get("created")), batch.get("index") or 0

    written = []
    for record in sorted(records, key=order):
        source = Path(record["audio"])
        if not source.is_file():
            continue
        destination = record_path(record, folder, with_line=with_line)
        export_audio_file(source, destination)
        written.append(destination)
    return written


def run_bases(root: Path) -> list[dict]:
    """The base records of a project's runs, each once."""
    bases = []
    for path in sorted((root / "runs").glob("*/run.json")):
        record = normalize_record((read_json(path, {}) or {}).get("base"))
        if record is not None and record not in bases:
            bases.append(record)
    return bases


# What a project package leaves out: what can be made again, and what belongs to this copy.
LEFT_BEHIND = {"temp", CACHE, LOCK, BACKUP, PLAN}


def export_project(root: Path, destination: Path):
    with project_lock(root):
        load_project(root)
        bases = run_bases(root)
        temporary = destination.with_name(f".{destination.name}.{identity()}.partial")
        try:
            with zipfile.ZipFile(temporary, "w", zipfile.ZIP_DEFLATED, allowZip64=True) as archive:
                for path in root.rglob("*"):
                    relative = path.relative_to(root)
                    within(root, relative)
                    # A package saved into the project folder must not include itself.
                    if path in {temporary, destination}:
                        continue
                    if path.is_file() and relative.parts[0] not in LEFT_BEHIND:
                        archive.write(path, relative.as_posix())
                archive.writestr(
                    "package.json",
                    json.dumps(
                        {
                            "kind": "project",
                            "format_version": 1,
                            "base": bases,
                            "created": now(),
                        },
                        ensure_ascii=False,
                    ),
                )
            temporary.replace(destination)
        finally:
            temporary.unlink(missing_ok=True)


def import_project(archive_path: Path, parent: Path, *, taken_projects=(), taken_runs=()):
    """Unpack a project package into a new folder under parent. A package whose project or
    run IDs are already in use here (a backup imported next to its original) gets new IDs,
    so the copy never replaces the original's registration or LoRA models. The folder is named
    after the project."""
    if not zipfile.is_zipfile(archive_path):
        raise BusinessError(t("exports.not_a_project_package"))
    with zipfile.ZipFile(archive_path) as archive:
        names = archive.namelist()
        if "package.json" not in names or "project.json" not in names:
            raise BusinessError(
                t("exports.is_a_lora_package")
                if _adapter_folders(names)
                else t("exports.not_a_project_package")
            )
        try:
            name = json.loads(archive.read("project.json")).get("name")
        except (KeyError, ValueError, AttributeError):
            name = None
    parent.mkdir(parents=True, exist_ok=True)
    root = free_folder(parent, folder_name(name or archive_path.stem))
    root.mkdir()
    try:
        with zipfile.ZipFile(archive_path) as archive:
            package = json.loads(archive.read("package.json"))
            if package["kind"] != "project" or package["format_version"] != 1:
                raise BusinessError(t("exports.unsupported_project_package_format"))
            for info in archive.infolist():
                target = within(root, info.filename)
                if stat.S_ISLNK(info.external_attr >> 16):
                    raise BusinessError(t("exports.project_package_contains_symbolic_links"))
                if info.is_dir():
                    target.mkdir(parents=True, exist_ok=True)
                else:
                    target.parent.mkdir(parents=True, exist_ok=True)
                    with archive.open(info) as source, target.open("wb") as destination:
                        shutil.copyfileobj(source, destination)
        # A package of an earlier version holds the folders of that version.
        upgrade_project(root)
        project = load_project(root)
        if project["id"] in set(taken_projects):
            project["id"] = identity()
            save_project(root, project)
        taken_runs = set(taken_runs)
        for record in sorted((root / "runs").glob("*/run.json")):
            run = read_json(record)
            if run.get("id") in taken_runs:
                renumber_run(root, record.parent, run)
        return root
    except BaseException:
        shutil.rmtree(root)
        raise


def renumber_run(root: Path, run_root: Path, run: dict) -> Path:
    """Give an imported run a new ID; its folder keeps its name."""
    run["id"] = identity()
    write_json(run_root / "run.json", run)
    return run_root


def resolved_base(run: dict) -> dict:
    """The run's base record with its architecture, which a LoRA model needs to find its base."""
    base = normalize_record(run.get("base"))
    if base is None or not base.get("architecture"):
        raise BusinessError(t("exports.unable_to_resolve_the_base_model"))
    return base


def export_lora_model(
    root: Path,
    run: dict,
    destination: Path,
    folder: Path | None = None,
    avatar: Path | None = None,
):
    """Package a LoRA model. folder is where the model keeps its inference settings; a training
    run keeps them in its run folder, two levels above the checkpoint. avatar is the folder
    holding the model's picture, if it has one."""
    with project_lock(root):
        checkpoint = within(root, run["checkpoint"])
        base = resolved_base(run)
        temporary = destination.with_name(f".{destination.name}.{identity()}.partial")
        try:
            with zipfile.ZipFile(temporary, "w", zipfile.ZIP_DEFLATED) as archive:
                for name in (
                    "adapter_config.json",
                    "adapter_model.safetensors",
                    "adapter_model.bin",
                    "config.json",
                    "irodori_lora_metadata.json",
                ):
                    path = checkpoint / name
                    if path.is_file():
                        if name == "irodori_lora_metadata.json":
                            archive.writestr(name, json.dumps({"base_resource": base}))
                        else:
                            archive.write(path, name)
                # The inference settings tuned for this model travel with it; reference
                # recordings are files of this computer and stay behind.
                settings = (folder or checkpoint.parents[1]) / "inference_settings.json"
                if settings.is_file():
                    values = read_json(settings)
                    if isinstance(values, dict):
                        values.pop("references", None)
                        archive.writestr(
                            "inference_settings.json", json.dumps(values, ensure_ascii=False)
                        )
                picture = avatar / AVATAR_FILE if avatar else None
                if picture and picture.is_file():
                    archive.write(picture, AVATAR_FILE)
                archive.writestr(
                    "lora_model.json",
                    json.dumps(
                        {
                            "format_version": 1,
                            "name": run["name"],
                            "base": base,
                            **({"step": run["step"]} if run.get("step") is not None else {}),
                        },
                        ensure_ascii=False,
                    ),
                )
            temporary.replace(destination)
        finally:
            temporary.unlink(missing_ok=True)


# ----- LoRA model import -----
#
# A LoRA model arrives as this application's package (a flat zip with lora_model.json) or as what the
# upstream trainer saves: a checkpoint folder (adapter_config.json, adapter weights, config.json,
# trainer_state.pt), usually shared zipped, 7z'd or rar'd under a folder or two, beside READMEs
# and other files. Every folder holding an adapter is a candidate; only the files inference
# needs are taken, and anything else in the package is left behind.

ADAPTER_WEIGHTS = ("adapter_model.safetensors", "adapter_model.bin")
# What a LoRA model keeps besides the adapter, when the package has it.
LORA_MODEL_EXTRAS = ("config.json", "inference_settings.json")


class _Package:
    """The files of a LoRA model package, by their path inside it (posix): a folder, a zip, or
    anything 7-Zip opens (7z, rar)."""

    def __init__(self, source: Path, stage: Path | None = None):
        self.source, self.stage = source, stage
        if source.is_dir():
            self.kind = "folder"
            self.names = [
                path.relative_to(source).as_posix() for path in source.rglob("*") if path.is_file()
            ]
        elif zipfile.is_zipfile(source):
            self.kind = "zip"
            with zipfile.ZipFile(source) as archive:
                self.names = [info.filename for info in archive.infolist() if not info.is_dir()]
        else:
            self.kind = "7z"
            self.names = [
                name for name, _size in _seven_zip_listing(source) if not name.endswith("/")
            ]
        self.names = [name.replace("\\", "/") for name in self.names]

    def copy_tree(self, names: list[str], destination: Path):
        """Copy these files into destination at their paths inside the package."""
        if self.kind == "7z":
            _seven_zip_extract(self.source, names, destination)
            return
        for name in names:
            target = within(destination, name)
            target.parent.mkdir(parents=True, exist_ok=True)
            self.copy([name], target.parent)

    def copy(self, names: list[str], destination: Path):
        """Copy these files into destination, by their own names (no folders)."""
        destination.mkdir(parents=True, exist_ok=True)
        if self.kind == "folder":
            for name in names:
                shutil.copyfile(within(self.source, name), destination / Path(name).name)
        elif self.kind == "zip":
            with zipfile.ZipFile(self.source) as archive:
                for name in names:
                    with (
                        archive.open(name) as stream,
                        (destination / Path(name).name).open("wb") as out,
                    ):
                        shutil.copyfileobj(stream, out)
        else:
            unpacked = self.stage / "unpacked"
            _seven_zip_extract(self.source, names, unpacked)
            for name in names:
                within(unpacked, name).replace(destination / Path(name).name)


def _seven_zip_run(source: Path, arguments: list[str], names: tuple[str, ...] = ()) -> str:
    from .model_files import NO_WINDOW, seven_zip

    program = seven_zip()
    if program is None:
        raise BusinessError(t("models.import_needs_7zip"))
    result = subprocess.run(
        [program, *arguments, "-sccUTF-8", "--", str(source), *names],
        capture_output=True,
        creationflags=NO_WINDOW,
    )
    if result.returncode:
        lines = [
            line.strip()
            for line in result.stderr.decode("utf-8", "replace").splitlines()
            if line.strip()
        ]
        raise BusinessError(
            t(
                "exports.package_unreadable",
                name=fmt(source.name, "", -1),
                reason=fmt(lines[-1] if lines else "", "", -1),
            )
        )
    return result.stdout.decode("utf-8", "replace").replace("\r\n", "\n")


def _seven_zip_listing(source: Path) -> list[tuple[str, int]]:
    entries = []
    for block in _seven_zip_run(source, ["l", "-slt", "-ba"]).split("\n\n"):
        fields = dict(line.split(" = ", 1) for line in block.splitlines() if " = " in line)
        if "Path" in fields and fields.get("Folder") != "+":
            entries.append((fields["Path"], int(fields.get("Size") or 0)))
    return entries


def _seven_zip_extract(source: Path, names: list[str], destination: Path):
    # -spd: the names are paths, not wildcards (a LoRA model folder may be called "[v2]").
    _seven_zip_run(source, ["x", "-y", "-bd", "-spd", f"-o{destination}"], tuple(names))


def _adapter_folders(names: list[str]) -> list[str]:
    """The folders of the package that hold an adapter ("" for its top)."""
    present = set(names)
    folders = []
    for name in names:
        path = PurePosixPath(name)
        if path.name != "adapter_config.json":
            continue
        folder = "" if str(path.parent) == "." else str(path.parent)
        if any(_inside(folder, weights) in present for weights in ADAPTER_WEIGHTS):
            folders.append(folder)
    return sorted(set(folders))


def _inside(folder: str, name: str) -> str:
    return f"{folder}/{name}" if folder else name


def _package_source(source: Path) -> Path:
    # The import dialog also accepts an adapter_config.json: its folder is the LoRA model.
    if source.name == "adapter_config.json":
        return source.parent
    if source.suffix.lower() == ".json":
        raise BusinessError(t("exports.no_lora_adapter_in_package", name=fmt(source.name, "", -1)))
    return source


def lora_model_candidates(source: Path, parent: Path, bases=()) -> list[dict]:
    """The adapters of a LoRA model package: {"folder", "name", "problem"} for each folder holding
    one, problem being why it cannot be used here (None when it can). The user chooses between
    the usable ones when there are several (several checkpoints, or several sizes of a LoRA model);
    the metadata of each is read, its weights are not."""
    source = _package_source(source)
    parent.mkdir(parents=True, exist_ok=True)
    stage = within(parent, f".import-{identity()}.partial")
    stage.mkdir()
    try:
        package = _Package(source, stage)
        folders = _package_folders(package, source)
        present = set(package.names)
        metadata = ("lora_model.json", "config.json", "base_model.json")
        package.copy_tree(
            [_inside(f, n) for f in folders for n in metadata if _inside(f, n) in present],
            stage / "meta",
        )
        return [
            {
                "folder": folder,
                "name": _lora_model_name(source, folder, len(folders) > 1),
                "problem": _incompatibility(
                    within(stage / "meta", folder or "."), bases, final=False
                ),
            }
            for folder in folders
        ]
    finally:
        shutil.rmtree(stage, ignore_errors=True)


def _package_folders(package: _Package, source: Path) -> list[str]:
    # A project holds adapters too, among its runs.
    if "project.json" in package.names:
        raise BusinessError(t("exports.is_a_project_package"))
    folders = _adapter_folders(package.names)
    if not folders:
        raise BusinessError(t("exports.no_lora_adapter_in_package", name=fmt(source.name, "", -1)))
    return folders


def _incompatibility(folder: Path, bases, *, final: bool):
    """Why the adapter whose files are in folder cannot be imported, or None. A LoRA model is kept
    when its architecture is known, even when no installed base has it yet: Generate then
    names the base to download or import. Without the weights at hand (final=False) an
    adapter nothing describes passes."""
    if final and _lora_base(folder, bases) is None:
        return t("exports.lora_base_model_unknown")
    return None


def _meaningful(name: str) -> bool:
    return bool(name) and not re.match(r"checkpoint|final$|best", name, re.IGNORECASE)


def _lora_model_name(source: Path, folder: str, several: bool) -> str:
    """A name for a package that carries none: the package's, or the folder above a generic
    "checkpoint_final"; with several adapters, the part of the path telling them apart."""
    name = source.stem if source.is_file() else source.name
    if not _meaningful(name):
        name = next((parent.name for parent in source.parents if _meaningful(parent.name)), name)
    if several:
        part = next((p for p in reversed(PurePosixPath(folder).parts) if _meaningful(p)), None)
        if part and part != name:
            return f"{name} {part}"
    return name


def adapter_architecture(folder: Path, bases=()) -> dict | None:
    """The architecture of the base the adapter in folder was trained on, from its own files
    (lora_model.json, the trainer's config.json, else its tensor shapes); None when they do not
    tell. Only metadata and the safetensors header are read."""
    record = _lora_base(Path(folder), bases) if Path(folder).is_dir() else None
    return record["architecture"] if record else None


def _lora_base(folder: Path, bases) -> dict | None:
    """The base record of the adapter in folder, or None when nothing tells its architecture.
    This application's packages record their base; the trainer's config.json records the
    model; failing both, the adapter's tensor shapes identify a known base by width and depth.
    """
    lora_model = (
        read_json(folder / "lora_model.json") if (folder / "lora_model.json").is_file() else None
    )
    if isinstance(lora_model, dict):
        record = normalize_record(lora_model.get("base"))
        if record is not None and architecture_of_config(record.get("architecture")):
            return record
    config = read_json(folder / "config.json") if (folder / "config.json").is_file() else None
    model = config.get("model") if isinstance(config, dict) else None
    architecture = architecture_of_config(model) if isinstance(model, dict) else None
    weights = folder / "adapter_model.safetensors"
    if architecture is None and weights.is_file():
        found = _safetensors_blocks(weights)
        known = [entry.architecture for entry in CATALOG] + [b.architecture for b in bases]
        shaped = [
            candidate
            for candidate in known
            if found
            and candidate["model_dim"] == found["model_dim"]
            and candidate["num_layers"] == found["num_layers"]
        ]
        if shaped and all(candidate == shaped[0] for candidate in shaped):
            architecture = shaped[0]
    if architecture is None:
        return None
    entry = next((entry for entry in CATALOG if entry.architecture == architecture), None)
    # Who trained it and on which commit is not known: the record names only the shape (and
    # the catalog base of that shape, for the download hint).
    return {
        "id": entry.id if entry else None,
        "name": entry.name if entry else None,
        "repo": entry.repo if entry else None,
        "revision": None,
        "architecture": architecture,
    }


def _safetensors_blocks(path: Path) -> dict | None:
    """The width and depth of the diffusion blocks an adapter adapts, from its header."""
    try:
        with path.open("rb") as stream:
            size = int.from_bytes(stream.read(8), "little")
            if not 0 < size < 64 * 1024**2:
                return None
            header = json.loads(stream.read(size))
    except (OSError, ValueError):
        return None
    widths, layers = set(), set()
    for key, info in header.items():
        match = re.search(r"(?:^|\.)blocks\.(\d+)\.attention\.(?:wq|wk|wv)\.lora_A\.", key)
        if match and isinstance(info, dict) and len(info.get("shape", ())) == 2:
            layers.add(int(match[1]))
            widths.add(info["shape"][1])
    # Separate voice and style projections mark the generation of the catalog's models; an
    # adapter without them was trained on something else of the same width and depth.
    if not widths or not any(
        re.search(r"\.attention\.w[kv]_(?:voice|style)\.lora_A\.", key) for key in header
    ):
        return None
    return {"model_dim": max(widths), "num_layers": max(layers) + 1}


def import_lora_model(source: Path, parent: Path, folder: str | None = None, bases=()):
    """Import a LoRA model from a package; folder is the one of lora_model_candidates to take, needed
    when the package holds several adapters. bases are the installed bases, which also
    identify an adapter by its shape."""
    source = _package_source(source)
    parent.mkdir(parents=True, exist_ok=True)
    stage = within(parent, f".import-{identity()}.partial")
    stage.mkdir()
    try:
        package = _Package(source, stage)
        folders = _package_folders(package, source)
        if folder is None:
            if len(folders) > 1:
                raise BusinessError(t("exports.choose_one_lora_model_in_package"))
            folder = folders[0]
        if folder not in folders:
            raise BusinessError(
                t("exports.no_lora_adapter_in_package", name=fmt(source.name, "", -1))
            )
        present = set(package.names)
        weights = next(w for w in ADAPTER_WEIGHTS if _inside(folder, w) in present)
        wanted = [
            "adapter_config.json",
            weights,
            *LORA_MODEL_EXTRAS,
            "lora_model.json",
            "base_model.json",
            AVATAR_FILE,
        ]
        lora_model_root = stage / "lora_model"
        taken = [_inside(folder, name) for name in wanted if _inside(folder, name) in present]
        package.copy(taken, lora_model_root)

        base = _lora_base(lora_model_root, bases)
        if base is None:
            raise BusinessError(t("exports.lora_base_model_unknown"))
        lora_model = (
            read_json(lora_model_root / "lora_model.json")
            if (lora_model_root / "lora_model.json").is_file()
            else None
        )
        if not isinstance(lora_model, dict):
            lora_model = {
                "format_version": 1,
                "name": _lora_model_name(source, folder, len(folders) > 1),
            }
            match = re.search(r"checkpoint_(?:best_val_loss_)?(\d+)", folder)
            if match:
                lora_model["step"] = int(match[1])
        lora_model["base"] = base
        (lora_model_root / "base_model.json").unlink(missing_ok=True)
        root = lora_model_folder(parent, lora_model.get("name") or source.stem)
        # It is known by its folder, whatever ID it had where it came from.
        lora_model["id"] = root.name
        lora_model.setdefault("created", now())
        lora_model["registered"] = True
        write_json(lora_model_root / "lora_model.json", lora_model)
        # The trainer's metadata names a base checkpoint by a path of its own computer.
        write_json(
            lora_model_root / "irodori_lora_metadata.json",
            {"base_resource": base},
        )
        lora_model_root.replace(root)
        return root
    finally:
        shutil.rmtree(stage, ignore_errors=True)


def register_checkpoint_lora_model(
    root: Path, run: dict, checkpoint: Path, parent: Path, name: str
):
    """Keep an inference-only snapshot independently of trainer checkpoint retention."""
    with project_lock(root):
        from .training import complete_checkpoint

        relative = checkpoint.relative_to(root)
        within(root, relative)
        if not name.strip() or not complete_checkpoint(checkpoint):
            raise BusinessError(t("exports.select_a_complete_checkpoint_and_enter_a"))
        base = normalize_record(run.get("base"))
        if base is None or not base.get("architecture"):
            raise BusinessError(t("exports.unable_to_resolve_the_checkpoint_base_model"))
        parent.mkdir(parents=True, exist_ok=True)
        lora_model_id = lora_model_folder(parent, name.strip()).name
        stage = within(parent, f".{lora_model_id}.partial")
        stage.mkdir()
        marker = read_json(checkpoint / "complete.json")
        step = marker.get("step")
        if step is None:
            match = re.search(r"checkpoint_(?:best_val_loss_)?(\d+)", checkpoint.name)
            step = int(match[1]) if match else run["step"]
        try:
            for filename in (
                "adapter_config.json",
                "adapter_model.safetensors",
                "adapter_model.bin",
                "config.json",
            ):
                source = within(root, relative / filename)
                if source.is_file():
                    shutil.copyfile(source, stage / filename)
            # The saved model keeps the project's picture as its own.
            if (root / AVATAR_FILE).is_file():
                shutil.copyfile(root / AVATAR_FILE, stage / AVATAR_FILE)
            write_json(stage / "irodori_lora_metadata.json", {"base_resource": base})
            write_json(
                stage / "lora_model.json",
                {
                    "format_version": 1,
                    "id": lora_model_id,
                    "name": name.strip(),
                    "base": base,
                    "step": step,
                    "created": now(),
                    "registered": True,
                    "project_name": load_project(root)["name"],
                    "source_run_id": run["id"],
                    "source_checkpoint": relative.as_posix(),
                },
            )
            destination = parent / lora_model_id
            stage.replace(destination)
            return destination
        finally:
            if stage.exists():
                shutil.rmtree(stage)


def redact(value):
    if isinstance(value, dict):
        return {
            key: (
                "[REDACTED]"
                if re.search(
                    r"token|password|secret|proxy|caption|text|request|source|audio", key, re.I
                )
                else redact(item)
            )
            for key, item in value.items()
        }
    if isinstance(value, list):
        return [redact(item) for item in value]
    if isinstance(value, str):
        value = re.sub(r"(?i)(https?://)[^/@\s]+:[^/@\s]+@", r"\1[REDACTED]@", value)
        value = re.sub(r"\bhf_[a-zA-Z0-9]+\b", "[REDACTED]", value)
        value = re.sub(
            r"(?i)(bearer\s+|token[=: ]+|password[=: ]+)[^\s,;]+", r"\1[REDACTED]", value
        )
        return value
    return value


def cuda_of(torch_version):
    """The CUDA version a PyTorch wheel was built for, from its local tag (2.7.1+cu128)."""
    tag = str(torch_version).partition("+cu")[2]
    return f"{tag[:-1]}.{tag[-1]}" if tag.isdigit() and len(tag) > 1 else None


def cpu_name():
    try:
        import winreg

        with winreg.OpenKey(
            winreg.HKEY_LOCAL_MACHINE, r"HARDWARE\DESCRIPTION\System\CentralProcessor\0"
        ) as key:
            return winreg.QueryValueEx(key, "ProcessorNameString")[0].strip()
    except (ImportError, OSError):
        return platform.processor()


def system_name():
    if platform.system() == "Windows":
        build = int(platform.version().rpartition(".")[2] or 0)
        return "Windows 11" if build >= 22000 else f"Windows {platform.release()}"
    return f"{platform.system()} {platform.release()}"


def device_report(*, timeout=15):
    """What the app runs on: GPU and driver from nvidia-smi, versions, system. Never raises, and
    never imports torch (the GUI process does not carry it)."""
    report = {
        "gpu": None,
        "gpu_error": None,
        "torch": None,
        "python": platform.python_version(),
        "system": system_name(),
        "cpu": cpu_name(),
        "memory": None,
    }
    try:
        report["torch"] = importlib.metadata.version("torch")
    except importlib.metadata.PackageNotFoundError:
        # A compute environment installed after this process started is not on its path.
        from .pytorch_layer import installed_version

        report["torch"] = installed_version()
    try:
        import psutil

        report["memory"] = psutil.virtual_memory().total
    except ImportError:
        pass
    fields = "name,driver_version,memory.total,memory.used"
    try:
        for query in (fields + ",compute_cap", fields):
            probe = subprocess.run(
                ["nvidia-smi", f"--query-gpu={query}", "--format=csv,noheader,nounits"],
                capture_output=True,
                text=True,
                timeout=timeout,
                creationflags=subprocess.CREATE_NO_WINDOW if os.name == "nt" else 0,
            )
            if probe.returncode == 0 and probe.stdout.strip():
                parts = [part.strip() for part in probe.stdout.splitlines()[0].split(",")]
                parts += [""] * (5 - len(parts))
                # Some cards answer "[N/A]" for a field they do not report.
                total = probe_number(parts[2])
                if total is None:
                    continue
                cap = probe_number(parts[4])
                report["gpu"] = {
                    "name": parts[0],
                    "driver": parts[1],
                    "total_mib": int(total),
                    "used_mib": int(probe_number(parts[3]) or 0),
                    "compute_cap": cap,
                }
                break
        else:
            report["gpu_error"] = t(
                "page_settings.gpu_driver_unavailable_install_a_compatible_nvidia"
            )
    except (OSError, subprocess.TimeoutExpired, ValueError):
        report["gpu_error"] = t("page_settings.nvidia_driver_diagnostic_tool_not_found_check")
    return report


def probe_number(text: str) -> float | None:
    try:
        return float(text)
    except ValueError:
        return None


def environment_report():
    packages = {dist.metadata["Name"]: dist.version for dist in importlib.metadata.distributions()}
    return {
        "app_version": APP_VERSION,
        "python": platform.python_version(),
        "system": platform.platform(),
        "packages": packages,
        "resources": RESOURCE_SPEC,
    }


# The end of each text log that goes into a diagnostics bundle, and how much of the newest
# crash dumps; older dumps are left out.
LOG_TAIL_BYTES = 4 * 1024**2
DUMP_BUDGET_BYTES = 256 * 1024**2
CRASH_LOGS = ("crash-*.log", "panic-*.log", "webview-crash-*.log")
APP_LOGS = ("app.log", "client-errors.log")


def _log_tail(path: Path) -> str:
    with path.open("rb") as stream:
        size = path.stat().st_size
        stream.seek(max(0, size - LOG_TAIL_BYTES))
        return stream.read().decode("utf-8", errors="replace")


def _add_crash_evidence(archive: zipfile.ZipFile, logs: Path, include_logs: bool) -> None:
    """Crash logs and native dumps always; the app's running logs only with include_logs."""
    if not logs.is_dir():
        return
    patterns = CRASH_LOGS + (APP_LOGS if include_logs else ())
    for pattern in patterns:
        for path in sorted(logs.glob(pattern)):
            try:
                archive.writestr(f"app-logs/{path.name}", redact(_log_tail(path)))
            except OSError:
                continue
    budget = DUMP_BUDGET_BYTES
    dumps = sorted(
        (logs / "dumps").glob("*.dmp"), key=lambda path: path.stat().st_mtime, reverse=True
    )
    for path in dumps:
        try:
            size = path.stat().st_size
            if size > budget:
                continue
            archive.write(path, f"app-logs/dumps/{path.name}")
            budget -= size
        except OSError:
            continue


def snapshot_bytes(path: Path, attempts: int = 20, delay: float = 0.05) -> bytes | None:
    """A file's bytes, read in one go and let go of at once: the task manager replaces its
    records in place, which Windows refuses while another handle has the file open. The
    replace itself can make the open fail for a moment, so it is tried again."""
    for attempt in range(attempts):
        try:
            return path.read_bytes()
        except PermissionError:
            if attempt + 1 < attempts:
                time.sleep(delay)
        except OSError:
            return None
    return None


def export_diagnostics(store, destination: Path, *, include_logs=False):
    # No recordings, transcripts, weights or raw request files are included.
    with zipfile.ZipFile(destination, "w", zipfile.ZIP_DEFLATED) as archive:
        _add_crash_evidence(archive, store.root / "logs", include_logs)
        archive.writestr(
            "environment.json", json.dumps(environment_report(), ensure_ascii=False, indent=2)
        )
        for path in (store.root / "tasks").glob("*/task.json"):
            raw = snapshot_bytes(path)
            if raw is None:
                continue
            try:
                task = redact(restore(json.loads(raw)))
            except ValueError:
                continue
            archive.writestr(
                f"tasks/{path.parent.name}.json", json.dumps(task, ensure_ascii=False, indent=2)
            )
            if include_logs and (path.parent / "worker.log").exists():
                text = _log_tail(path.parent / "worker.log")
                archive.writestr(f"logs/{path.parent.name}.log", redact(text))


def storage_entries(store):
    entries = []
    cache = hf_home() / "hub"
    if cache.exists():
        for path in cache.glob("models--*/blobs/*.incomplete"):
            within(cache, path.relative_to(cache))
            entries.append(
                {
                    "id": str(path),
                    "path": str(path),
                    "kind_id": "partial_downloads",
                    "kind": t("exports.partial_downloads"),
                    "project": t("exports.model_resources"),
                    "bytes": path.stat().st_size,
                    "root": str(cache),
                    "relative": path.relative_to(cache).as_posix(),
                }
            )
    for root, project in store.projects():
        for directory in (root / "temp").glob("*"):
            entries.append(
                {
                    "id": str(directory),
                    "path": str(directory),
                    "kind_id": "temporary_files",
                    "kind": t("exports.application_temporary_files"),
                    "project": project["name"],
                    "bytes": sum(p.stat().st_size for p in directory.rglob("*") if p.is_file()),
                    "root": str(root),
                    "relative": directory.relative_to(root).as_posix(),
                }
            )
        for path in (root / "runs").glob("*/checkpoints/*"):
            if path.is_dir():
                run = read_json(path.parent.parent / "run.json", {})
                referenced = run.get("checkpoint") == path.relative_to(root).as_posix()
                if run.get("checkpoint"):
                    current = Path(run["checkpoint"])
                    referenced = referenced or path.relative_to(root) == current.with_name(
                        f".{current.name}.previous"
                    )
                entries.append(
                    {
                        "id": str(path),
                        "path": str(path),
                        "kind_id": "current_checkpoint" if referenced else "historical_checkpoints",
                        "kind": t("exports.current_recovery_checkpoint")
                        if referenced
                        else t("exports.historical_checkpoints"),
                        "project": project["name"],
                        "bytes": sum(p.stat().st_size for p in path.rglob("*") if p.is_file()),
                        "root": str(root),
                        "relative": path.relative_to(root).as_posix(),
                        "referenced": referenced,
                    }
                )
    return entries
