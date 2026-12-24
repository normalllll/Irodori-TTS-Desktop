"""Latents by audio content, for every recording a project has encoded: preparing the training
data again encodes only audio it has not seen.

`cache/latents/<codec>/<audio>.pt`, one folder per codec revision, since another codec encodes
the same audio differently. Both names are the first 16 characters of the revision and of the
audio's SHA-256, which keeps the paths short; `index.txt` in the folder holds the full pair of
every entry, so a name that two recordings happen to share is never taken for the wrong one."""

from __future__ import annotations

import os
import shutil
import threading
from pathlib import Path

from .storage import CACHE, identity

LATENTS = f"{CACHE}/latents"
SHORT = 16
INDEX = "index.txt"


def link(source: Path, target: Path) -> None:
    """`target` with the content of `source`: a hard link, or a copy where links fail."""
    temporary = target.with_name(f".{identity()}.tmp")
    try:
        os.link(source, temporary)
    except OSError:
        shutil.copyfile(source, temporary)
    temporary.replace(target)


class LatentCache:
    """The latents of one codec revision; used by whoever holds the project."""

    def __init__(self, root: Path, revision: str):
        self.folder = root / LATENTS / revision[:SHORT]
        self.revision = revision
        self.lock = threading.Lock()
        self.known = self._read()

    def _read(self) -> dict[str, str]:
        """{name: SHA-256} of the entries of this revision; the last line about a name holds."""
        known = {}
        try:
            lines = (self.folder / INDEX).read_text(encoding="ascii", errors="replace").split("\n")
        except OSError:
            return known
        for line in lines:
            revision, _, sha256 = line.strip().partition(" ")
            if len(sha256) == 64:
                known.pop(sha256[:SHORT], None)
                if revision == self.revision:
                    known[sha256[:SHORT]] = sha256
        return known

    def _path(self, sha256: str) -> Path:
        return self.folder / f"{sha256[:SHORT]}.pt"

    def find(self, sha256: str | None) -> Path | None:
        """The latent of the audio with this checksum, None when it is not kept."""
        if not sha256 or self.known.get(sha256[:SHORT]) != sha256:
            return None
        path = self._path(sha256)
        return path if path.is_file() else None

    def keep(self, sha256: str | None, source: Path, *, move: bool = False) -> None:
        """Keep the latent in `source` for the audio with this checksum. The entry is named in
        the index before its file is there, so a file is always the one its line describes."""
        if not sha256:
            return
        with self.lock:
            self.folder.mkdir(parents=True, exist_ok=True)
            path = self._path(sha256)
            if self.known.get(sha256[:SHORT]) != sha256:
                path.unlink(missing_ok=True)
                with (self.folder / INDEX).open("a", encoding="ascii", newline="\n") as stream:
                    stream.write(f"\n{self.revision} {sha256}\n")
                    stream.flush()
                    os.fsync(stream.fileno())
                self.known[sha256[:SHORT]] = sha256
        if move:
            source.replace(path)
        else:
            link(source, path)

    def discard(self, sha256: str) -> None:
        self._path(sha256).unlink(missing_ok=True)

    def prune(self, keep) -> None:
        """Drop the latents of audio no recording has any more, and other codecs' folders."""
        if self.folder.parent.is_dir():
            for other in self.folder.parent.iterdir():
                if other != self.folder:
                    shutil.rmtree(other, ignore_errors=True)
        if not self.folder.is_dir():
            return
        wanted = {key[:SHORT]: key for key in keep if key and self.known.get(key[:SHORT]) == key}
        for path in self.folder.iterdir():
            if path.name != INDEX and path.name not in {f"{name}.pt" for name in wanted}:
                path.unlink(missing_ok=True)
        if set(self.known) != set(wanted):
            self.known = wanted
            temporary = self.folder / f".{identity()}.tmp"
            temporary.write_text(
                "".join(f"{self.revision} {key}\n" for key in wanted.values()),
                encoding="ascii",
                newline="\n",
            )
            temporary.replace(self.folder / INDEX)
