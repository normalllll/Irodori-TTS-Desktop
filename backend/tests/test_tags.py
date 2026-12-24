"""The tag checker against its shared test vectors, what the dictionary loader accepts, the
vocabulary of the training data, and the review an agent gets of a tagged text."""

from __future__ import annotations

import copy
import dataclasses
import json
import sys
import unittest
from pathlib import Path

from irodori_tts.desktop.tags import load_dictionary, parse_dictionary
from irodori_tts.desktop.tags.advice import review
from irodori_tts.desktop.tags.checker import SEVERITIES, check_text
from irodori_tts.desktop.tags.vocabulary import load_vocabulary, parse_vocabulary

BACKEND = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(BACKEND / "scripts"))
import build_tag_vocabulary  # noqa: E402

CASES = json.loads(
    (Path(__file__).resolve().parents[1] / "irodori_tts/desktop/tags/check_cases.json").read_text(
        encoding="utf-8"
    )
)


class CheckerTests(unittest.TestCase):
    def test_shared_cases(self):
        dictionary = parse_dictionary(CASES["dictionary"])
        for case in CASES["cases"]:
            with self.subTest(case["name"]):
                issues = [dataclasses.asdict(i) for i in check_text(case["text"], dictionary)]
                self.assertEqual(issues, case["issues"])

    def test_the_cases_cover_every_rule(self):
        covered = {issue["code"] for case in CASES["cases"] for issue in case["issues"]}
        self.assertEqual(covered, set(SEVERITIES))


class DictionaryTests(unittest.TestCase):
    def test_the_packaged_dictionary_loads(self):
        self.assertTrue(load_dictionary().categories)

    def test_the_packaged_dictionary_knows_the_whole_vocabulary(self):
        dictionary = load_dictionary()
        self.assertTrue(dictionary.knows("shaky sobbing inhale"))
        self.assertTrue(dictionary.is_event("shaky sobbing inhale"))
        self.assertFalse(dictionary.is_event("quietly contemplative"))

    def test_every_phrase_is_offered_where_it_is_looked_for(self):
        data = load_dictionary().data
        for group in data["groups"]:
            phrases = [phrase for phrase in data["phrases"] if phrase["group"] == group["id"]]
            with self.subTest(group["id"]):
                # A long group is divided; every part shows something before it is opened.
                self.assertTrue(group["subgroups"] or len(phrases) < 15)
                for subgroup in group["subgroups"] or [{"id": None}]:
                    part = [p for p in phrases if p["subgroup"] == subgroup["id"]]
                    self.assertTrue(any(phrase["common"] for phrase in part), subgroup["id"])
                # Spellings of one name are offered together, so they are in one part.
                places = {}
                for phrase in phrases:
                    first = places.setdefault(phrase["zh"], phrase["subgroup"])
                    self.assertEqual(first, phrase["subgroup"], phrase["zh"])

    def test_a_malformed_dictionary_is_refused(self):
        def changed(edit):
            data = copy.deepcopy(CASES["dictionary"])
            edit(data)
            return data

        edits = {
            "extra section": lambda d: d.update(extra=[]),
            "missing scope": lambda d: d["scopes"].pop(),
            "unknown key": lambda d: d["phrases"][0].update(note="x"),
            "empty text": lambda d: d["phrases"][0].update(zh=" "),
            "category": lambda d: d["phrases"][0].update(category="music"),
            "tier": lambda d: d["phrases"][0].update(tier=True),
            "group": lambda d: d["phrases"][0].update(group="missing"),
            "subgroup of no group": lambda d: d["phrases"][0].update(subgroup="soft"),
            "missing subgroup": lambda d: d["phrases"][1].update(subgroup=None),
            "unknown subgroup": lambda d: d["phrases"][1].update(subgroup="missing"),
            "repeated subgroup": lambda d: d["groups"][0]["subgroups"].append(
                dict(d["groups"][0]["subgroups"][0])
            ),
            "common": lambda d: d["phrases"][0].update(common=1),
        }
        for name, edit in edits.items():
            with self.subTest(name), self.assertRaises(ValueError):
                parse_dictionary(changed(edit))


