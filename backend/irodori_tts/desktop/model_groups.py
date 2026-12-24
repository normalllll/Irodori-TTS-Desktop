"""The user's categories of models, kept in the settings: {"groups": [{"id", "name"}] in the
order they were made, "members": {project or imported LoRA model ID: group ID}}. A member that is
deleted keeps its line, so a project restored from its package is where it was."""

from __future__ import annotations

import threading

from irodori_tts.desktop.messages import BusinessError, t

from .storage import AppStore, identity

NAME_LIMIT = 40
_lock = threading.Lock()


def tidy(value) -> dict:
    """The stored categories with everything damaged left out."""
    value = value if isinstance(value, dict) else {}
    groups, seen = [], set()
    for group in value.get("groups") if isinstance(value.get("groups"), list) else []:
        if (
            isinstance(group, dict)
            and isinstance(group.get("id"), str)
            and isinstance(group.get("name"), str)
            and group["name"].strip()
            and group["id"] not in seen
        ):
            seen.add(group["id"])
            groups.append({"id": group["id"], "name": group["name"]})
    members = value.get("members") if isinstance(value.get("members"), dict) else {}
    return {"groups": groups, "members": {k: v for k, v in members.items() if v in seen}}


def _name(store: AppStore, name: str, group_id: str | None = None) -> str:
    name = " ".join(name.split())
    if not name:
        raise BusinessError(t("page_models.group_name_empty"))
    if len(name) > NAME_LIMIT:
        raise BusinessError(t("page_models.group_name_too_long", limit=NAME_LIMIT))
    for group in store.settings["model_groups"]["groups"]:
        if group["name"].casefold() == name.casefold() and group["id"] != group_id:
            raise BusinessError(t("page_models.group_name_taken", name=group["name"]))
    return name


def create(store: AppStore, name: str) -> dict:
    with _lock:
        group = {"id": identity(), "name": _name(store, name)}
        store.settings["model_groups"]["groups"].append(group)
        store.save()
    return group


def rename(store: AppStore, group_id: str, name: str) -> dict:
    with _lock:
        name = _name(store, name, group_id)
        group = next(g for g in store.settings["model_groups"]["groups"] if g["id"] == group_id)
        group["name"] = name
        store.save()
    return group


def remove(store: AppStore, group_id: str) -> None:
    """Delete a category; what was in it has none afterwards."""
    with _lock:
        value = store.settings["model_groups"]
        store.settings["model_groups"] = {
            "groups": [group for group in value["groups"] if group["id"] != group_id],
            "members": {k: v for k, v in value["members"].items() if v != group_id},
        }
        store.save()


def move(store: AppStore, ids, group_id: str | None) -> None:
    with _lock:
        members = dict(store.settings["model_groups"]["members"])
        for member in ids:
            members.pop(member, None)
            if group_id is not None:
                members[member] = group_id
        store.settings["model_groups"]["members"] = members
        store.save()
