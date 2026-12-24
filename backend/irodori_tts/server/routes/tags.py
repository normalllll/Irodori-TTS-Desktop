"""The tag dictionary and the tag checker the editor shares with the backend."""

from __future__ import annotations

from fastapi import APIRouter
from pydantic import BaseModel, Field

from irodori_tts.desktop.tags import load_dictionary
from irodori_tts.desktop.tags.checker import check_text

from ..common import State

router = APIRouter(tags=["tags"])


class TagScope(BaseModel):
    tag: str
    zh: str
    en: str


class TagSubgroup(BaseModel):
    id: str
    zh: str
    en: str


class TagGroup(BaseModel):
    id: str
    zh: str
    en: str
    subgroups: list[TagSubgroup]


class TagPhrase(BaseModel):
    en: str
    zh: str
    category: str
    tier: int
    group: str | None
    subgroup: str | None
    common: bool


class TagDictionary(BaseModel):
    scopes: list[TagScope]
    groups: list[TagGroup]
    phrases: list[TagPhrase]


class TagFix(BaseModel):
    start: int
    end: int
    text: str


class TagIssue(BaseModel):
    """Offsets count code points; an editor working in UTF-16 converts them."""

    code: str
    severity: str
    start: int
    end: int
    fix: TagFix | None = None
    meta: dict | None = None


class CheckRequest(BaseModel):
    text: str = Field(max_length=100_000)


class CheckResponse(BaseModel):
    issues: list[TagIssue]


@router.get("/v1/tags/dictionary", response_model=TagDictionary)
def dictionary(state: State):
    return load_dictionary().data


@router.post("/v1/tags/check", response_model=CheckResponse)
def check(state: State, body: CheckRequest):
    issues = check_text(body.text)
    return {
        "issues": [
            {
                "code": issue.code,
                "severity": issue.severity,
                "start": issue.start,
                "end": issue.end,
                "fix": issue.fix,
                "meta": issue.meta,
            }
            for issue in issues
        ]
    }
