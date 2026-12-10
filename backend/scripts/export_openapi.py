"""Write the backend's OpenAPI description: python -m scripts.export_openapi [destination]

Without a destination it goes to stdout. The frontend generates its API types from it."""

from __future__ import annotations

import argparse
import json
import sys
import tempfile
from pathlib import Path


def openapi() -> dict:
    from irodori_tts.server.app import create_app
    from irodori_tts.server.state import ServerState

    with tempfile.TemporaryDirectory() as folder:
        return create_app(ServerState(Path(folder)), "schema").openapi()


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("destination", nargs="?", type=Path)
    args = parser.parse_args(argv)
    text = json.dumps(openapi(), ensure_ascii=False, indent=2) + "\n"
    if args.destination:
        args.destination.parent.mkdir(parents=True, exist_ok=True)
        args.destination.write_text(text, encoding="utf-8", newline="\n")
    else:
        sys.stdout.reconfigure(encoding="utf-8")
        sys.stdout.write(text)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
