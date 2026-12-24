"""Batch generation: reading texts, the worker task and the export of its audio."""

from __future__ import annotations

import shutil
import tempfile
import unittest
from datetime import datetime
from pathlib import Path
from unittest.mock import patch

import soundfile as sf

from irodori_tts.desktop import batch_input, worker
from irodori_tts.desktop.exports import export_records
from irodori_tts.desktop.messages import BusinessError, render
from irodori_tts.desktop.storage import read_json
from irodori_tts.task_control import TaskCancelled
from tests.test_desktop_core import FakeChannel, FakeRuntime, base_resources


class StoppingChannel(FakeChannel):
    """Asks for a stop as the second item begins."""

    def emit(self, kind, **values):
        super().emit(kind, **values)
        if kind == "stage" and values["message"].params.get("index") == 2:
            self.stop_after = 0


def texts(items):
    return [item["text"] for item in items]


class ReadingTests(unittest.TestCase):
    def test_lines_skip_blanks_and_keep_source_rows(self):
        items = batch_input.parse_lines("一\n\n  \n二 \n")
        self.assertEqual(texts(items), ["一", "二"])
        self.assertEqual([item["row"] for item in items], [1, 4])
        self.assertEqual(items[0]["voice_caption"], None)
        self.assertEqual(items[0]["style_caption"], None)
        self.assertEqual(items[0]["file_name"], None)

    def test_a_header_names_columns_in_any_order_case_insensitively(self):
        items = batch_input.parse_table(
            "File_Name,Extra,TEXT,Style_Caption,VOICE_CAPTION\na,x,こんにちは,明るく,若い声\n,y,さようなら,,\n",
            ",",
        )
        self.assertEqual(texts(items), ["こんにちは", "さようなら"])
        self.assertEqual([item["style_caption"] for item in items], ["明るく", None])
        self.assertEqual([item["voice_caption"] for item in items], ["若い声", None])
        self.assertEqual([item["file_name"] for item in items], ["a", None])
        self.assertEqual([item["row"] for item in items], [2, 3])

    def test_without_a_header_the_first_column_is_the_text(self):
        items = batch_input.parse_table("一,ignored\n二\n,\n", ",")
        self.assertEqual(texts(items), ["一", "二"])
        self.assertEqual({item["style_caption"] for item in items}, {None})

    def test_quoted_delimiters_and_tabs(self):
        items = batch_input.parse_table('text,style_caption\n"はい、そうです","a, b"\n', ",")
        self.assertEqual(items[0]["text"], "はい、そうです")
        self.assertEqual(items[0]["style_caption"], "a, b")
        tabs = batch_input.parse_table("text\tfile_name\nはい、\tone\n", "\t")
        self.assertEqual((tabs[0]["text"], tabs[0]["file_name"]), ("はい、", "one"))

    def test_files_are_decoded_by_trying_utf8_with_bom_then_cp932_then_gbk(self):
        folder = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, folder, True)
        bom = folder / "bom.csv"
        bom.write_bytes("text\nこんにちは\n".encode("utf-8-sig"))
        self.assertEqual(texts(batch_input.read_batch_file(bom)), ["こんにちは"])
        sjis = folder / "sjis.txt"
        sjis.write_bytes("こんにちは\nありがとう".encode("cp932"))
        self.assertEqual(texts(batch_input.read_batch_file(sjis)), ["こんにちは", "ありがとう"])
        tsv = folder / "table.tsv"
        tsv.write_bytes("text\tstyle_caption\n你好\t温柔\n".encode("gbk"))
        items = batch_input.read_batch_file(tsv)
        self.assertEqual((items[0]["text"], items[0]["style_caption"]), ("你好", "温柔"))

    def test_file_names_with_path_separators_are_refused(self):
        for name in ("a\\b", "x\\..\\..\\y", "a/b", "a|b"):
            self.assertFalse(batch_input.valid_file_name(name), name)
        self.assertTrue(batch_input.valid_file_name("場面 01"))

    def test_other_extensions_are_refused(self):
        with self.assertRaises(BusinessError):
            batch_input.read_batch_file(Path("texts.xlsx"))

    def test_the_example_file_reads(self):
        items = batch_input.read_batch_file(Path(__file__).resolve().parent / "fixtures/batch.csv")
        self.assertEqual(len(items), 3)
        self.assertTrue(all(item["file_name"] for item in items))
        self.assertIsNotNone(items[1]["style_caption"])
        self.assertEqual(batch_input.validate_items(items), [None] * 3)


