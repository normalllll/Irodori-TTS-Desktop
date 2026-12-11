"""Every description of the model's training data, with its frequency tier and family.

vocabulary.json is written by scripts/build_tag_vocabulary.py from the fork's
docs/tags.csv. The curated dictionary beside it names the phrases the editor offers in its
panels; this module knows all of them, so the checker and the search reach the rare ones too.
This module uses only the standard library: the MCP server imports it.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from functools import cache
from pathlib import Path

VOCABULARY = Path(__file__).with_name("vocabulary.json")
WORD = re.compile(r"[a-z0-9-]+")


@dataclass(frozen=True)
class Entry:
    en: str
    tier: int  # 1 is the most frequent in the training data
    kind: str  # "tone", "sound" or "pause"
    family: str  # what the description is about, such as "gasp" or "narration"
    adult: bool  # vocabulary of sexual scenes
    combo: bool  # joins two descriptions with "and" or "with"

    @property
    def words(self) -> list[str]:
        return WORD.findall(self.en)


@dataclass(frozen=True)
class Vocabulary:
    entries: dict[str, Entry]  # by description
    families: tuple[str, ...]

    def get(self, phrase: str) -> Entry | None:
        return self.entries.get(phrase.strip().lower())

    def search(
        self,
        query: str = "",
        *,
        kind: str | None = None,
        family: str | None = None,
        adult: bool = False,
        max_tier: int = 2,
        combos: bool = False,
        limit: int = 30,
    ) -> list[Entry]:
        """Descriptions whose words start with every word of the query, most reliable first:
        an exact match, then lower tiers, then shorter wordings. Adult vocabulary only when
        asked for."""
        wanted = WORD.findall(query.lower())
        found = []
        for entry in self.entries.values():
            if entry.tier > max_tier or (entry.combo and not combos):
                continue
            if (kind and entry.kind != kind) or (family and entry.family != family):
                continue
            if entry.adult and not adult:
                continue
            words = entry.words
            if all(any(word.startswith(part) for word in words) for part in wanted):
                found.append(entry)
        exact = query.strip().lower()
        found.sort(key=lambda e: (e.en != exact, e.tier, len(e.words), len(e.en), e.en))
        return found[:limit]

    def near(self, phrase: str, *, limit: int = 5) -> list[Entry]:
        """Frequent descriptions close to a phrase: those sharing most of its words, of tier
        1 or 2, preferring the phrase's own family when the phrase is known."""
        words = set(WORD.findall(phrase.lower()))
        if not words:
            return []
        own = self.get(phrase)
        scored = []
        for entry in self.entries.values():
            if entry.tier > 2 or entry.combo or entry.en == phrase.strip().lower():
                continue
            if entry.adult and not (own and own.adult):
                continue
            shared = len(words & set(entry.words))
            if shared:
                same = bool(own) and entry.family == own.family
                scored.append((-shared, not same, entry.tier, len(entry.en), entry.en, entry))
        scored.sort(key=lambda item: item[:5])
        return [item[-1] for item in scored[:limit]]


def parse_vocabulary(data) -> Vocabulary:
    if not isinstance(data, dict):
        raise ValueError("tag vocabulary: expected an object")
    kinds, families, rows = data.get("kinds"), data.get("families"), data.get("phrases")
    if not (isinstance(kinds, list) and isinstance(families, list) and isinstance(rows, list)):
        raise ValueError("tag vocabulary: expected kinds, families and phrases lists")
    entries = {}
    for index, row in enumerate(rows):
        try:
            en, tier, kind, family, adult, combo = row
            entry = Entry(en, tier, kinds[kind], families[family], bool(adult), bool(combo))
        except (TypeError, ValueError, IndexError) as exc:
            raise ValueError(f"tag vocabulary: phrases[{index}] is malformed") from exc
        if not isinstance(en, str) or tier not in (1, 2, 3):
            raise ValueError(f"tag vocabulary: phrases[{index}] is malformed")
        entries[en] = entry
    return Vocabulary(entries=entries, families=tuple(families))


@cache
def load_vocabulary(path: Path = VOCABULARY) -> Vocabulary:
    return parse_vocabulary(json.loads(Path(path).read_text(encoding="utf-8")))
