"""The PyTorch layer of an installed copy: its manifest, downloads, checks, unpacking and swap,
with small fake wheels served by a local HTTP server."""

from __future__ import annotations

import hashlib
import http.server
import io
import json
import tempfile
import threading
import unittest
import zipfile
from pathlib import Path
from unittest.mock import patch
from urllib.parse import unquote

from irodori_tts.desktop import pytorch_layer
from irodori_tts.desktop.messages import BusinessError
from irodori_tts.server.routes import resources as resource_routes
from irodori_tts.task_control import TaskCancelled


def fake_wheel(name: str, version: str = "2.11.0+cu128", size: int = 300_000) -> bytes:
    """A wheel with a package, its dist-info, and .data parts that do and do not install."""
    buffer = io.BytesIO()
    with zipfile.ZipFile(buffer, "w", zipfile.ZIP_STORED) as wheel:
        wheel.writestr(f"{name}/__init__.py", f"__version__ = {version!r}\n")
        # Incompressible bytes, so the wheel is large enough to arrive in several chunks.
        wheel.writestr(
            f"{name}/lib/blob.bin", hashlib.sha256(name.encode()).digest() * (size // 32)
        )
        info = f"{name}-{version}.dist-info"
        wheel.writestr(
            f"{info}/METADATA", f"Metadata-Version: 2.1\nName: {name}\nVersion: {version}\n"
        )
        wheel.writestr(f"{info}/RECORD", "")
        wheel.writestr(f"{name}-{version}.data/purelib/{name}_extra.py", "")
        wheel.writestr(f"{name}-{version}.data/scripts/{name}-run.exe", "")
    return buffer.getvalue()


class Handler(http.server.BaseHTTPRequestHandler):
    """Serves the files of `server.files` under /<source>/<name>; `server.broken` sources
    answer 500, `server.ranges` off answers 200 to a range request, and `server.cut` sends
    only that many bytes of a body."""

    def log_message(self, *args):
        pass

    def do_GET(self):
        source, _, name = self.path.lstrip("/").partition("/")
        name = unquote(name)
        self.server.encodings.append(self.headers.get("Accept-Encoding"))
        self.server.requests.append((source, name, self.headers.get("Range")))
        if source in self.server.broken or name not in self.server.files:
            self.send_response(500 if source in self.server.broken else 404)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        data = self.server.files[name]
        start = 0
        wanted = self.headers.get("Range")
        if wanted and self.server.ranges:
            start = int(wanted.removeprefix("bytes=").partition("-")[0])
            self.send_response(206)
            self.send_header("Content-Range", f"bytes {start}-{len(data) - 1}/{len(data)}")
        else:
            self.send_response(200)
        body = data[start:]
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        if self.server.cut is not None:
            body = body[: self.server.cut]
            self.server.cut = None
            self.wfile.write(body)
            self.wfile.flush()
            self.connection.close()
            return
        self.wfile.write(body)


class Server:
    def __init__(self):
        self.http = http.server.ThreadingHTTPServer(("127.0.0.1", 0), Handler)
        self.http.files, self.http.requests, self.http.encodings = {}, [], []
        self.http.broken, self.http.ranges, self.http.cut = set(), True, None
        self.thread = threading.Thread(target=self.http.serve_forever, daemon=True)
        self.thread.start()

    def url(self, source, name):
        return f"http://127.0.0.1:{self.http.server_address[1]}/{source}/{name}"

    def close(self):
        self.http.shutdown()
        self.http.server_close()


class LayerTest(unittest.TestCase):
    def setUp(self):
        self.temporary = tempfile.TemporaryDirectory()
        self.root = Path(self.temporary.name)
        self.server = Server()
        self.addCleanup(self.server.close)
        self.addCleanup(self.temporary.cleanup)
        self.wheels = {
            "torch-2.11.0+cu128-cp312-cp312-win_amd64.whl": fake_wheel("torch"),
            "torchaudio-2.11.0+cu128-cp312-cp312-win_amd64.whl": fake_wheel("torchaudio", size=500),
        }
        self.server.http.files.update(self.wheels)
        self.resources = self.root / "app/resources"
        self.layer = self.resources / pytorch_layer.LAYER
        self.manifest = self.root / "pytorch-manifest.json"
        self.write_manifest()

    def write_manifest(self, **changes):
        data = {
            "format_version": 2,
            "version": "2.11.0",
            "cuda": "12.8",
            "tag": "cu128",
            "mirrors": {key: self.server.url(key, "") for key in ("official", "aliyun", "nju")},
            "wheels": [
                {"name": name, "size": len(data), "sha256": hashlib.sha256(data).hexdigest()}
                for name, data in self.wheels.items()
            ],
            **changes,
        }
        self.manifest.write_text(json.dumps(data), encoding="utf-8")
        return data

    def requirement(self):
        return load_plain(self.manifest)

    def run_task(self, **payload):
        reports = []
        with patch.object(pytorch_layer, "load_requirement", lambda path=None: self.requirement()):
            result = pytorch_layer.run_task(
                {"kind": "pytorch", "layer": str(self.layer), **payload},
                lambda *report: reports.append(report),
                None,
            )
        return result, reports


def load_plain(path: Path) -> pytorch_layer.Requirement:
    """The manifest with its http test addresses (parse_requirement accepts only https)."""
    data = json.loads(path.read_text(encoding="utf-8"))
    secure = {k: v.replace("http://", "https://") for k, v in data["mirrors"].items()}
    requirement = pytorch_layer.parse_requirement({**data, "mirrors": secure})
    plain = {k: v.replace("https://", "http://") for k, v in requirement.mirrors.items()}
    wheels = tuple(
        pytorch_layer.Wheel(
            w.name,
            w.size,
            w.sha256,
            {k: v.replace("https://", "http://") for k, v in w.urls.items()},
        )
        for w in requirement.wheels
    )
    return pytorch_layer.Requirement(
        requirement.version, requirement.cuda, requirement.tag, wheels, plain
    )


class ManifestTests(unittest.TestCase):
    def test_the_pins_describe_the_release_wheels(self):
        requirement = pytorch_layer.load_requirement(pytorch_layer.PINS)
        self.assertEqual(requirement.label, "PyTorch 2.11 · CUDA 12.8")
        names = [wheel.name for wheel in requirement.wheels]
        self.assertEqual(
            names,
            [
                "torch-2.11.0+cu128-cp312-cp312-win_amd64.whl",
                "torchaudio-2.11.0+cu128-cp312-cp312-win_amd64.whl",
            ],
        )
        torch = requirement.wheels[0]
        self.assertEqual(torch.size, 2_753_189_216)
        self.assertEqual(set(torch.urls), {"official", "aliyun", "nju", "sjtu"})
        self.assertTrue(torch.urls["aliyun"].startswith("https://mirrors.aliyun.com/"))

    def test_a_broken_manifest_is_refused(self):
        good = json.loads(pytorch_layer.PINS.read_text(encoding="utf-8"))
        wheel = good["wheels"][0]
        for broken in (
            [],
            {**good, "wheels": []},
            {key: value for key, value in good.items() if key != "version"},
            {**good, "wheels": [{**wheel, "sha256": "x" * 64}]},
            {**good, "wheels": [{**wheel, "size": 0}]},
            {**good, "wheels": [{**wheel, "name": "../torch.whl"}]},
            {**good, "mirrors": {**good["mirrors"], "official": "ftp://x"}},
            {**good, "mirrors": {"aliyun": good["mirrors"]["aliyun"]}},
            {key: value for key, value in good.items() if key != "mirrors"},
            {**good, "wheels": [wheel, wheel]},
        ):
            with self.subTest(broken=broken), self.assertRaises(ValueError):
                pytorch_layer.parse_requirement(broken)

    def test_each_mirror_serves_every_wheel_under_its_base(self):
        requirement = pytorch_layer.load_requirement(pytorch_layer.PINS)
        self.assertEqual(list(requirement.mirrors), ["official", "aliyun", "nju", "sjtu"])
        torch = requirement.wheels[0]
        self.assertEqual(
            torch.urls["nju"],
            "https://mirror.nju.edu.cn/pytorch/whl/cu128/"
            "torch-2.11.0%2Bcu128-cp312-cp312-win_amd64.whl",
        )

    def test_the_language_picks_the_first_site_until_one_is_chosen(self):
        requirement = pytorch_layer.load_requirement(pytorch_layer.PINS)
        with patch.object(pytorch_layer, "language", return_value="zh_CN"):
            self.assertEqual(pytorch_layer.chosen_source({}, requirement), "aliyun")
            self.assertEqual(
                pytorch_layer.chosen_source({"pytorch_source": "gone"}, requirement), "aliyun"
            )
            self.assertEqual(
                pytorch_layer.chosen_source({"pytorch_source": "sjtu"}, requirement), "sjtu"
            )
        with patch.object(pytorch_layer, "language", return_value="en"):
            self.assertEqual(
                pytorch_layer.chosen_source({"pytorch_source": ""}, requirement), "official"
            )

    def test_the_others_follow_the_chosen_site_in_order(self):
        requirement = pytorch_layer.load_requirement(pytorch_layer.PINS)
        self.assertEqual(
            pytorch_layer.source_order("nju", requirement), ["nju", "official", "aliyun", "sjtu"]
        )
        self.assertEqual(
            [source["host"] for source in pytorch_layer.sources(requirement)],
            [
                "download.pytorch.org",
                "mirrors.aliyun.com",
                "mirror.nju.edu.cn",
                "mirror.sjtu.edu.cn",
            ],
        )

    def test_wheel_members_stay_in_the_layer(self):
        self.assertEqual(str(pytorch_layer.member_path("torch/x.py")), "torch/x.py")
        self.assertEqual(str(pytorch_layer.member_path("t-1.data/platlib/t/x.pyd")), "t/x.pyd")
        self.assertIsNone(pytorch_layer.member_path("t-1.data/scripts/t.exe"))
        for bad in ("../x.py", "/x.py", "C:/x.py", "torch/../../x.py"):
            with self.subTest(bad=bad), self.assertRaises(ValueError):
                pytorch_layer.member_path(bad)


class DownloadTests(LayerTest):
    def setUp(self):
        super().setUp()
        # Several chunks per fake wheel, as a real one arrives in thousands.
        chunk = patch.object(pytorch_layer, "CHUNK", 16 * 1024)
        chunk.start()
        self.addCleanup(chunk.stop)

    def wheel(self, name="torch-2.11.0+cu128-cp312-cp312-win_amd64.whl"):
        return next(w for w in self.requirement().wheels if w.name == name)

    def test_a_failing_source_falls_back_to_the_other(self):
        self.server.http.broken.add("official")
        sources = []
        path = pytorch_layer.download_wheel(
            self.wheel(),
            self.root / "downloads",
            ["official", "aliyun"],
            received=lambda done, source: sources.append(source),
        )
        self.assertEqual(path.read_bytes(), self.wheels[path.name])
        self.assertEqual([r[0] for r in self.server.http.requests], ["official", "aliyun"])
        # The file as stored, so that byte ranges are ranges of the file.
        self.assertEqual(set(self.server.http.encodings), {"identity"})
        self.assertEqual(set(sources), {"aliyun"})

    def test_every_source_failing_says_why(self):
        self.server.http.broken.update({"official", "aliyun"})
        with self.assertRaises(BusinessError) as caught:
            pytorch_layer.download_wheel(self.wheel(), self.root / "d", ["aliyun", "official"])
        self.assertEqual(caught.exception.message.key, "pytorch.download_failed")
        self.assertIn("HTTP 500", str(caught.exception.message.params))

    def test_a_partial_download_continues_where_it_stopped(self):
        wheel = self.wheel()
        folder = self.root / "downloads"
        folder.mkdir()
        half = len(self.wheels[wheel.name]) // 2
        (folder / f"{wheel.name}.part").write_bytes(self.wheels[wheel.name][:half])
        path = pytorch_layer.download_wheel(wheel, folder, ["official"])
        self.assertEqual(self.server.http.requests[0][2], f"bytes={half}-")
        self.assertEqual(path.read_bytes(), self.wheels[wheel.name])
        self.assertFalse((folder / f"{wheel.name}.part").exists())

    def test_a_cut_connection_resumes_from_the_other_source(self):
        wheel = self.wheel()
        self.server.http.cut = 100_000
        path = pytorch_layer.download_wheel(wheel, self.root / "d", ["official", "aliyun"])
        requests = self.server.http.requests
        self.assertEqual([r[0] for r in requests], ["official", "aliyun"])
        # What arrived before the cut is kept, to the last whole chunk.
        self.assertEqual(requests[1][2], f"bytes={100_000 // (16 * 1024) * 16 * 1024}-")
        self.assertEqual(path.read_bytes(), self.wheels[wheel.name])

    def test_a_source_without_ranges_starts_over(self):
        wheel = self.wheel()
        folder = self.root / "downloads"
        folder.mkdir()
        (folder / f"{wheel.name}.part").write_bytes(b"x" * 1000)
        self.server.http.ranges = False
        path = pytorch_layer.download_wheel(wheel, folder, ["official"])
        self.assertEqual(path.read_bytes(), self.wheels[wheel.name])

    def test_a_stop_keeps_the_partial_file(self):
        wheel = self.wheel()
        folder = self.root / "downloads"
        calls = []

        def received(done, source):
            calls.append(done)

        with self.assertRaises(TaskCancelled):
            pytorch_layer.download_wheel(
                wheel, folder, ["official"], received=received, cancel=lambda: len(calls) > 1
            )
        part = folder / f"{wheel.name}.part"
        self.assertTrue(part.is_file())
        self.assertGreater(part.stat().st_size, 0)
        self.assertLess(part.stat().st_size, wheel.size)

    def test_a_damaged_download_is_removed_with_a_clear_message(self):
        wheel = self.wheel()
        path = pytorch_layer.download_wheel(wheel, self.root / "d", ["official"])
        damaged = pytorch_layer.Wheel(wheel.name, wheel.size, "0" * 64, wheel.urls)
        with self.assertRaises(BusinessError) as caught:
            pytorch_layer.verify_download(damaged, path, lambda done: None, None)
        self.assertEqual(caught.exception.message.key, "pytorch.damaged")
        self.assertFalse(path.exists())


class InstallTests(LayerTest):
    def test_a_download_is_checked_unpacked_and_put_in_place(self):
        result, reports = self.run_task(order=["aliyun", "official"])
        self.assertEqual(result["status"], "completed")
        self.assertTrue((self.layer / "torch/__init__.py").is_file())
        self.assertTrue((self.layer / "torch/lib/blob.bin").is_file())
        self.assertTrue((self.layer / "torch-2.11.0+cu128.dist-info/METADATA").is_file())
        self.assertTrue((self.layer / "torch_extra.py").is_file())
        self.assertFalse(any(self.layer.rglob("*-run.exe")))
        self.assertTrue(pytorch_layer.is_installed(self.requirement(), self.layer))
        self.assertEqual({r[0] for r in self.server.http.requests}, {"aliyun"})
        self.assertEqual([stage for stage, *_ in reports][0], "download")
        self.assertEqual({stage for stage, *_ in reports}, {"download", "verify", "unpack"})
        self.assertFalse((self.resources / pytorch_layer.DOWNLOADS).exists())
        for suffix in ("next", "old", "unpacking"):
            self.assertFalse(pytorch_layer.sibling(self.layer, suffix).exists())
        # A second run finds it in place and downloads nothing.
        self.server.http.requests.clear()
        result, _ = self.run_task()
        self.assertFalse(result["installed"])
        self.assertEqual(self.server.http.requests, [])

    def test_a_new_requirement_replaces_the_old_layer(self):
        self.run_task()
        (self.layer / "torch/stale.py").write_text("", encoding="utf-8")
        self.wheels["torch-2.11.0+cu128-cp312-cp312-win_amd64.whl"] = fake_wheel("torch", size=900)
        self.server.http.files.update(self.wheels)
        self.write_manifest()
        self.assertFalse(pytorch_layer.is_installed(self.requirement(), self.layer))
        self.run_task()
        self.assertTrue(pytorch_layer.is_installed(self.requirement(), self.layer))
        self.assertFalse((self.layer / "torch/stale.py").exists())

    def test_a_held_layer_is_swapped_at_the_next_start(self):
        self.run_task()
        self.wheels["torch-2.11.0+cu128-cp312-cp312-win_amd64.whl"] = fake_wheel("torch", size=900)
        self.server.http.files.update(self.wheels)
        self.write_manifest()
        real_rename = Path.rename

        def held(path, target):
            if path == self.layer:
                raise PermissionError("in use")
            return real_rename(path, target)

        with patch.object(Path, "rename", held), self.assertRaises(BusinessError) as caught:
            self.run_task()
        self.assertEqual(caught.exception.message.key, "pytorch.restart_to_finish")
        self.assertTrue(pytorch_layer.sibling(self.layer, "next").is_dir())
        self.assertFalse(pytorch_layer.is_installed(self.requirement(), self.layer))
        self.assertTrue((self.layer / "torch/__init__.py").is_file())
        self.assertTrue(pytorch_layer.apply_pending(self.layer))
        self.assertTrue(pytorch_layer.is_installed(self.requirement(), self.layer))

    def test_too_little_space_stops_before_unpacking(self):
        usage = type("Usage", (), {"free": 1000})
        with (
            patch.object(pytorch_layer.shutil, "disk_usage", return_value=usage),
            self.assertRaises(BusinessError) as caught,
        ):
            self.run_task()
        self.assertEqual(caught.exception.message.key, "pytorch.no_space")
        self.assertFalse(self.layer.exists())

    def picked(self, renames=None):
        folder = self.root / "picked"
        folder.mkdir(exist_ok=True)
        paths = []
        for name, data in self.wheels.items():
            path = folder / (renames or {}).get(name, name)
            path.write_bytes(data)
            paths.append(str(path))
        return paths

    def test_picked_wheels_are_matched_by_content_and_unpacked(self):
        paths = self.picked({"torch-2.11.0+cu128-cp312-cp312-win_amd64.whl": "torch (1).whl"})
        result, reports = self.run_task(files=paths)
        self.assertTrue(result["installed"])
        self.assertTrue(pytorch_layer.is_installed(self.requirement(), self.layer))
        self.assertEqual(self.server.http.requests, [])
        # The user's files stay where they were.
        self.assertTrue(all(Path(path).is_file() for path in paths))
        self.assertIn("verify", {stage for stage, *_ in reports})

    def test_a_wrong_file_is_named(self):
        paths = self.picked()
        Path(paths[1]).write_bytes(b"not a wheel")
        with self.assertRaises(BusinessError) as caught:
            self.run_task(files=paths)
        self.assertEqual(caught.exception.message.key, "pytorch.not_a_wheel")
        self.assertFalse(self.layer.exists())

    def test_a_missing_wheel_is_asked_for(self):
        paths = self.picked()[:1]
        with self.assertRaises(BusinessError) as caught:
            self.run_task(files=paths)
        self.assertEqual(caught.exception.message.key, "pytorch.wheels_missing")


class ReadinessTests(LayerTest):
    def test_a_checkout_needs_no_layer(self):
        with patch.object(pytorch_layer, "layer_root", return_value=None):
            self.assertTrue(pytorch_layer.ready())
            pytorch_layer.require_ready("generate")
            status = pytorch_layer.status(self.requirement())
        self.assertEqual(
            (status["required"], status["ready"], status["missing_size"]), (False, True, 0)
        )

    def test_an_installed_copy_without_the_layer_refuses_torch_tasks(self):
        with (
            patch.object(pytorch_layer, "layer_root", return_value=self.layer),
            patch.object(pytorch_layer, "load_requirement", lambda path=None: self.requirement()),
        ):
            self.assertFalse(pytorch_layer.ready())
            status = pytorch_layer.status()
            self.assertEqual(status["missing_size"], self.requirement().size)
            for kind in pytorch_layer.TORCH_KINDS:
                with self.subTest(kind=kind), self.assertRaises(BusinessError) as caught:
                    pytorch_layer.require_ready(kind)
                self.assertEqual(caught.exception.message.key, "pytorch.needed")
            for kind in ("resources", "models", "addon", "pytorch", "import_models"):
                pytorch_layer.require_ready(kind)
            self.run_task()
            self.assertTrue(pytorch_layer.ready())
            pytorch_layer.require_ready("train")
            self.assertEqual(pytorch_layer.installed_version(), "2.11.0+cu128")

    def test_the_download_comes_first_in_the_chain(self):
        settings = {"download_source": "huggingface", "pytorch_source": "nju"}
        with (
            patch.object(pytorch_layer, "language", return_value="en"),
            patch.object(pytorch_layer, "load_requirement", lambda path=None: self.requirement()),
            patch.object(pytorch_layer, "layer_root", return_value=self.layer),
            patch.object(pytorch_layer, "ready", return_value=False),
            patch.object(resource_routes, "_model_payload", return_value={"kind": "addon"}),
        ):
            payload = resource_routes.download_payload(["pytorch", "speech"], self.root, settings)
            alone = resource_routes.download_payload(["pytorch"], self.root, {})
        self.assertEqual(payload["kind"], "pytorch")
        self.assertEqual(payload["order"], ["nju", "official", "aliyun"])
        self.assertEqual(payload["layer"], str(self.layer))
        self.assertEqual(payload["then"], {"kind": "addon"})
        self.assertEqual(alone["order"], ["official", "aliyun", "nju"])

    def test_the_compute_environment_is_the_first_required_download(self):
        with patch.object(pytorch_layer, "layer_root", return_value=self.layer):
            view = resource_routes.pytorch_view()
        self.assertEqual(
            (view["key"], view["tier"], view["installed"]), ("pytorch", "speech", False)
        )
        self.assertEqual(view["reason"]["params"]["label"], "PyTorch 2.11 · CUDA 12.8")


if __name__ == "__main__":
    unittest.main()