class ValidationTests(unittest.TestCase):
    def problems(self, items):
        return [None if p is None else render(p) for p in batch_input.validate_items(items)]

    def entry(self, text="あ", file_name=None):
        return batch_input.item(1, text, file_name=file_name)

    def test_empty_long_and_duplicate_items_are_named(self):
        items = [
            self.entry("あ", "one"),
            self.entry(""),
            self.entry("あ" * (batch_input.TEXT_LIMIT + 1)),
            self.entry("あ", "ONE"),
            self.entry("あ", "bad/name"),
            self.entry("あ", "con"),
            self.entry("あ", "two"),
        ]
        result = self.problems(items)
        self.assertIsNone(result[0])
        self.assertIsNone(result[6])
        self.assertTrue(all(result[1:6]))
        self.assertEqual(len(set(result[1:6])), 4)

    def test_items_beyond_the_limit_are_marked(self):
        items = [self.entry() for _ in range(batch_input.MAX_ITEMS + 2)]
        result = batch_input.validate_items(items)
        self.assertEqual(result[: batch_input.MAX_ITEMS], [None] * batch_input.MAX_ITEMS)
        self.assertTrue(all(result[batch_input.MAX_ITEMS :]))


class BatchWorkerTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.root, True)

    def payload(self, items, **request):
        return {
            "kind": "batch",
            "batch": "20260101-000000-abcd",
            "items": items,
            "request": {
                "text": "",
                "style_caption": "page caption",
                "num_steps": 4,
                "num_candidates": 3,
                "seed": 10,
                **request,
            },
            "lora_model": "lora_model",
            "lora_model_id": None,
            "base": "v5-small",
            "output": str(self.root / "20260101-000000-abcd"),
        }

    def run_batch(self, payload, runtime=None, channel=None):
        runtime = runtime or FakeRuntime()
        channel = channel or FakeChannel()
        with patch.object(worker, "runtime_sources", return_value={}):
            held = worker.SpeechModel(runtime)
            result = worker.batch_generate(payload, channel, base_resources(), held)
        return result, runtime, channel

    def items(self, *specs):
        return [
            {"text": text, "style_caption": caption, "file_name": name}
            for text, caption, name in specs
        ]

    def test_each_item_is_a_record_with_its_own_seed_caption_and_batch_field(self):
        items = self.items(("一", None, "first"), ("二", "item caption", None), ("三", None, None))
        result, runtime, _ = self.run_batch(self.payload(items))
        self.assertEqual(result["count"], 3)
        self.assertEqual([r.text for r in runtime.requests], ["一", "二", "三"])
        self.assertEqual([r.seed for r in runtime.requests], [10, 11, 12])
        self.assertEqual(
            [r.style_caption for r in runtime.requests],
            ["page caption", "item caption", "page caption"],
        )
        self.assertEqual({r.num_candidates for r in runtime.requests}, {1})
        for number, record in enumerate(result["records"], 1):
            folder = self.root / f"20260101-000000-abcd-{number:03d}"
            self.assertEqual(record["id"], folder.name)
            self.assertTrue((folder / "audio.wav").is_file())
            stored = read_json(folder / "generation.json")
            self.assertEqual(stored["audio"], "audio.wav")
            self.assertEqual(stored["batch"], record["batch"])
            self.assertEqual(stored["candidates"], ["audio.wav"])
        self.assertEqual(
            result["records"][0]["batch"],
            {"id": "20260101-000000-abcd", "index": 1, "count": 3, "file_name": "first"},
        )
        self.assertEqual(result["records"][2]["batch"]["file_name"], None)

    def test_a_random_seed_stays_random_for_every_item(self):
        result, runtime, _ = self.run_batch(
            self.payload(self.items(("一", None, None)) * 2, seed=None)
        )
        seeds = [r.seed for r in runtime.requests]
        # Each item draws its own seed, one a browser holds exactly and the settings take again.
        self.assertEqual(len(set(seeds)), 2)
        self.assertTrue(all(0 <= seed < 2**31 for seed in seeds))
        self.assertEqual(result["count"], 2)

    def test_progress_covers_the_whole_batch_and_never_moves_back(self):
        items = self.items(("一", None, None), ("二", None, None))
        _, _, channel = self.run_batch(self.payload(items))
        progress = [v for kind, v in channel.events if kind == "progress"]
        steps = [v["step"] for v in progress]
        self.assertEqual({v["total"] for v in progress}, {200})
        self.assertEqual(steps, sorted(steps))
        self.assertEqual(steps[0], 25)
        self.assertEqual(steps[-1], 200)
        indexes = [
            v["message"].params["index"] for kind, v in channel.events if kind == "stage" and v
        ]
        self.assertEqual(indexes, [1, 2])

    def test_a_stop_keeps_the_items_already_finished(self):
        items = self.items(("一", None, None), ("二", None, None), ("三", None, None))
        channel = StoppingChannel()
        with self.assertRaises(TaskCancelled):
            self.run_batch(self.payload(items), channel=channel)
        self.assertTrue((self.root / "20260101-000000-abcd-001" / "generation.json").is_file())
        self.assertFalse((self.root / "20260101-000000-abcd-002").exists())

    def test_a_failing_item_names_its_number_and_keeps_earlier_ones(self):
        items = self.items(("一", None, None), ("二", None, None))
        runtime = FakeRuntime()
        original = runtime.synthesize_batch

        def failing(requests, **kwargs):
            if requests[0].text == "二":
                raise RuntimeError("boom")
            return original(requests, **kwargs)

        runtime.synthesize_batch = failing
        with self.assertRaises(BusinessError) as caught:
            self.run_batch(self.payload(items), runtime)
        message = render(caught.exception.message)
        self.assertIn("2", message)
        self.assertIn("boom", message)
        self.assertTrue((self.root / "20260101-000000-abcd-001" / "generation.json").is_file())

    def test_the_batch_kind_names_its_base_for_the_resource_check(self):
        self.assertEqual(worker.task_bases({"kind": "batch", "base": "v5-small"}), ["v5-small"])


