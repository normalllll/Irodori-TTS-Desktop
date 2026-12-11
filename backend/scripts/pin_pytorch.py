"""Write irodori_tts/desktop/pytorch_wheels.json: the PyTorch wheels an installed copy
downloads on first run, for the torch and torchaudio versions of this environment.

Each wheel's SHA-256 comes from the official index page (its `#sha256=` fragment) and its size
from every site the file lists under "mirrors", which must all serve it at the same size: a
mirror is added by adding its base address there. Nothing large is downloaded.

    .venv/Scripts/python.exe -m scripts.pin_pytorch            # write the file
    .venv/Scripts/python.exe -m scripts.pin_pytorch --check    # fail if it is out of date
"""

from __future__ import annotations

import argparse
import importlib.metadata
import json
import re
import sys
from pathlib import Path
from urllib.parse import quote

REPO = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO))

from irodori_tts.desktop.pytorch_layer import PINS, parse_requirement  # noqa: E402

PACKAGES = ("torch", "torchaudio")
PYTHON_TAG = f"cp{sys.version_info.major}{sys.version_info.minor}"
PLATFORM = "win_amd64"


def installed_version() -> tuple[str, str]:
    """2.11.0 and cu128 from the environment's torch 2.11.0+cu128; torchaudio must match."""
    versions = {name: importlib.metadata.version(name) for name in PACKAGES}
    release, _, tag = versions["torch"].partition("+")
    if not tag.startswith("cu") or any(v != versions["torch"] for v in versions.values()):
        raise SystemExit(f"Needs matching CUDA builds of {', '.join(PACKAGES)}: {versions}")
    return release, tag


def cuda_of(tag: str) -> str:
    digits = tag.removeprefix("cu")
    return f"{digits[:-1]}.{digits[-1]}"


def pin(client, release: str, tag: str, mirrors: dict[str, str]) -> dict:
    wheels = []
    for name in PACKAGES:
        filename = f"{name}-{release}+{tag}-{PYTHON_TAG}-{PYTHON_TAG}-{PLATFORM}.whl"
        quoted = quote(filename)
        page = client.get(mirrors["official"] + f"{name}/")
        page.raise_for_status()
        found = re.search(re.escape(quoted) + r"#sha256=([0-9a-f]{64})", page.text)
        if not found:
            raise SystemExit(f"{filename} is not on the PyTorch index")
        sizes = {}
        for key, base in mirrors.items():
            response = client.head(base + quoted)
            if response.status_code != 200 or "content-length" not in response.headers:
                raise SystemExit(f"{key} does not serve {filename} ({response.status_code})")
            sizes[key] = int(response.headers["content-length"])
        if len(set(sizes.values())) != 1:
            raise SystemExit(f"{filename}: the sites serve different sizes {sizes}")
        wheels.append({"name": filename, "size": sizes["official"], "sha256": found.group(1)})
    return {
        "format_version": 2,
        "version": release,
        "cuda": cuda_of(tag),
        "tag": tag,
        "mirrors": mirrors,
        "wheels": wheels,
    }


def main(argv=None):
    import httpx

    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument("--check", action="store_true", help="fail if the file is out of date")
    args = parser.parse_args(argv)
    release, tag = installed_version()
    mirrors = json.loads(PINS.read_text(encoding="utf-8"))["mirrors"]
    # The bytes as stored: a compressed answer has no size, and ranges of it are not the file's.
    headers = {"Accept-Encoding": "identity"}
    with httpx.Client(follow_redirects=True, timeout=60, headers=headers) as client:
        data = pin(client, release, tag, mirrors)
    parse_requirement(data)
    text = json.dumps(data, indent=2) + "\n"
    if args.check:
        if PINS.read_text(encoding="utf-8") != text:
            raise SystemExit(f"{PINS.name} is out of date: run scripts.pin_pytorch")
        print(f"{PINS.name} is up to date")
        return 0
    PINS.write_text(text, encoding="utf-8")
    print(f"Wrote {PINS}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
