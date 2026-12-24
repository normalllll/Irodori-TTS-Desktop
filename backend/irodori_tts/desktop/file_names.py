"""File names made from what people write: a model's name, a line of speech, the name of a
recording somewhere else. Every name given here is one Windows accepts."""

from __future__ import annotations

import unicodedata
from datetime import datetime
from pathlib import Path

import regex

from irodori_tts.text_normalization import strip_annotation_tags

# Names Windows keeps for devices, whatever the extension.
DEVICES = {"con", "prn", "aux", "nul", "conin$", "conout$"}
DEVICES |= {f"{port}{n}" for port in ("com", "lpt") for n in "123456789¹²³"}
FORBIDDEN = regex.compile(r'[<>:"/\\|?*]')
# Marks that change only the direction or the spacing of text, never seen in a file list.
INVISIBLE = regex.compile("[\u00ad\u061c\u200b\u200e\u200f\u202a-\u202e\u2060-\u2069\ufeff]")
CHARACTER = regex.compile(r"\X")
BREAKS = "。、！？"

AUDIO_SUFFIXES = {".wav", ".flac", ".ogg", ".mp3", ".aiff", ".aif"}

MODEL_LIMIT = 20
LINE_LIMIT = 20
RECORDING_LIMIT = 60
# The longest path Windows opens without the long path setting, and the longest file name.
PATH_LIMIT = 259
NAME_LIMIT = 255


def characters(text: str) -> list[str]:
    """text as a reader counts it: a letter with its marks, or an emoji of several parts, is
    one."""
    return CHARACTER.findall(text)


def _tidy(text: str) -> str:
    return text.strip().rstrip(" .\u3000").strip()


def clean_name(text, limit: int) -> str:
    """text without what a file name cannot hold, at most limit characters; may be empty."""
    text = INVISIBLE.sub("", str(text or ""))
    text = "".join(
        " " if char.isspace() else "" if unicodedata.category(char) in {"Cc", "Cs"} else char
        for char in text
    )
    text = " ".join(FORBIDDEN.sub("", text).split())
    return _tidy("".join(characters(_tidy(text))[:limit]))


def safe_stem(stem: str) -> str:
    """stem, moved out of the way of the names Windows keeps for devices."""
    return f"_{stem}" if stem.split(".")[0].strip().lower() in DEVICES else stem


def line_start(text: str, limit: int = LINE_LIMIT) -> str:
    """The beginning of a line of speech, without its tags: all of it when it is short enough,
    else up to the last pause within limit characters, else the first limit characters."""
    whole = clean_name(strip_annotation_tags(str(text or "")), 10**6)
    parts = characters(whole)
    if len(parts) <= limit:
        return whole
    pause = next((i for i in range(limit, 0, -1) if parts[i] in BREAKS and i <= limit), None)
    start = "".join(parts[: pause or limit]).rstrip(BREAKS)
    return _tidy(start) or _tidy("".join(parts[:limit]))


def _units(text: str) -> int:
    """The length Windows counts: UTF-16 units."""
    return len(text.encode("utf-16-le", "surrogatepass")) // 2


def _room(folder: Path, suffix: str) -> int:
    """How long a stem may be for a file in folder, leaving space for a number."""
    return min(PATH_LIMIT - _units(str(folder.absolute())) - 1, NAME_LIMIT) - _units(suffix) - 4


def _shorten(text: str, room: int) -> str:
    parts = characters(text)
    while parts and _units("".join(parts)) > room:
        parts.pop()
    return _tidy("".join(parts))


def free_path(folder: Path, stem: str, suffix: str, taken=()) -> Path:
    """folder/stem+suffix, or the first of "stem 2", "stem 3"... that neither exists nor is in
    taken (names, in any letter case)."""
    taken = {name.casefold() for name in taken}
    name, number = f"{stem}{suffix}", 2
    while name.casefold() in taken or (folder / name).exists():
        name, number = f"{stem} {number}{suffix}", number + 1
    return folder / name


def recording_path(folder: Path, name: str, suffix: str, taken=()) -> Path:
    """Where a recording called name (a file name, or a path below the folder it came from) is
    kept in folder: under its own name, cleaned, with the extension its audio has."""
    original = name.replace("\\", "/").rpartition("/")[2]
    stem, dot, ending = original.rpartition(".")
    if not stem or f"{dot}{ending}".lower() not in AUDIO_SUFFIXES:
        stem = original
    suffix = suffix.lower()
    stem = clean_name(stem, RECORDING_LIMIT)
    stem = _shorten(stem, max(_room(folder, suffix), 1)) or "recording"
    return free_path(folder, safe_stem(stem), suffix, taken)


def named_path(folder: Path, name: str, suffix: str, taken=()) -> Path:
    """Where a file somebody chose a name for goes: under that name, shortened when the folder
    leaves too little room."""
    stem = _shorten(name, max(_room(folder, suffix), 1)) or name[:1]
    return free_path(folder, safe_stem(stem), suffix, taken)


def moment(created) -> str:
    """A record's time on this computer's clock, as names carry it: 20261224-153012."""
    try:
        value = datetime.fromisoformat(created) if isinstance(created, str) else created
        return f"{value.astimezone():%Y%m%d-%H%M%S}"
    except (ValueError, AttributeError, OSError, OverflowError):
        return f"{datetime.now():%Y%m%d-%H%M%S}"


def speech_stem(model, created, text=None, room: int = NAME_LIMIT) -> str:
    """The name of a piece of generated speech: its model, the beginning of its line when text
    is given, and its time. When that is more than room, the line is shortened first, then only
    the time is left."""
    model, time = clean_name(model, MODEL_LIMIT), moment(created)
    line = line_start(text) if text else ""
    base = "_".join(filter(None, (model, time)))
    if line:
        line = _shorten(line, room - _units(base) - 1)
    stem = safe_stem("_".join(filter(None, (model, line, time))))
    return stem if _units(stem) <= room else time


def speech_path(folder: Path, model, created, text=None, suffix: str = ".wav", taken=()) -> Path:
    """Where a piece of generated speech is exported to in folder; never a file that exists."""
    return free_path(
        folder, speech_stem(model, created, text, _room(folder, suffix)), suffix, taken
    )
