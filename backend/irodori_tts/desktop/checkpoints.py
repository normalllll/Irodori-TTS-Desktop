"""The checkpoints of a training run as the Training page lists them, with their samples."""

from __future__ import annotations

from pathlib import Path

from .storage import read_json
from .training import complete_checkpoint


def samples_by_checkpoint(run_root: Path) -> tuple[dict[str, Path], dict[str, str]]:
    """({checkpoint: sample audio}, {checkpoint: the sample's text})."""
    found, texts = {}, {}
    for path in (run_root / "samples").glob("*/generation.json"):
        record = read_json(path) or {}
        request = record.get("request", {})
        adapter = request.get("lora_adapter")
        # Records may name their audio relative to their own folder.
        audio = path.parent / record["audio"] if record.get("audio") else None
        if adapter and audio is not None and audio.is_file():
            found[str(Path(adapter))] = audio
            texts[str(Path(adapter))] = str(request.get("text", ""))
    return found, texts


def one_per_step(entries, samples):
    """One row per step. When the last step falls on a save point the trainer writes the
    same weights twice (checkpoint_0001000 and checkpoint_final); the row keeps the copy that
    has a sample, else the final one, which the run itself points at."""
    chosen = {}
    for step, path in entries:
        if step < 0:
            chosen[(step, path.name)] = (step, path)
            continue
        kept = chosen.get(step)
        better = str(path) in samples or (
            kept is not None and str(kept[1]) not in samples and path.name == "checkpoint_final"
        )
        if kept is None or better:
            chosen[step] = (step, path)
    return [entry for entry in entries if entry in chosen.values()]


def run_checkpoints(run_root: Path) -> list[dict]:
    """The complete checkpoints of a run, newest step first, each with its sample. A sample's
    own copy of a checkpoint that retention removed stays listed, so it can be heard and
    registered; atomic-save backups are left out."""
    samples, texts = samples_by_checkpoint(run_root)
    entries = []
    for path in (run_root / "checkpoints").glob("*"):
        if not path.name.startswith(".") and path.is_dir() and complete_checkpoint(path):
            step = (read_json(path / "complete.json") or {}).get("step")
            entries.append((step if step is not None else -1, path))
    seen = {str(path) for _step, path in entries}
    sources = {}
    for record_path in (run_root / "samples").glob("*/generation.json"):
        record = read_json(record_path) or {}
        source = record.get("request", {}).get("lora_adapter")
        snapshot = record.get("checkpoint_snapshot")
        if source in seen or not snapshot or source not in samples:
            continue
        path = record_path.parent / snapshot
        if complete_checkpoint(path):
            step = (read_json(path / "complete.json") or {}).get("step")
            entries.append((step if step is not None else -1, path))
            samples[str(path)] = samples[source]
            texts[str(path)] = texts.get(source, "")
            sources[str(path)] = source
            seen.add(source)
    entries.sort(key=lambda entry: (entry[0], entry[1].name), reverse=True)
    # A checkpoint without a recorded step has no place on the curve.
    entries = [entry for entry in one_per_step(entries, samples) if entry[0] >= 0]
    return [
        {
            "step": step,
            "path": str(path),
            "name": path.name,
            "resumable": complete_checkpoint(path, require_trainer=True),
            "sample": str(samples[str(path)]) if str(path) in samples else None,
            "sample_text": texts.get(str(path)),
            "source": sources.get(str(path)),
        }
        for step, path in entries
    ]
