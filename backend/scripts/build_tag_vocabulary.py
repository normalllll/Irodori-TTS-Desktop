"""Build the tag vocabulary from the fork's docs/tags.csv.

Writes irodori_tts/desktop/tags/vocabulary.json, which the editor, the tag checker and the
MCP server read, and the vocabulary pages of skills/irodori-tts-desktop, which agents read
one at a time through the index in that skill's SKILL.md. Run it again when the fork's
tags.csv changes; with --check it only reports whether the written files are current.

Every description of tags.csv is kept. Each gets a kind (tone, sound or pause), a family
that groups descriptions of one meaning, and an adult flag for the vocabulary of sexual
scenes. The kind and family come from the description's head word, the noun or adjective
that names what it is: "soft breathy sigh" is a sigh, "calm narrative tone" a narration.
"""

from __future__ import annotations

import argparse
import csv
import json
import re
import sys
from pathlib import Path

BACKEND = Path(__file__).resolve().parents[1]
ROOT = BACKEND.parent
SOURCE = BACKEND / "third_party/Irodori-TTS/docs/tags.csv"
VOCABULARY = BACKEND / "irodori_tts/desktop/tags/vocabulary.json"
SKILL = ROOT / "skills/irodori-tts-desktop"
PAGES = SKILL / "vocabulary"
INDEX_START = "<!-- vocabulary index: written by backend/scripts/build_tag_vocabulary.py -->"
INDEX_END = "<!-- end of vocabulary index -->"

# Sound families by head word. A head word is matched with and without a plural or -ing.
SOUND_HEADS = {
    "breath": "breath inhale inhalation exhale exhalation intake breathing sniff huff puff release",
    "gasp": "gasp",
    "sigh": "sigh",
    "laugh": "laugh laughter laughing giggle chuckle snicker cackle titter snort guffaw",
    "cry": "cry sob whimper sniffle wail whine weep weeping blubber",
    "moan": "moan",
    "pant": "pant panting",
    "vocal": (
        "hum groan grunt murmur scream shriek squeal squeak yelp shout exclamation "
        "vocalization sound noise cough coughing yawn yawning gulp hiccup catch "
        "hesitation interjection utterance whistle growl snarl screech howl gag gagging "
        "choke retch realization cheer"
    ),
    "mouth": "kiss kissing smack slurp lick suck swallow click tongue lip chew sip spit",
}
PAUSE_HEADS = "pause silence beat"
# Words that make a tone description a style of reading rather than a feeling or a manner.
NARRATION_WORDS = set(
    "narration narrative narrating narrator newsreading newsreader announcement announcer "
    "reading conversational presentation broadcast storytelling explanatory instructional "
    "lecturing lecture professional formal monologue commentary recitation recital "
    "documentary".split()
)
# Words for how the voice is produced: its breath, loudness, pitch, pace and steadiness.
MANNER_WORDS = set(
    "breathy breathless breathily airy hushed strained trembling shaky shakily husky raspy "
    "gravelly nasal low high high-pitched low-pitched deep soft softly quiet quietly loud "
    "loudly whispered whispery half-whispered whispering murmured mumbled mumbling "
    "sing-song singsong drawn-out slurred muffled weak faint rapid fast quick slow slowly "
    "measured clipped halting stammering stuttering projected booming shouting yelling "
    "shouted quivering wavering cracking choked tight thin heavy heavily breathing panting "
    "gasping smiling laughing sobbing whimpering tearful hoarse sleepy drowsy groggy "
    "exhausted lilting melodic monotone flat even steady unsteady clear crisp "
    "emphatic deliberate half-whisper drawn lower higher lower-pitched higher-pitched "
    "muttering murmuring yelling screaming".split()
)
# Words that do not change what a description is about.
FILLER = set(
    "a an the of tone voice delivery manner register speech speaking pitch quality "
    "slightly very somewhat a-bit".split()
)
# The vocabulary of sexual scenes. General sounds that such scenes also use (gasps, sighs,
# panting, giggles) are not adult in themselves and stay with their own families.
ADULT = re.compile(
    r"\b(moan\w*|orgasm\w*|climax\w*|sexual\w*|arous\w*|lewd|erotic\w*|lust\w*|"
    r"thrust\w*|suck\w*|slurp\w*|lick\w*|pleasure\w*|horny|carnal|"
    r"wet (?:mouth|tongue|kiss\w*|lip\w*)|moaned)\b"
)
COMBO = re.compile(r" (?:and|with|then|into|followed by) ")
FAMILIES = {
    "tone": ("emotion", "manner", "narration"),
    "sound": ("breath", "gasp", "sigh", "laugh", "cry", "pant", "vocal", "mouth", "moan"),
    "pause": ("pause",),
}
# What each vocabulary page holds, in the order of the index.
PAGE_TITLES = {
    "emotion": "Delivery: feelings and attitudes (single words, and frequent longer wordings)",
    "manner": "Delivery: breath, loudness, pitch, pace and steadiness",
    "narration": "Delivery: narration, reading and talk",
    "breath": "Sounds: breaths in and out",
    "gasp": "Sounds: gasps",
    "sigh": "Sounds: sighs",
    "laugh": "Sounds: laughter",
    "cry": "Sounds: crying, sobs and whimpers",
    "pant": "Sounds: panting",
    "vocal": "Sounds: hums, groans, shouts, coughs and other vocal sounds",
    "mouth": "Sounds: mouth sounds and kisses",
    "pause": "Pauses",
    "adult": "Adult scenes: moans, wet mouth sounds and their delivery",
}
PAGE_WHEN = {
    "emotion": "a line has a feeling or attitude not in the situation lists",
    "manner": "breathy, shaky, whispered, loud, fast or slow delivery",
    "narration": "narration, news, announcements, lectures, casual talk",
    "breath": "a breath between phrases",
    "gasp": "surprise, fear, effort, a sudden realisation",
    "sigh": "relief, weariness, longing",
    "laugh": "giggles, chuckles, laughter",
    "cry": "sad or pained lines",
    "pant": "running, effort, exhaustion",
    "vocal": "hums, groans, screams, coughs, hesitation sounds",
    "mouth": "kisses, lip smacks, swallowing",
    "pause": "a silence of a chosen length",
    "adult": "an adult scene, together with the adult guide",
}


