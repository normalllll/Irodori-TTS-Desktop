"""The tag dictionary: the scoped style tags and the phrases written inside [...] tags.

dictionary.json holds the data; loading it checks its shape, so a damaged or half-edited
file fails here rather than where a field is read.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from functools import cache
from pathlib import Path

from irodori_tts.text_normalization import SCOPED_ANNOTATION_TAGS

from .vocabulary import load_vocabulary

DICTIONARY = Path(__file__).with_name("dictionary.json")
CATEGORIES = ("tone", "sound", "pause")
# Categories of things that happen once, unlike a tone, which holds until the next one.
EVENT_CATEGORIES = ("sound", "pause")
TIERS = (1, 2, 3)
PHRASE_SEPARATOR = re.compile(r"[,，、]")


@dataclass(frozen=True)
class Dictionary:
    data: dict  # the file's content, as read
    categories: dict  # {lower-cased phrase: category}

    def knows(self, phrase: str) -> bool:
        return phrase.lower() in self.categories

    def is_event(self, phrase: str) -> bool:
        """Whether a phrase names a sound or a pause. An unknown phrase counts as a tone."""
        return self.categories.get(phrase.lower()) in EVENT_CATEGORIES


def phrases_of(content: str) -> list[tuple[int, int, str]]:
    """(start, end, phrase) of each comma-separated phrase inside a [...] tag."""
    phrases, start = [], 0
    for part in PHRASE_SEPARATOR.split(content):
        phrase = part.strip()
        if phrase:
            begin = start + len(part) - len(part.lstrip())
            phrases.append((begin, begin + len(phrase), phrase))
        start += len(part) + 1
    return phrases


def _entries(data, name: str, keys: tuple[str, ...]) -> list[dict]:
    entries = data[name]
    if not isinstance(entries, list):
        raise ValueError(f"tag dictionary: {name} must be a list")
    for index, entry in enumerate(entries):
        if not isinstance(entry, dict) or set(entry) != set(keys):
            raise ValueError(f"tag dictionary: {name}[{index}] must have the keys {keys}")
    return entries


def _text(entry: dict, key: str, where: str) -> str:
    value = entry[key]
    if not isinstance(value, str) or not value.strip():
        raise ValueError(f"tag dictionary: {where}.{key} must be a non-empty string")
    return value


def parse_dictionary(data, known: dict[str, str] | None = None) -> Dictionary:
    """The dictionary of data. known adds {phrase: category} pairs that the checker and the
    splitter recognise without the editor offering them; data's own phrases take precedence."""
    if not isinstance(data, dict) or set(data) != {"scopes", "groups", "phrases"}:
        raise ValueError("tag dictionary: expected exactly scopes, groups and phrases")
    scopes = _entries(data, "scopes", ("tag", "zh", "en"))
    for index, scope in enumerate(scopes):
        for key in ("tag", "zh", "en"):
            _text(scope, key, f"scopes[{index}]")
    if sorted(scope["tag"] for scope in scopes) != sorted(SCOPED_ANNOTATION_TAGS):
        raise ValueError(f"tag dictionary: scopes must be {sorted(SCOPED_ANNOTATION_TAGS)}")
    groups = _entries(data, "groups", ("id", "zh", "en", "subgroups"))
    for index, group in enumerate(groups):
        for key in ("id", "zh", "en"):
            _text(group, key, f"groups[{index}]")
        subgroups = _entries(group, "subgroups", ("id", "zh", "en"))
        for subgroup in subgroups:
            for key in ("id", "zh", "en"):
                _text(subgroup, key, f"groups[{index}].subgroups")
        if len({subgroup["id"] for subgroup in subgroups}) != len(subgroups):
            raise ValueError(f"tag dictionary: groups[{index}] repeats a subgroup id")
    ids = [group["id"] for group in groups]
    if len(set(ids)) != len(ids):
        raise ValueError("tag dictionary: group ids must be unique")
    # A phrase names a subgroup exactly when its group has any.
    places = {
        (group["id"], subgroup["id"])
        for group in groups
        for subgroup in group["subgroups"] or [{"id": None}]
    } | {(None, None)}
    categories = dict(known or {})
    keys = ("en", "zh", "category", "tier", "group", "subgroup", "common")
    phrases = _entries(data, "phrases", keys)
    for index, phrase in enumerate(phrases):
        where = f"phrases[{index}]"
        _text(phrase, "zh", where)
        text = _text(phrase, "en", where)
        if phrase["category"] not in CATEGORIES:
            raise ValueError(f"tag dictionary: {where}.category must be one of {CATEGORIES}")
        if type(phrase["tier"]) is not int or phrase["tier"] not in TIERS:
            raise ValueError(f"tag dictionary: {where}.tier must be one of {TIERS}")
        if phrase["group"] is not None and phrase["group"] not in ids:
            raise ValueError(f"tag dictionary: {where}.group is not a listed group")
        if (phrase["group"], phrase["subgroup"]) not in places:
            raise ValueError(f"tag dictionary: {where}.subgroup is not one of its group")
        if not isinstance(phrase["common"], bool):
            raise ValueError(f"tag dictionary: {where}.common must be true or false")
        categories[text.lower()] = phrase["category"]
    return Dictionary(data=data, categories=categories)


@cache
def load_dictionary(path: Path = DICTIONARY) -> Dictionary:
    """The editor's dictionary, knowing as well every description of the training data."""
    known = {entry.en: entry.kind for entry in load_vocabulary().entries.values()}
    return parse_dictionary(json.loads(Path(path).read_text(encoding="utf-8")), known)
