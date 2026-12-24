"""The names of exported speech and of the recordings a project keeps."""

from __future__ import annotations

import tempfile
import unittest
from datetime import datetime
from pathlib import Path

from irodori_tts.desktop.file_names import (
    PATH_LIMIT,
    characters,
    clean_name,
    line_start,
    recording_path,
    speech_path,
    speech_stem,
)

CREATED = datetime(2026, 12, 24, 15, 30, 12).astimezone().isoformat()
TIME = "20261224-153012"


class CleanNameTests(unittest.TestCase):
    def test_what_windows_refuses_is_left_out(self):
        for text, expected in {
            'a<b>c:d"e/f\\g|h?i*j': "abcdefghij",
            "一行目\r\n二行目\tと\x00\x1f\x7f": "一行目 二行目 と",
            "  a \u3000  b  ": "a b",
            "name. . .": "name",
            "\u202eabc\u200b\ufeff": "abc",
            "bad\ud800half": "badhalf",
            ' ?*"<> ': "",
            "...": "",
            None: "",
        }.items():
            with self.subTest(text=text):
                self.assertEqual(clean_name(text, 60), expected)

    def test_a_character_is_never_cut_in_two(self):
        family, flag, voiced = "👨\u200d👩\u200d👧", "🇯🇵", "か\u3099"
        for unit in (family, flag, voiced, "ｶﾞ", "👍🏽", "❤\ufe0f"):
            with self.subTest(unit=unit):
                self.assertEqual(clean_name(unit * 5, 3), unit * 3)
                self.assertEqual(clean_name("あ" * 19 + unit * 2, 20), "あ" * 19 + unit)

    def test_cutting_leaves_no_space_or_dot_at_the_end(self):
        self.assertEqual(clean_name("abc . def", 5), "abc")


class LineStartTests(unittest.TestCase):
    def test_tags_are_not_part_of_the_line(self):
        self.assertEqual(line_start("[sigh]<soft>こんにちは。</soft>元気？"), "こんにちは。元気？")
        self.assertEqual(line_start("[sigh]<soft></soft>"), "")

    def test_a_long_line_ends_at_a_pause_when_it_has_one(self):
        self.assertEqual(
            line_start("昨日はありがとう、とても楽しかった。また一緒に行こうね"),
            "昨日はありがとう、とても楽しかった",
        )
        self.assertEqual(line_start("本当に！" + "あ" * 30), "本当に")
        # A pause right after the last character that fits is one too.
        self.assertEqual(line_start("あ" * 20 + "。" + "い" * 9), "あ" * 20)
        # "?" cannot be in a file name; the full-width one can.
        self.assertEqual(line_start("え？" + "あ" * 30), "え")

    def test_a_long_line_without_a_pause_is_cut(self):
        self.assertEqual(line_start("あ" * 30), "あ" * 20)
        self.assertEqual(line_start("あ" * 19 + "か\u3099" * 5), "あ" * 19 + "か\u3099")
        self.assertEqual(line_start("！" + "あ" * 30), "！" + "あ" * 19)

    def test_a_short_line_is_kept_whole(self):
        self.assertEqual(line_start("うん、行く。"), "うん、行く。")


class SpeechNameTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.folder = Path(self.temp.name)

    def tearDown(self):
        self.temp.cleanup()

    def test_the_name_is_the_lora_model_the_line_and_the_time(self):
        self.assertEqual(speech_stem("千世", CREATED), f"千世_{TIME}")
        self.assertEqual(speech_stem("千世", CREATED, "おはよう。"), f"千世_おはよう。_{TIME}")
        self.assertEqual(speech_stem("あ" * 30, CREATED), f"{'あ' * 20}_{TIME}")

    def test_parts_that_come_out_empty_are_left_out(self):
        self.assertEqual(speech_stem("千世", CREATED, "[sigh]"), f"千世_{TIME}")
        self.assertEqual(speech_stem("??", CREATED, "はい"), f"はい_{TIME}")
        self.assertEqual(speech_stem("", CREATED), TIME)

    def test_a_record_without_a_usable_time_is_named_after_now(self):
        self.assertRegex(speech_stem("a", ""), r"^a_\d{8}-\d{6}$")

    def test_names_windows_keeps_get_an_underscore(self):
        self.assertEqual(speech_stem("CON.x", CREATED), f"_CON.x_{TIME}")
        self.assertEqual(speech_stem("Connie", CREATED), f"Connie_{TIME}")
        for name in ("con.wav", "NUL.WAV", "com1.wav", "lpt².wav"):
            with self.subTest(name=name):
                path = recording_path(self.folder, name, ".wav")
                self.assertEqual(path.name, f"_{name.rpartition('.')[0]}.wav")

    def test_a_name_that_exists_gets_a_number(self):
        for expected in (f"千世_{TIME}.wav", f"千世_{TIME} 2.wav", f"千世_{TIME} 3.wav"):
            path = speech_path(self.folder, "千世", CREATED)
            self.assertEqual(path.name, expected)
            path.write_bytes(b"x")
        self.assertEqual(
            speech_path(self.folder, "a", CREATED, taken=[f"A_{TIME}.WAV"]).name, f"a_{TIME} 2.wav"
        )

    def test_a_deep_folder_shortens_the_line_then_leaves_only_the_time(self):
        def folder(length):
            deep = self.folder
            while (rest := length - len(str(deep.absolute())) - 1) > 0:
                deep = deep / ("d" * min(rest, 60))
            return deep

        line = "昨日はありがとうとても楽しかったまた"
        names = []
        for length in range(190, 236):
            path = speech_path(folder(length), "千世ちゃん", CREATED, line)
            # Room for a number stays as well.
            self.assertLessEqual(len(str(path)) + 4, PATH_LIMIT)
            self.assertTrue(path.stem.endswith(TIME))
            if not names or names[-1] != path.stem:
                names.append(path.stem)
        self.assertEqual(names[0], f"千世ちゃん_{line}_{TIME}")
        self.assertIn(f"千世ちゃん_{line[:5]}_{TIME}", names)
        self.assertEqual(names[-2:], [f"千世ちゃん_{TIME}", TIME])
        # An emoji takes two of the units Windows counts, and is still never cut.
        path = speech_path(folder(225), "a", CREATED, "😀" * 20)
        self.assertLessEqual(len(str(path).encode("utf-16-le")) // 2 + 4, PATH_LIMIT)
        self.assertEqual(set(characters(path.stem.split("_")[1])), {"😀"})


class RecordingNameTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.folder = Path(self.temp.name)

    def tearDown(self):
        self.temp.cleanup()

    def name(self, original, suffix=".wav", taken=()):
        return recording_path(self.folder, original, suffix, taken).name

    def test_a_recording_keeps_its_file_name(self):
        self.assertEqual(self.name("第1話/千世 001.WAV"), "千世 001.wav")
        self.assertEqual(self.name("a.b.wav", ".flac"), "a.b.flac")
        self.assertEqual(self.name("take 1.5", ".ogg"), "take 1.5.ogg")
        self.assertEqual(self.name("あ" * 80 + ".wav"), "あ" * 60 + ".wav")
        self.assertEqual(self.name("???.wav"), "recording.wav")

    def test_recordings_of_one_name_are_numbered(self):
        self.assertEqual(self.name("a.wav", taken={"A.wav", "a 2.wav"}), "a 3.wav")


if __name__ == "__main__":
    unittest.main()
