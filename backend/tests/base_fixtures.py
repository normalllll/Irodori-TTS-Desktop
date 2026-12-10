"""Installed base models for window tests."""

from __future__ import annotations

import json
from pathlib import Path


def install_base(
    root, base_id="v4.1-small", *, name=None, architecture=None, variants=(), standard=True
):
    """Register a base in the resource folder root, as a header-only checkpoint (the pages
    read a base's architecture from its header, never its weights). Without standard, only
    the variants are installed."""
    import struct

    from irodori_tts.desktop.base_models import (
        SMALL_ARCHITECTURE,
        InstalledBase,
        catalog_base,
        save_base,
    )

    entry = catalog_base(base_id)
    architecture = dict(architecture or (entry.architecture if entry else SMALL_ARCHITECTURE))
    folder = Path(root) / "bases" / base_id
    paths = {}
    for key in ("model", *variants) if standard else variants:
        path = folder / f"{key}.safetensors"
        path.parent.mkdir(parents=True, exist_ok=True)
        header = json.dumps({"__metadata__": {"config_json": json.dumps(architecture)}}).encode()
        path.write_bytes(struct.pack("<Q", len(header)) + header)
        paths[key] = path
    base = InstalledBase(
        id=base_id,
        name=name or (entry.name if entry else base_id),
        source="catalog" if entry else "imported",
        repo=entry.repo if entry else None,
        revision="rev1" if entry and standard else None,
        checkpoint=paths.pop("model") if standard else None,
        architecture=architecture,
        variants=paths,
    )
    save_base(root, base)
    return base
