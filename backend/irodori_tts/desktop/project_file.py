"""What project.json and a run's run.json must look like. A file that was damaged, or edited by
hand into something else, is refused here with the place that is wrong, before any of the code
that takes its structure for granted sees it."""

from __future__ import annotations

from collections.abc import Iterator

from .messages import BusinessError, fmt, t

NUMBER = (int, float)
MESSAGE = (str, dict)

# {field: type}. Every listed field of the first kind is there; one of the second kind may be
# missing or null.
PROJECT = {"id": str, "name": str, "created": str, "revision": int, "materials": list}
PROJECT_OPTIONAL = {"voice_captions": list, "initialization": dict}
INITIALIZATION = {"id": str, "status": str}
MATERIAL = {"id": str, "file_name": str, "path": str, "included": bool}
MATERIAL_OPTIONAL = {
    "asr": dict,
    "duration": NUMBER,
    "error": MESSAGE,
    "segment": dict,
    "sha256": str,
    "source": str,
    "stat": list,
    "style_captions": list,
    "text": str,
    "transcribing": dict,
}
RUN = {"id": str, "name": str, "created": str, "status": str, "step": NUMBER, "config": dict}
RUN_OPTIONAL = {"base": dict, "checkpoint": str, "preview": str}


def _fields(value, where: str, required: dict, optional: dict | None = None) -> Iterator[str]:
    """The places in an object that have the wrong type, or are not there."""
    if not isinstance(value, dict):
        yield where
        return
    prefix = f"{where}." if where else ""
    for name, kind in required.items():
        if not isinstance(value.get(name), kind):
            yield prefix + name
    if not value.get("id", True):
        yield f"{prefix}id"
    for name, kind in (optional or {}).items():
        if value.get(name) is not None and not isinstance(value[name], kind):
            yield prefix + name


def _strings(value, where: str) -> Iterator[str]:
    for index, item in enumerate(value or []):
        if not isinstance(item, str):
            yield f"{where}[{index}]"


def _project_problems(value) -> Iterator[str]:
    yield from _fields(value, "", PROJECT, PROJECT_OPTIONAL)
    yield from _strings(value.get("voice_captions"), "voice_captions")
    if value.get("initialization") is not None:
        yield from _fields(value["initialization"], "initialization", INITIALIZATION)
    for index, item in enumerate(value["materials"]):
        where = f"materials[{index}]"
        yield from _fields(item, where, MATERIAL, MATERIAL_OPTIONAL)
        yield from _strings(item.get("style_captions"), f"{where}.style_captions")


def _run_problems(value) -> Iterator[str]:
    yield from _fields(value, "", RUN, RUN_OPTIONAL)
    yield from _fields(value["config"], "config", {"train": dict})
    yield from _fields(value["config"]["train"], "config.train", {"max_steps": NUMBER})


def damaged(place: str) -> BusinessError:
    return BusinessError(t("storage.project_damaged", place=fmt(place, "", -1)))


def check_project(value: dict) -> dict:
    """`value`, the content of a project.json of any version, when its structure is right."""
    # Only the first problem is looked for: the checks after it build on what comes before.
    for place in _project_problems(value):
        raise damaged(place)
    return value


def run_is_sound(value) -> bool:
    return next(_run_problems(value), None) is None
