"""Splitting a long text that carries tags. Plain punctuation splitting is covered with the
other desktop rules."""

from __future__ import annotations

import json
import unittest
from pathlib import Path

from irodori_tts.desktop.long_text import split_text
from irodori_tts.desktop.tags import parse_dictionary
from irodori_tts.desktop.tags.checker import check_text
from irodori_tts.text_normalization import ANNOTATION_TAG_PATTERN

CASES = Path(__file__).resolve().parents[1] / "irodori_tts/desktop/tags/check_cases.json"
DICTIONARY = parse_dictionary(json.loads(CASES.read_text(encoding="utf-8"))["dictionary"])


def split(text, limit):
    return split_text(text, limit, DICTIONARY)


class TaggedSplitTests(unittest.TestCase):
    def test_a_scope_that_fits_stays_in_one_piece(self):
        scope = "<soft>いい。うう。</soft>"
        pieces = split(f"ああああああああ。{scope}ええ。", len(scope))
        self.assertIn(scope, pieces)

    def test_a_longer_scope_is_closed_and_opened_again(self):
        self.assertEqual(
            split("<soft>あいう。えおか。</soft>", 12),
            ["<soft>あいう。</soft>", "<soft>えおか。</soft>"],
        )

    def test_nested_scopes_keep_their_order_across_a_cut(self):
        self.assertEqual(
            split("<slow><soft>あいう。えおか。</soft></slow>", 18),
            ["<slow><soft>あいう。</soft></slow>", "<slow><soft>えおか。</soft></slow>"],
        )

    def test_the_tone_is_repeated_on_the_next_piece(self):
        self.assertEqual(split("[calm]あいう。えおか。", 10), ["[calm]あいう。", "[calm]えおか。"])

    def test_a_piece_with_its_own_tone_gets_no_other(self):
        self.assertEqual(
            split("[calm]あいう。[gentle]えおか。", 12),
            ["[calm]あいう。", "[gentle]えおか。"],
        )

    def test_sounds_and_pauses_are_not_repeated(self):
        self.assertEqual(split("[sigh]あいう。えおか。", 10), ["[sigh]あいう。", "えおか。"])
        self.assertEqual(
            split("[calm, sigh]あいう。えおか。", 16), ["[calm, sigh]あいう。", "[calm]えおか。"]
        )

    def test_an_unlisted_phrase_counts_as_a_tone(self):
        self.assertEqual(
            split("[muttering]あいう。えおか。", 15),
            ["[muttering]あいう。", "[muttering]えおか。"],
        )

    def test_a_tag_longer_than_the_limit_stays_whole(self):
        self.assertEqual(
            split("あいうえ[soft inhalation]おかきく", 6),
            ["あいうえ", "[soft inhalation]", "おかきく"],
        )

    def test_every_limit_keeps_the_words_and_leaves_the_tags_well_formed(self):
        text = (
            "[gentle]おはよう。<soft>今日は、いい天気ですね。[sigh]散歩に行きましょう。</soft>"
            "<emphasis>ぜひ</emphasis>、一緒に。[pause]どうですか？"
        )
        words = ANNOTATION_TAG_PATTERN.sub("", text)
        for limit in range(1, len(text) + 1):
            with self.subTest(limit=limit):
                pieces = split(text, limit)
                self.assertEqual(ANNOTATION_TAG_PATTERN.sub("", "".join(pieces)), words)
                for piece in pieces:
                    self.assertEqual(check_text(piece, DICTIONARY), [], piece)


if __name__ == "__main__":
    unittest.main()
