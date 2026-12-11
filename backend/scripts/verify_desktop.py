"""Check an installed copy (or a build's stage) against the manifest the build wrote, without
starting the app or using the GPU.

    .venv/Scripts/python.exe -m scripts.verify_desktop --package "<installed folder>"

Every file the build staged must be present with its size and SHA-256; the user's data and
downloads are not part of the manifest.
"""

from __future__ import annotations

import argparse
import json
from pathlib import Path

from irodori_tts.desktop.storage import digest, now, read_json, write_json
from irodori_tts.upstream import UPSTREAM_COMMIT
from scripts.build_desktop import DEFAULT_STAGE, MANIFEST, REPO


def verify(root: Path) -> dict:
    root = root.resolve()
    manifest = read_json(root / MANIFEST)
    failures = []
    if manifest.get("upstream", {}).get("commit") != UPSTREAM_COMMIT:
        failures.append({"path": MANIFEST, "reason": "wrong fork commit"})
    total = 0
    for relative, expected in manifest["files"].items():
        path = (root / relative).resolve()
        if not path.is_relative_to(root):
            failures.append({"path": relative, "reason": "outside the package"})
        elif not path.is_file():
            failures.append({"path": relative, "reason": "missing"})
        elif path.stat().st_size != expected["size"] or digest(path) != expected["sha256"]:
            failures.append({"path": relative, "reason": "size or SHA-256 mismatch"})
        total += expected["size"]
    return {
        "created": now(),
        "package": str(root),
        "files_checked": len(manifest["files"]),
        "total_bytes": total,
        "upstream": manifest.get("upstream"),
        "desktop": manifest.get("desktop"),
        "failures": failures,
        "passed": not failures,
    }


def main(argv=None):
    parser = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    parser.add_argument(
        "--package",
        type=Path,
        default=DEFAULT_STAGE,
        help="the installed folder (default: the build's stage)",
    )
    parser.add_argument(
        "--output", type=Path, default=REPO / "outputs/desktop-checks/package-verification.json"
    )
    args = parser.parse_args(argv)
    report = verify(args.package)
    write_json(args.output, report)
    print(json.dumps(report, ensure_ascii=False, indent=2))
    return 0 if report["passed"] else 1


if __name__ == "__main__":
    raise SystemExit(main())