def word_forms(word: str) -> set[str]:
    forms = {word, word + "s", word + "es", word + "ing"}
    if word.endswith("e"):
        forms.add(word[:-1] + "ing")
    if word.endswith("y"):
        forms.add(word[:-1] + "ies")
    return forms


def heads(table: dict[str, str]) -> dict[str, str]:
    return {
        form: family
        for family, words in table.items()
        for w in words.split()
        for form in word_forms(w)
    }


SOUND_FAMILY = heads(SOUND_HEADS)
# Speaking verbs whose -ing form describes how words are said ("[furious, shouting]"); their
# nouns ("an angry shout") are sounds.
for spoken in ("shouting", "screaming", "whispering", "murmuring", "muttering", "mumbling"):
    SOUND_FAMILY.pop(spoken, None)
PAUSE_FORMS = {form for w in PAUSE_HEADS.split() for form in word_forms(w)}
# Particles after a head word: "crying out" is a cry.
PARTICLES = {"out", "up", "off", "away", "back"}
OVERRIDES = {"out of breath": ("tone", "manner")}


def head_word(description: str) -> str:
    """The word that names what a description is: the last word of its last part, or the
    word before "of" ("gasp of surprise" is a gasp)."""
    last = COMBO.split(description)[-1]
    if " of " in last:
        last = last.split(" of ")[0]
    words = [w for w in last.split() if w not in FILLER]
    while len(words) > 1 and words[-1] in PARTICLES:
        words.pop()
    return words[-1] if words else last.split()[-1]


def classify(description: str) -> tuple[str, str]:
    """(kind, family) of a description."""
    if description in OVERRIDES:
        return OVERRIDES[description]
    head = head_word(description)
    if head in PAUSE_FORMS:
        return "pause", "pause"
    if head in SOUND_FAMILY:
        # "laughing" alone is a sound; "laughing through speech" ends in "speech" and is
        # not reached here, being a manner of the words that follow.
        return "sound", SOUND_FAMILY[head]
    words = [w for w in re.split(r"[\s,]+", description) if w and w not in FILLER and w != "and"]
    if any(w in NARRATION_WORDS for w in words):
        return "tone", "narration"
    if words and all(w in MANNER_WORDS for w in words):
        return "tone", "manner"
    return "tone", "emotion"


def read_source(path: Path) -> list[tuple[str, int]]:
    with path.open(encoding="utf-8", newline="") as file:
        rows = [(row["tag"].strip().lower(), int(row["tier"])) for row in csv.DictReader(file)]
    seen, unique = set(), []
    for description, tier in rows:
        if description and description not in seen:
            seen.add(description)
            unique.append((description, tier))
    return unique


def build(rows: list[tuple[str, int]]) -> list[dict]:
    entries = []
    for description, tier in rows:
        kind, family = classify(description)
        entries.append(
            {
                "en": description,
                "tier": tier,
                "kind": kind,
                "family": family,
                "adult": bool(ADULT.search(description)),
                "combo": bool(COMBO.search(description)),
            }
        )
    return sorted(entries, key=lambda e: e["en"])


