from __future__ import annotations

import os
import tempfile
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

import httpx

from irodori_tts.desktop import base_models, connection, resources
from irodori_tts.desktop.resources import (
    custom_endpoint,
    hub_endpoint,
    hub_environment,
    hub_source,
    modelscope_url,
)

SHA = "ab" * 32


class DownloadSourceTests(unittest.TestCase):
    def test_hugging_face_is_the_default_and_keeps_the_login(self):
        for settings in ({}, {"download_source": "huggingface"}, {"download_source": "gone"}):
            self.assertEqual(hub_endpoint(settings), "https://huggingface.co")
            environment = hub_environment(settings)
            self.assertEqual(environment["HF_ENDPOINT"], "https://huggingface.co")
            self.assertEqual(environment["HF_HUB_DISABLE_IMPLICIT_TOKEN"], "")
            self.assertEqual(environment["IRODORI_MODELSCOPE"], "")

    def test_the_mirror_gets_anonymous_requests(self):
        environment = hub_environment({"download_source": "hf_mirror"})
        self.assertEqual(environment["HF_ENDPOINT"], "https://hf-mirror.com")
        self.assertEqual(environment["HF_HUB_DISABLE_IMPLICIT_TOKEN"], "1")

    def test_modelscope_is_described_by_the_mirror(self):
        environment = hub_environment({"download_source": "modelscope"})
        self.assertEqual(environment["HF_ENDPOINT"], "https://hf-mirror.com")
        self.assertEqual(environment["HF_HUB_DISABLE_IMPLICIT_TOKEN"], "1")
        self.assertEqual(environment["IRODORI_MODELSCOPE"], "1")

    def test_a_custom_source_uses_its_address_anonymously(self):
        settings = {"download_source": "custom", "download_endpoint": " http://hub.lan:8080/hf/ "}
        environment = hub_environment(settings)
        self.assertEqual(environment["HF_ENDPOINT"], "http://hub.lan:8080/hf")
        self.assertEqual(environment["HF_HUB_DISABLE_IMPLICIT_TOKEN"], "1")

    def test_a_custom_source_without_a_usable_address_is_the_default(self):
        for address in ("", "hub.lan", "ftp://hub.lan", "https://"):
            settings = {"download_source": "custom", "download_endpoint": address}
            self.assertIsNone(custom_endpoint(address))
            self.assertEqual(hub_source(settings), "huggingface")

    def test_update_check_asks_the_chosen_source_without_a_token(self):
        api = MagicMock()
        api.return_value.model_info.return_value.sha = "abc"
        with patch("huggingface_hub.HfApi", api):
            sha = base_models.latest_revision("org/repo", {"download_source": "modelscope"})
        self.assertEqual(sha, "abc")
        api.assert_called_once_with(endpoint="https://hf-mirror.com", token=False)
        api.return_value.model_info.assert_called_once_with("org/repo")

    def test_connection_check_names_the_source_it_reached(self):
        requested = []

        def answer(request):
            requested.append(str(request.url))
            if request.url.host == "status.huggingface.co":
                return httpx.Response(200, json={"data": {"attributes": {}}})
            return httpx.Response(200, json={})

        transport = httpx.MockTransport(answer)
        real = httpx.Client
        urls = connection.check_urls({"download_source": "modelscope"})
        with patch.object(httpx, "Client", lambda **kw: real(transport=transport, **kw)):
            result = connection.check_hub(urls)
        self.assertEqual(result["host"], "modelscope.cn")
        self.assertTrue(result["reachable"])
        self.assertTrue(requested[0].startswith("https://hf-mirror.com/api/models/"))
        self.assertTrue(requested[1].startswith("https://modelscope.cn/api/v1/models/"))

    def test_a_failed_check_names_the_host_that_failed(self):
        def answer(url):
            if "hf-mirror" in url:
                raise RuntimeError("boom")
            return {"reachable": True, "latency_ms": 1, "reason": None}

        urls = connection.check_urls({"download_source": "modelscope"})
        with (
            patch.object(connection, "_check_url", side_effect=answer),
            patch.object(connection, "hub_status", return_value=None),
        ):
            result = connection.check_hub(urls)
        self.assertEqual(result["host"], "hf-mirror.com")
        self.assertFalse(result["reachable"])


class DownloadEndpointTests(unittest.TestCase):
    def setUp(self):
        resources._download_endpoint = None
        self.addCleanup(setattr, resources, "_download_endpoint", None)

    def endpoint(self, configured, response=None, error=None):
        with (
            patch.dict(os.environ, {"HF_ENDPOINT": configured}),
            patch("httpx.get", return_value=response, side_effect=error) as get,
        ):
            return resources.download_endpoint(), get

    def test_a_mirror_that_redirects_to_another_host_is_followed_there(self):
        moved = httpx.Response(
            308, headers={"location": "https://huggingface.co/api/models/x"}, request=None
        )
        endpoint, _ = self.endpoint("https://hf-mirror.com", moved)
        self.assertEqual(endpoint, "https://huggingface.co")

    def test_a_mirror_that_answers_itself_is_kept_and_asked_once(self):
        endpoint, get = self.endpoint("https://hf-mirror.com", httpx.Response(200))
        self.assertEqual(endpoint, "https://hf-mirror.com")
        endpoint, again = self.endpoint("https://other.example")
        self.assertEqual(endpoint, "https://hf-mirror.com")
        again.assert_not_called()

    def test_an_unreachable_mirror_and_hugging_face_are_kept_as_they_are(self):
        endpoint, _ = self.endpoint("https://hf-mirror.com", error=httpx.ConnectError("down"))
        self.assertEqual(endpoint, "https://hf-mirror.com")
        resources._download_endpoint = None
        endpoint, get = self.endpoint("https://huggingface.co")
        self.assertEqual(endpoint, "https://huggingface.co")
        get.assert_not_called()