class VocabularyTests(unittest.TestCase):
    def test_the_generated_files_are_current(self):
        files = build_tag_vocabulary.outputs()
        for path, text in files.items():
            with self.subTest(path.name):
                self.assertEqual(path.read_text(encoding="utf-8"), text)

    def test_classification(self):
        expected = {
            "soft breathy giggle": ("sound", "laugh"),
            "gasp of surprise": ("sound", "gasp"),
            "crying out": ("sound", "cry"),
            "calm narrative tone": ("tone", "narration"),
            "breathy": ("tone", "manner"),
            "furious": ("tone", "emotion"),
            "shouting": ("tone", "manner"),
            "angry shout": ("sound", "vocal"),
            "laughing through speech": ("tone", "emotion"),
            "long tense pause": ("pause", "pause"),
            "out of breath": ("tone", "manner"),
        }
        for description, kind_and_family in expected.items():
            with self.subTest(description):
                self.assertEqual(build_tag_vocabulary.classify(description), kind_and_family)

    def test_search_puts_reliable_wordings_first_and_keeps_adult_ones_apart(self):
        vocabulary = load_vocabulary()
        found = vocabulary.search("sob")
        self.assertEqual(found[0].en, "sob")
        self.assertTrue(all(entry.tier <= 2 and not entry.combo for entry in found))
        self.assertEqual(vocabulary.search("moan"), [])
        self.assertTrue(all(e.adult for e in vocabulary.search("moan", adult=True)))
        sounds = vocabulary.search("shaky", kind="sound", limit=200)
        self.assertTrue(sounds and all(entry.kind == "sound" for entry in sounds))

    def test_near_suggests_frequent_wordings_sharing_words(self):
        near = load_vocabulary().near("crying loudly")
        self.assertIn("crying", [entry.en for entry in near])
        self.assertTrue(all(entry.tier <= 2 for entry in near))

    def test_a_malformed_vocabulary_is_refused(self):
        good = {"kinds": ["tone"], "families": ["emotion"], "phrases": [["calm", 1, 0, 0, 0, 0]]}
        self.assertTrue(parse_vocabulary(good).get("calm"))
        for rows in ([["calm", 4, 0, 0, 0, 0]], [["calm", 1, 5, 0, 0, 0]], [["calm", 1]]):
            with self.subTest(rows), self.assertRaises(ValueError):
                parse_vocabulary({**good, "phrases": rows})


class ReviewTests(unittest.TestCase):
    def codes(self, text, situation="acted", seconds=None):
        return [note["code"] for note in review(text, situation, seconds)["notes"]]

    def test_a_well_tagged_text_passes(self):
        result = review(
            "[gentle, reassuring]大丈夫だよ。[soft inhalation]ゆっくりでいいから、話してみて。"
        )
        self.assertTrue(result["ok"], result["notes"])
        self.assertEqual(result["counts"]["delivery_tags"], 1)
        self.assertEqual(result["counts"]["sound_tags"], 1)

    def test_untagged_text_needs_a_delivery_tag_unless_read_plainly(self):
        self.assertIn("no_delivery_tag", self.codes("こんにちは、今日はいい天気ですね。"))
        plain = review("こんにちは、今日はいい天気ですね。", "plain")
        self.assertTrue(plain["ok"])
        self.assertEqual(plain["notes"][0]["severity"], "info")

    def test_wordings_are_checked_against_the_vocabulary(self):
        result = review("[shy, breathy]えっと……[crying loudly]ごめん。[breathy moan]")
        notes = {note["code"]: note for note in result["notes"]}
        self.assertIn("crying", notes["unknown_phrase"]["suggestions"])
        self.assertEqual(notes["adult_phrase"]["text"], "breathy moan")
        self.assertNotIn("adult_phrase", self.codes("[breathy moan]あっ。", "adult"))

    def test_a_sound_inside_a_word_is_reported(self):
        codes = self.codes("[playful, teasing]また寝[soft giggle]坊したの?")
        self.assertIn("sound_inside_word", codes)
        self.assertNotIn(
            "sound_inside_word", self.codes("[playful, teasing]また寝坊?[soft giggle]もう。")
        )

    def test_the_amount_of_tags_is_compared_with_the_situation(self):
        busy = "[shy, breathy]あの、[soft gasp]えっと、[soft sigh]その、[soft inhalation]ね。"
        self.assertIn("too_many_tags", self.codes(busy, "plain", seconds=10))
        self.assertNotIn("too_many_tags", self.codes(busy, "breathy", seconds=6))
        sparse = "[calm, gentle]" + "今日はとても静かな夜です。" * 8
        self.assertIn("too_few_tags", self.codes(sparse, "acted", seconds=20))

    def test_broken_markup_comes_through(self):
        self.assertIn("unclosed_scope", self.codes("<soft>[gentle, breathy]おやすみ。"))
        with self.assertRaises(ValueError):
            review("[calm]はい。", "dramatic")


if __name__ == "__main__":
    unittest.main()