def vocabulary_json(entries: list[dict]) -> str:
    families = [family for kind in FAMILIES.values() for family in kind]
    data = {
        "source": "third_party/Irodori-TTS/docs/tags.csv",
        "fields": ["en", "tier", "kind", "family", "adult", "combo"],
        "kinds": list(FAMILIES),
        "families": families,
        # One row per description: the indices of kind and family, and 0 or 1 for the flags.
        "phrases": [
            [
                e["en"],
                e["tier"],
                list(FAMILIES).index(e["kind"]),
                families.index(e["family"]),
                int(e["adult"]),
                int(e["combo"]),
            ]
            for e in entries
        ],
    }
    lines = ",\n  ".join(json.dumps(row, ensure_ascii=False) for row in data.pop("phrases"))
    head = json.dumps(data, ensure_ascii=False, indent=1)[:-2]
    return f'{head},\n "phrases": [\n  {lines}\n ]\n}}\n'


def page_of(entry: dict) -> str:
    return "adult" if entry["adult"] else entry["family"]


def listed(entry: dict) -> bool:
    """Whether a page lists a description: tiers 1 and 2, without descriptions that join two
    others. Feelings are many; of them a page lists the single words, which combine freely,
    and the frequent longer wordings."""
    if entry["tier"] > 2 or entry["combo"]:
        return False
    return not (entry["family"] == "emotion" and entry["tier"] == 2 and " " in entry["en"])


def readable(entries: list[dict]) -> list[dict]:
    return [e for e in entries if listed(e)]


def page_text(name: str, entries: list[dict]) -> str:
    lines = [
        f"# {PAGE_TITLES[name]}",
        "",
        "Tier 1 is the most frequent wording in the training data and the most reliable; tier 2",
        "is common. Rarer wordings and combinations joined by `and` or `with` are not listed:",
        "find them with the `search_tags` tool.",
    ]
    if name in ("emotion", "manner", "narration"):
        lines += [
            "",
            "Join two or three descriptions in one delivery tag with commas: `[shy, breathy]`.",
        ]
    else:
        lines += [
            "",
            "Write one description per tag, where the sound happens: `[soft inhalation]`.",
        ]
    for tier in (1, 2):
        words = [e["en"] for e in entries if e["tier"] == tier]
        if words:
            lines += ["", f"## Tier {tier}", "", ", ".join(words)]
    return "\n".join(lines) + "\n"


def pages(entries: list[dict]) -> dict[str, list[dict]]:
    grouped = {name: [] for name in PAGE_TITLES}
    for entry in readable(entries):
        grouped[page_of(entry)].append(entry)
    return {name: items for name, items in grouped.items() if items}


def estimated_tokens(text: str) -> int:
    return max(1, round(len(text) / 4))


def index_table(entries: list[dict], texts: dict[str, str]) -> str:
    counts: dict[str, list[int]] = {name: [0, 0, 0] for name in PAGE_TITLES}
    for entry in entries:
        counts[page_of(entry)][entry["tier"] - 1] += 1
    rows = [
        "| Page | Read it for | Listed (tier 1 / 2) | Searchable only (tier 3 and combinations) | Size |",
        "| --- | --- | --- | --- | --- |",
    ]
    for name, text in texts.items():
        listed = pages(entries)[name]
        tier1 = sum(e["tier"] == 1 for e in listed)
        tier2 = len(listed) - tier1
        hidden = sum(counts[name]) - len(listed)
        rows.append(
            f"| `vocabulary/{name}.md` | {PAGE_WHEN[name]} | {tier1} / {tier2} | {hidden} "
            f"| ~{estimated_tokens(text) // 100 * 100 or 100} tokens |"
        )
    return "\n".join([INDEX_START, *rows, INDEX_END])


def outputs(source: Path = SOURCE) -> dict[Path, str]:
    entries = build(read_source(source))
    texts = {name: page_text(name, items) for name, items in pages(entries).items()}
    files = {VOCABULARY: vocabulary_json(entries)}
    files.update({PAGES / f"{name}.md": text for name, text in texts.items()})
    skill = (SKILL / "SKILL.md").read_text(encoding="utf-8")
    pattern = re.compile(re.escape(INDEX_START) + r".*?" + re.escape(INDEX_END), re.S)
    if not pattern.search(skill):
        raise SystemExit("SKILL.md has no vocabulary index markers")
    files[SKILL / "SKILL.md"] = pattern.sub(lambda _: index_table(entries, texts), skill)
    return files


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    parser.add_argument("--check", action="store_true", help="report stale files, write nothing")
    arguments = parser.parse_args(argv)
    files = outputs()
    stale = [
        path
        for path, text in files.items()
        if not path.is_file() or path.read_text(encoding="utf-8") != text
    ]
    unexpected = sorted(set(PAGES.glob("*.md")) - set(files))
    if arguments.check:
        for path in [*stale, *unexpected]:
            print(f"stale: {path.relative_to(ROOT)}")
        return 1 if stale or unexpected else 0
    for path in unexpected:
        path.unlink()
    for path in stale:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(text := files[path], encoding="utf-8", newline="\n")
        print(f"wrote {path.relative_to(ROOT)} ({len(text)} chars)")
    return 0


if __name__ == "__main__":
    sys.exit(main())
