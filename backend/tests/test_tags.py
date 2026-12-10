"""The tag checker against its shared test vectors, and what the dictionary loader accepts."""

from __future__ import annotations

import copy
import dataclasses
import json
import unittest
from pathlib import Path

from irodori_tts.desktop.tags import load_dictionary, parse_dictionary
from irodori_tts.desktop.tags.checker import SEVERITIES, check_text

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
            "common": lambda d: d["phrases"][0].update(common=1),
        }
        for name, edit in edits.items():
            with self.subTest(name), self.assertRaises(ValueError):
                parse_dictionary(changed(edit))


if __name__ == "__main__":
    unittest.main()
