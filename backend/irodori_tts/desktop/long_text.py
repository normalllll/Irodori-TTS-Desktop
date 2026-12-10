"""Cut a long text into pieces the speech model reads one at a time.

Tags stay whole. A scope (<soft>...</soft>) is kept in one piece when it fits; a longer one
is closed at the end of a piece and opened again in the next. The tone set by the last [...]
tag is repeated at the start of the next piece, which the model reads on its own.
"""

from __future__ import annotations

import re

from irodori_tts.text_normalization import ANNOTATION_TAG_PATTERN, SCOPED_ANNOTATION_TAGS

from .tags import Dictionary, load_dictionary, phrases_of

# Short pieces keep the pace steady and stay well inside one pass of the model.
SEGMENT_CHARS = 120

SENTENCE_ENDS = "。！？!?…\n"
CLAUSE_ENDS = "、，,"
# A closing quote or bracket belongs to the sentence it ends.
CLOSERS = "」』）)”’】"
# One tag or one character: what a cut never goes through.
UNIT = re.compile(f"{ANNOTATION_TAG_PATTERN.pattern}|.", re.DOTALL)


def scope_of(unit: str) -> tuple[str, bool] | None:
    """(name, closing) when the unit is one of the scoped tags."""
    if len(unit) < 3 or unit[0] != "<" or unit[-1] != ">":
        return None
    closing = unit[1] == "/"
    name = unit[2 if closing else 1 : -1]
    return (name, closing) if name in SCOPED_ANNOTATION_TAGS else None


def kept_together(units: list[str], limit: int) -> set[int]:
    """The positions between units that fall inside a scope short enough to stay whole."""
    inside, opened = set(), []
    for index, unit in enumerate(units):
        scope = scope_of(unit)
        if scope is None:
            continue
        name, closing = scope
        if not closing:
            opened.append((name, index))
            continue
        for depth in reversed(range(len(opened))):
            if opened[depth][0] == name:
                start = opened.pop(depth)[1]
                if len("".join(units[start : index + 1])) <= limit:
                    inside.update(range(start + 1, index + 1))
                break
    return inside


def cut_after(
    units: list[str], span: range, ends: str, inside: set[int], closers: str = ""
) -> list[range]:
    """The span as pieces, each ending after a run of `ends` and any closing marks after it."""

    def closes(unit):
        scope = scope_of(unit)
        return (scope is not None and scope[1]) or (len(unit) == 1 and unit in closers)

    pieces = []
    start = index = span.start
    while index < span.stop:
        if len(units[index]) == 1 and units[index] in ends:
            index += 1
            while index < span.stop and (
                (len(units[index]) == 1 and units[index] in ends) or closes(units[index])
            ):
                index += 1
            if index not in inside:
                pieces.append(range(start, index))
                start = index
        else:
            index += 1
    if start < span.stop:
        pieces.append(range(start, span.stop))
    return pieces


def length(units: list[str], span: range) -> int:
    return sum(len(units[index]) for index in span)


def merge(units: list[str], pieces: list[range], limit: int) -> list[range]:
    """Join neighbours greedily while the result stays within the limit."""
    merged: list[range] = []
    for piece in pieces:
        if merged and length(units, merged[-1]) + length(units, piece) <= limit:
            merged[-1] = range(merged[-1].start, piece.stop)
        else:
            merged.append(piece)
    return merged


def chop(units: list[str], span: range, limit: int, inside: set[int]) -> list[range]:
    """A span with no mark to cut at, cut anywhere between units."""
    pieces = []
    start = span.start
    while length(units, range(start, span.stop)) > limit:
        stop, size = start, 0
        while stop < span.stop and size + len(units[stop]) <= limit:
            size += len(units[stop])
            stop += 1
        # A tag longer than the limit is a piece of its own.
        stop = max(stop, start + 1)
        outside = next((cut for cut in range(stop, start, -1) if cut not in inside), stop)
        pieces.append(range(start, outside))
        start = outside
    if start < span.stop:
        pieces.append(range(start, span.stop))
    return pieces