def modelscope_files(*files):
    response = MagicMock()
    response.json.return_value = {"Data": {"Files": list(files)}}
    return response


class ModelScopeTests(unittest.TestCase):
    def setUp(self):
        patcher = patch.dict(os.environ, {"IRODORI_MODELSCOPE": "1"})
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_a_file_with_the_same_hash_comes_from_modelscope_at_its_commit(self):
        entry = {"Path": "int8/model.safetensors", "Sha256": SHA, "Revision": "c0ffee"}
        with patch("httpx.get", return_value=modelscope_files(entry)) as get:
            url = modelscope_url("org/repo", "int8/model.safetensors", SHA)
        self.assertEqual(
            url, "https://modelscope.cn/models/org/repo/resolve/c0ffee/int8/model.safetensors"
        )
        self.assertEqual(
            get.call_args.args[0], "https://modelscope.cn/api/v1/models/org/repo/repo/files"
        )

    def test_renamed_repositories_are_asked_under_their_modelscope_name(self):
        entry = {"Path": "model.safetensors", "Sha256": SHA, "Revision": "c0ffee"}
        with patch("httpx.get", return_value=modelscope_files(entry)) as get:
            url = modelscope_url("openai/whisper-large-v3", "model.safetensors", SHA)
        self.assertIn("/AI-ModelScope/whisper-large-v3/", get.call_args.args[0])
        self.assertIn("/models/AI-ModelScope/whisper-large-v3/resolve/", url)

    def test_another_version_missing_files_or_errors_fall_back(self):
        other = {"Path": "model.safetensors", "Sha256": "cd" * 32, "Revision": "c0ffee"}
        with patch("httpx.get", return_value=modelscope_files(other)):
            self.assertIsNone(modelscope_url("org/repo", "model.safetensors", SHA))
        with patch("httpx.get", return_value=modelscope_files()):
            self.assertIsNone(modelscope_url("org/repo", "model.safetensors", SHA))
        with patch("httpx.get", side_effect=httpx.ConnectError("down")):
            self.assertIsNone(modelscope_url("org/repo", "model.safetensors", SHA))

    def test_nothing_is_asked_when_modelscope_is_off_or_the_etag_is_not_a_hash(self):
        with patch("httpx.get") as get:
            self.assertIsNone(modelscope_url("org/repo", "config.json", "1234abcd"))
            with patch.dict(os.environ, {"IRODORI_MODELSCOPE": ""}):
                self.assertIsNone(modelscope_url("org/repo", "model.safetensors", SHA))
        get.assert_not_called()

    def test_a_large_file_streams_from_modelscope_without_the_login(self):
        import hashlib

        data = b"x" * 128
        sha = hashlib.sha256(data).hexdigest()
        metadata = MagicMock(size=len(data), etag=sha)
        stream = MagicMock()
        stream.__enter__.return_value.status_code = 200
        stream.__enter__.return_value.iter_bytes.return_value = [data]
        session = MagicMock()
        session.stream.return_value = stream
        with (
            tempfile.TemporaryDirectory() as home,
            patch.dict(os.environ, {"HF_HOME": home}),
            patch.object(resources, "LARGE_FILE", 1),
            patch("huggingface_hub.try_to_load_from_cache", return_value=None),
            patch("huggingface_hub.get_hf_file_metadata", return_value=metadata),
            patch("huggingface_hub.utils.get_session", return_value=session),
            patch.object(resources, "modelscope_url", return_value="https://ms/file"),
        ):
            resources.resumable_blob("org/repo", "model.safetensors", "rev")
            blob = Path(home) / "hub" / "models--org--repo" / "blobs" / sha
            self.assertEqual(blob.read_bytes(), data)
        method, url = session.stream.call_args.args
        self.assertEqual(url, "https://ms/file")
        self.assertEqual(session.stream.call_args.kwargs["headers"], {})


if __name__ == "__main__":
    unittest.main()


class NetworkCauseTests(unittest.TestCase):
    def test_a_failed_connection_is_found_behind_the_error_it_led_to(self):
        from irodori_tts.desktop.connection import network_cause

        try:
            try:
                raise httpx.ConnectTimeout("timed out")
            except httpx.ConnectTimeout as exc:
                raise RuntimeError("download failed") from exc
        except RuntimeError as exc:
            self.assertEqual(network_cause(exc).key, "connection.timeout")
        self.assertEqual(network_cause(ConnectionResetError()).key, "connection.unreachable")
        self.assertIsNone(network_cause(ValueError("bad file")))
