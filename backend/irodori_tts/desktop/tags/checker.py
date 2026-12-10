"""Find mistakes in the tags of a text to be spoken.

check_cases.json beside this module holds the rules' test vectors, which every
implementation of these rules runs against the same small dictionary.
"""

from __future__ import annotations

import re
from dataclasses import dataclass

from irodori_tts.text_normalization import SCOPED_ANNOTATION_TAGS

from . import Dictionary, load_dictionary, phrases_of

# A whole [tag], a whole <tag>, or a bracket left without its partner. A tag ends on its line.
# Angle brackets spaced on both inner sides are no tag: "1 < 2 and 3 > 2" compares numbers.
TOKEN = re.compile(r"\[[^\[\]\n]*\]|<(?![ \t][^<>\n]*[ \t]>)[^<>\[\]\n]*>|\[|\]")
# Kana, Han ideographs and Hangul, in their full and half widths.
CJK = re.compile(
    r"[\u1100-\u11ff\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff\uac00-\ud7af\uf900-\ufaff\uff66-\uff9f]"
)
SEVERITIES = {
    "unclosed_scope": "error",
    "unmatched_close": "error",
    "unknown_scope": "error",
    "crossed_scopes": "error",
    "empty_tag": "error",
    "unclosed_bracket": "error",
    "non_english_tag": "warning",
    "uppercase_tag": "warning",
    "free_phrase": "info",
}
# How far a misspelt scope name may be from the one it is taken to mean.
SCOPE_DISTANCE = 2


@dataclass(frozen=True)
class Issue:
    code: str
    severity: str  # "error" | "warning" | "info"
    start: int  # offsets in code points
    end: int
    fix: dict | None = None  # {"start", "end", "text"}: replacing that range mends it
    # What a message about the issue names: {"scope": name} or {"phrase": text}.
    meta: dict | None = None


def _issue(
    code: str,
    start: int,
    end: int,
    fix: tuple[int, int, str] | None = None,
    meta: dict | None = None,
) -> Issue:
    if fix is not None:
        fix = dict(zip(("start", "end", "text"), fix, strict=True))
    return Issue(code, SEVERITIES[code], start, end, fix, meta)


def edit_distance(a: str, b: str) -> int:
    row = list(range(len(b) + 1))
    for i, left in enumerate(a, 1):
        previous, row[0] = row[0], i
        for j, right in enumerate(b, 1):
            previous, row[j] = row[j], min(row[j] + 1, row[j - 1] + 1, previous + (left != right))
    return row[-1]


def nearest_scope(name: str) -> str | None:
    best = min(SCOPED_ANNOTATION_TAGS, key=lambda scope: edit_distance(name.lower(), scope))
    return best if edit_distance(name.lower(), best) <= SCOPE_DISTANCE else None


def _unknown_scope(
    name: str, meant: str | None, closing: bool, start: int, end: int, dictionary: Dictionary
) -> Issue:
    """An unknown <name> or </name>: a misspelt scope, or a tag phrase written as one."""
    fix = meta = None
    phrase = name.strip().lower()
    if meant:
        fix = (start, end, f"<{'/' if closing else ''}{meant}>")
        meta = {"scope": meant}
    elif dictionary.knows(phrase):
        # A phrase is written once, in brackets, so its closing tag goes.
        fix = (start, end, "" if closing else f"[{phrase}]")
        meta = {"phrase": phrase}
    return _issue("unknown_scope", start, end, fix, meta)


def _check_bracket(match: re.Match, dictionary: Dictionary) -> list[Issue]:
    start, end = match.span()
    content = match.group()[1:-1]
    if not content.strip():
        return [_issue("empty_tag", start, end)]
    if CJK.search(content):
        return [_issue("non_english_tag", start, end)]
    issues = []
    if content != content.lower():
        issues.append(_issue("uppercase_tag", start, end, (start, end, match.group().lower())))
    issues.extend(
        _issue("free_phrase", start + 1 + begin, start + 1 + stop)
        for begin, stop, phrase in phrases_of(content)
        if not dictionary.knows(phrase)
    )
    return issues


@dataclass(frozen=True)
class _Scope:
    """A <name> or </name> tag. A misspelt one carries the name it is taken to mean."""

    name: str
    closing: bool
    start: int
    end: int
    misspelt: bool


def _pair(tags: list[_Scope]) -> tuple[list[_Scope], list[_Scope], list[_Scope]]:
    """(closers without an opener, closers that cross another scope, openers left open)."""
    opened, unmatched, crossed = [], [], []
    for tag in tags:
        if not tag.closing:
            opened.append(tag)
            continue
        index = next((i for i in reversed(range(len(opened))) if opened[i].name == tag.name), None)
        if index is None:
            unmatched.append(tag)
            continue
        if index != len(opened) - 1:
            crossed.append(tag)
        del opened[index]
    return unmatched, crossed, opened


def _stand_ins(tags: list[_Scope]) -> set[_Scope]:
    """The misspelt tags that are the missing partner of a correctly spelt one. Correctly
    spelt tags pair among themselves first, so a stray misspelling disturbs no pair."""
    unmatched, _crossed, opened = _pair([tag for tag in tags if not tag.misspelt])
    found = set()
    # The innermost open scope takes the nearest closer.
    for alone in [*unmatched, *reversed(opened)]:
        candidates = [
            tag
            for tag in tags
            if tag.misspelt
            and tag not in found
            and tag.name == alone.name
            and tag.closing != alone.closing
            and (tag.start < alone.start) == alone.closing
        ]
        if candidates:
            found.add(candidates[-1 if alone.closing else 0])
    return found


def check_text(text: str, dictionary: Dictionary | None = None) -> list[Issue]:
    """The mistakes in text, in the order they appear."""
    dictionary = dictionary or load_dictionary()
    issues = []
    tags = []
    for match in TOKEN.finditer(text):
        token, (start, end) = match.group(), match.span()
        if token in ("[", "]"):
            issues.append(_issue("unclosed_bracket", start, end))
            continue
        if token.startswith("["):
            issues.extend(_check_bracket(match, dictionary))
            continue
        closing = token.startswith("</")
        name = token[2 if closing else 1 : -1]
        misspelt = name not in SCOPED_ANNOTATION_TAGS
        if misspelt:
            meant = nearest_scope(name)
            issues.append(_unknown_scope(name, meant, closing, start, end, dictionary))
            name = meant
            if name is None:
                continue
        tags.append(_Scope(name, closing, start, end, misspelt))
    stand_ins = _stand_ins(tags)
    unmatched, crossed, opened = _pair(
        [tag for tag in tags if not tag.misspelt or tag in stand_ins]
    )
    # A misspelt tag is already reported as such.
    issues.extend(
        _issue("unmatched_close", tag.start, tag.end, (tag.start, tag.end, ""))
        for tag in unmatched
        if not tag.misspelt
    )
    issues.extend(_issue("crossed_scopes", tag.start, tag.end) for tag in crossed)
    for tag in opened:
        if tag.misspelt:
            continue
        line_end = text.find("\n", tag.end)
        line_end = len(text) if line_end < 0 else line_end
        fix = (line_end, line_end, f"</{tag.name}>")
        issues.append(_issue("unclosed_scope", tag.start, tag.end, fix))
    return sorted(issues, key=lambda issue: (issue.start, issue.end, issue.code))