def trim(units: list[str], span: range) -> range:
    start, stop = span.start, span.stop
    while start < stop and units[start].isspace():
        start += 1
    while stop > start and units[stop - 1].isspace():
        stop -= 1
    return range(start, stop)


def delivery_of(tag: str, dictionary: Dictionary) -> str | None:
    """The tone a [...] tag sets, as a tag without its sounds and pauses; None when it has
    no tone."""
    if not tag.startswith("["):
        return None
    phrases = [phrase for _start, _stop, phrase in phrases_of(tag[1:-1])]
    tones = [phrase for phrase in phrases if not dictionary.is_event(phrase)]
    if not tones:
        return None
    return tag if len(tones) == len(phrases) else f"[{', '.join(tones)}]"


def starts_with_delivery(segment: str, dictionary: Dictionary) -> bool:
    position = 0
    while match := ANNOTATION_TAG_PATTERN.match(segment, position):
        if delivery_of(match.group(), dictionary):
            return True
        position = match.end()
        while position < len(segment) and segment[position].isspace():
            position += 1
    return False


def says_something(text: str, dictionary: Dictionary) -> bool:
    """Whether there is anything to hear: spoken text, or a sound or pause tag."""
    if ANNOTATION_TAG_PATTERN.sub("", text).strip():
        return True
    return any(
        dictionary.is_event(phrase)
        for tag in ANNOTATION_TAG_PATTERN.findall(text)
        if tag.startswith("[")
        for _start, _stop, phrase in phrases_of(tag[1:-1])
    )


def carry_tags(segments: list[str], dictionary: Dictionary) -> list[str]:
    """Each segment as it must be read on its own: with the scopes and the tone it is in."""
    opened: list[str] = []
    tone = None
    result = []
    for segment in segments:
        head = "".join(f"<{name}>" for name in opened)
        if tone and not starts_with_delivery(segment, dictionary):
            head = tone + head
        for match in ANNOTATION_TAG_PATTERN.finditer(segment):
            tag = match.group()
            if scope := scope_of(tag):
                name, closing = scope
                if not closing:
                    opened.append(name)
                elif name in opened:
                    del opened[len(opened) - 1 - opened[::-1].index(name)]
            else:
                tone = delivery_of(tag, dictionary) or tone
        text = head + segment + "".join(f"</{name}>" for name in reversed(opened))
        # A cut beside a scope tag leaves an empty pair behind.
        removed = 1
        while removed:
            text, removed = re.subn(rf"<({'|'.join(SCOPED_ANNOTATION_TAGS)})></\1>", "", text)
        if says_something(text, dictionary):
            result.append(text)
    return result


def split_text(
    text: str, limit: int = SEGMENT_CHARS, dictionary: Dictionary | None = None
) -> list[str]:
    """The text as pieces of about `limit` characters at most, cut after sentence ends where
    it can. Whitespace around a sentence is dropped; everything else is kept, in order, with
    the tags a piece needs added to it."""
    units = UNIT.findall(text)
    inside = kept_together(units, limit)
    sentences = []
    for sentence in cut_after(units, range(len(units)), SENTENCE_ENDS, inside, CLOSERS):
        sentence = trim(units, sentence)
        if not sentence:
            continue
        if length(units, sentence) <= limit:
            sentences.append(sentence)
            continue
        clauses = cut_after(units, sentence, CLAUSE_ENDS, inside)
        for clause in merge(units, clauses, limit):
            sentences.extend(chop(units, clause, limit, inside))
    # Joined from the sentences themselves, so that the dropped whitespace stays dropped.
    segments: list[str] = []
    for sentence in sentences:
        piece = "".join(units[index] for index in sentence)
        if segments and len(segments[-1]) + len(piece) <= limit:
            segments[-1] += piece
        else:
            segments.append(piece)
    segments = [segment for segment in segments if segment.strip()]
    return carry_tags(segments, dictionary or load_dictionary())
