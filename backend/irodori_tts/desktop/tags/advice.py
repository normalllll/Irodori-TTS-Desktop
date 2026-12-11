"""Review a tagged text the way the model's training data was tagged, for agents writing it.

The editor's checker finds broken markup. This adds what an author without an ear for the
model needs: wordings the model has rarely or never seen, with frequent ones near them; adult
vocabulary outside an adult scene; a missing delivery tag; sounds inside a word; and how many
tags the text carries against the amounts usual for its situation and length.
Standard library only: the MCP server imports it.
"""

from __future__ import annotations

import re
from dataclasses import asdict, dataclass, field

from . import load_dictionary, phrases_of
from .checker import CJK, TOKEN, check_text
from .vocabulary import Vocabulary, load_vocabulary

# Free-form tags per ten seconds that the training data has for each situation, by length:
# up to 8 s, 8 to 15 s, 15 to 30 s, and longer.
DENSITY = {
    "plain": ((0, 4), (1, 2.5), (0.5, 1.7), (0.3, 1.4)),
    "acted": ((3, 6.5), (2, 5), (1.5, 4.5), (1.5, 4.5)),
    "breathy": ((4, 7), (2.5, 5), (2, 4), (2, 4)),
    "adult": ((7, 10), (4, 7), (3, 5), (3, 5)),
}
LENGTH_BOUNDS = (8, 15, 30)
SITUATIONS = tuple(DENSITY)
# Spoken Japanese runs at about this many characters a second, kanji and kana together.
CHARACTERS_PER_SECOND = 5.0
MESSAGES = {
    "unknown_phrase": "The model has not seen this wording; prefer a frequent one.",
    "rare_phrase": "A rare wording (tier 3); a frequent one is more reliable.",
    "adult_phrase": "Adult vocabulary outside an adult scene.",
    "no_delivery_tag": "No delivery tag before the first words; the text will sound plain.",
    "sound_inside_word": "A sound between two characters of a word; put it after punctuation.",
    "too_few_tags": "Fewer tags than lines of this situation and length usually carry.",
    "too_many_tags": "More tags than lines of this situation and length usually carry.",
    "unclosed_scope": "A scoped tag is not closed.",
    "unmatched_close": "A closing tag has no opening tag.",
    "unknown_scope": "Only <soft>, <whisper>, <slow>, <fast>, <forceful>, <emphasis> and <stress> exist.",
    "crossed_scopes": "Scoped tags cross; close the inner one first.",
    "empty_tag": "An empty tag.",
    "unclosed_bracket": "A bracket without its partner.",
    "non_english_tag": "Tags are written in English.",
    "uppercase_tag": "Tags are written in lower case.",
}
# The checker's own notice for a phrase outside the editor's panels; unknown_phrase and
# rare_phrase say more about it here.
SUPERSEDED = {"free_phrase"}


@dataclass
class Note:
    code: str
    severity: str  # "error", "warning" or "info"
    message: str
    start: int  # offsets in code points
    end: int
    text: str  # the part of the text concerned
    suggestions: list[str] = field(default_factory=list)


def _note(code: str, severity: str, text: str, start: int, end: int, suggestions=()) -> Note:
    return Note(code, severity, MESSAGES[code], start, end, text[start:end], list(suggestions))


def _bucket(seconds: float) -> int:
    return sum(seconds > bound for bound in LENGTH_BOUNDS)


def _spoken_length(text: str) -> int:
    return len(CJK.findall(TOKEN.sub("", text)))


def review(
    text: str,
    situation: str = "acted",
    seconds: float | None = None,
    vocabulary: Vocabulary | None = None,
) -> dict:
    """Notes on text, its tag counts, and the amount of tags usual for its situation."""
    if situation not in DENSITY:
        raise ValueError(f"situation must be one of {', '.join(SITUATIONS)}")
    vocabulary = vocabulary or load_vocabulary()
    dictionary = load_dictionary()
    notes = [
        Note(
            issue.code,
            issue.severity,
            MESSAGES.get(issue.code, issue.code),
            issue.start,
            issue.end,
            text[issue.start : issue.end],
        )
        for issue in check_text(text, dictionary)
        if issue.code not in SUPERSEDED
    ]
    delivery = sounds = 0
    untagged = TOKEN.sub(lambda m: " " * len(m.group()), text)
    first_words = next((m.start() for m in CJK.finditer(untagged)), None)
    delivery_before_words = False
    for match in TOKEN.finditer(text):
        token, start = match.group(), match.start()
        if not token.startswith("[") or len(token) < 3:
            continue
        content = token[1:-1]
        if CJK.search(content):
            continue
        phrases = phrases_of(content)
        is_event = bool(phrases) and all(dictionary.is_event(phrase) for _, _, phrase in phrases)
        if is_event:
            sounds += 1
            # Japanese punctuation lies outside CJK, so a sound after it is not inside a word.
            if CJK.match(text[start - 1 : start]) and CJK.match(
                text[match.end() : match.end() + 1]
            ):
                notes.append(_note("sound_inside_word", "warning", text, start, match.end()))
        else:
            delivery += 1
            if first_words is None or start < first_words:
                delivery_before_words = True
        for begin, stop, phrase in phrases:
            at, to = start + 1 + begin, start + 1 + stop
            entry = vocabulary.get(phrase)
            if entry is None:
                near = [e.en for e in vocabulary.near(phrase)]
                notes.append(_note("unknown_phrase", "warning", text, at, to, near))
            elif entry.adult and situation != "adult":
                notes.append(_note("adult_phrase", "warning", text, at, to))
            elif entry.tier == 3:
                near = [e.en for e in vocabulary.near(phrase)]
                notes.append(_note("rare_phrase", "info", text, at, to, near))
    if first_words is not None and not delivery_before_words:
        severity = "info" if situation == "plain" else "warning"
        notes.append(_note("no_delivery_tag", severity, text, 0, 0))
    estimated = seconds is None
    if estimated:
        seconds = _spoken_length(text) / CHARACTERS_PER_SECOND
    tags = delivery + sounds
    low, high = DENSITY[situation][_bucket(seconds)]
    per_ten = tags / seconds * 10 if seconds > 0 else 0.0
    # A short line has room for few tags: allow one tag of slack either way.
    slack = 10 / seconds if seconds > 0 else 0.0
    if seconds > 0 and per_ten + slack < low:
        notes.append(_note("too_few_tags", "warning", text, 0, 0))
    elif seconds > 0 and per_ten - slack > high:
        notes.append(_note("too_many_tags", "warning", text, 0, 0))
    notes.sort(key=lambda note: (note.start, note.end, note.code))
    return {
        "ok": not any(note.severity in ("error", "warning") for note in notes),
        "notes": [asdict(note) for note in notes],
        "counts": {
            "delivery_tags": delivery,
            "sound_tags": sounds,
            "scoped_tags": len(re.findall(r"<(?!/)[a-z]+>", text)),
        },
        "seconds": round(seconds, 1),
        "seconds_estimated": estimated,
        "tags_per_ten_seconds": round(per_ten, 1),
        "usual_per_ten_seconds": [low, high],
    }