class ExportTests(unittest.TestCase):
    def setUp(self):
        self.root = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.root, True)

    def record(self, index, file_name=None, **fields):
        audio = self.root / f"item{index}" / "audio.wav"
        audio.parent.mkdir(parents=True, exist_ok=True)
        sf.write(str(audio), [0.0] * 100, 24000)
        return {
            "audio": str(audio),
            "lora_model": "ひなた",
            "created": datetime(2026, 1, 2, 3, 4, 5).astimezone().isoformat(),
            "request": {"text": "[breath]おはよう。今日もいい天気。"},
            "batch": {"id": "b", "index": index, "count": 3, "file_name": file_name},
            **fields,
        }

    def names(self, records, folder="out", *, with_line=False):
        written = export_records(records, self.root / folder, with_line=with_line)
        self.assertTrue(all(path.is_file() for path in written))
        return [path.name for path in written]

    def test_files_are_named_by_file_name_or_lora_model_and_time(self):
        records = [self.record(2), self.record(1, "intro"), self.record(3)]
        self.assertEqual(
            self.names(records),
            ["intro.wav", "ひなた_20260102-030405.wav", "ひなた_20260102-030405 2.wav"],
        )

    def test_the_beginning_of_the_line_is_added_when_asked_for(self):
        records = [self.record(1, "intro"), self.record(2), self.record(3, batch=None)]
        names = self.names(records, with_line=True)
        self.assertIn("intro.wav", names)
        self.assertIn("ひなた_おはよう。今日もいい天気。_20260102-030405.wav", names)

    def test_a_long_folder_still_takes_every_file(self):
        folder = self.root / "out"
        while len(str(folder)) < 215:
            folder = folder / ("d" * min(40, 215 - len(str(folder))))
        records = [self.record(1), self.record(2, "名" * 80)]
        written = export_records(records, folder, with_line=True)
        self.assertEqual(len(written), 2)
        for path in written:
            self.assertLessEqual(len(str(path)), 259)
            self.assertTrue(path.is_file())
            self.assertEqual(path.suffix, ".wav")
        self.assertEqual({path.name for path in folder.iterdir()}, {p.name for p in written})

    def test_existing_files_are_never_overwritten(self):
        folder = self.root / "out"
        folder.mkdir()
        (folder / "intro.wav").write_bytes(b"keep")
        records = [self.record(1, "intro"), self.record(2, "intro")]
        self.assertEqual(self.names(records), ["intro 2.wav", "intro 3.wav"])
        self.assertEqual((folder / "intro.wav").read_bytes(), b"keep")

    def test_a_record_without_audio_is_skipped(self):
        record = self.record(1)
        Path(record["audio"]).unlink()
        self.assertEqual(self.names([record, self.record(2, "b")]), ["b.wav"])


if __name__ == "__main__":
    unittest.main()
