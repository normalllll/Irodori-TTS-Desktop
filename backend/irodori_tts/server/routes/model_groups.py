"""The categories the user sorts models into. Projects and imported models share them; a trained
model is where its project is. They belong to this copy of the app: packages neither carry nor
change them."""

from __future__ import annotations

from fastapi import APIRouter
from pydantic import BaseModel, Field

from irodori_tts.desktop import model_groups
from irodori_tts.desktop.messages import t

from ..common import State
from ..errors import ApiError

router = APIRouter(tags=["model-groups"])


class ModelGroup(BaseModel):
    id: str
    name: str


class ModelGroups(BaseModel):
    groups: list[ModelGroup]
    # The category of each project (by project ID) and imported model (by LoRA model ID) that is in
    # one.
    members: dict[str, str]


class GroupName(BaseModel):
    name: str = Field(max_length=200)


class GroupMembers(BaseModel):
    """`group` is null to take them out of their category."""

    ids: list[str]
    group: str | None


def known(state: State, group_id: str) -> str:
    if group_id not in {group["id"] for group in state.store.settings["model_groups"]["groups"]}:
        raise ApiError(404, t("api.unknown_group"))
    return group_id


@router.get("/v1/model-groups", response_model=ModelGroups)
def list_groups(state: State):
    return state.store.settings["model_groups"]


@router.post("/v1/model-groups", response_model=ModelGroup)
def create_group(state: State, body: GroupName):
    return model_groups.create(state.store, body.name)


@router.patch("/v1/model-groups/{group_id}", response_model=ModelGroup)
def rename_group(state: State, group_id: str, body: GroupName):
    return model_groups.rename(state.store, known(state, group_id), body.name)


@router.delete("/v1/model-groups/{group_id}", response_model=ModelGroups)
def remove_group(state: State, group_id: str):
    """Delete a category; the models in it stay, without one."""
    model_groups.remove(state.store, known(state, group_id))
    return state.store.settings["model_groups"]


@router.put("/v1/model-groups/members", response_model=ModelGroups)
def move_members(state: State, body: GroupMembers):
    if body.group is not None:
        known(state, body.group)
    model_groups.move(state.store, body.ids, body.group)
    return state.store.settings["model_groups"]
