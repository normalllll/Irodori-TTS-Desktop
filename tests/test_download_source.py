from __future__ import annotations

import unittest
from unittest.mock import MagicMock, patch

import httpx

from irodori_tts.desktop import base_models, connection
from irodori_tts.desktop.resources import hub_endpoint, hub_environment


class DownloadSourceTests(unittest.TestCase):
    def test_hugging_face_is_the_default_and_keeps_the_login(self):
        for settings in ({}, {"download_source": "huggingface"}, {"download_source": "gone"}):
            self.assertEqual(hub_endpoint(settings), "https://huggingface.co")
            environment = hub_environment(settings)
            self.assertEqual(environment["HF_ENDPOINT"], "https://huggingface.co")
            self.assertEqual(environment["HF_HUB_DISABLE_IMPLICIT_TOKEN"], "")

    def test_the_mirror_gets_anonymous_requests(self):
        environment = hub_environment({"download_source": "hf_mirror"})
        self.assertEqual(environment["HF_ENDPOINT"], "https://hf-mirror.com")
        self.assertEqual(environment["HF_HUB_DISABLE_IMPLICIT_TOKEN"], "1")

    def test_update_check_asks_the_chosen_source_without_a_token(self):
        api = MagicMock()
        api.return_value.model_info.return_value.sha = "abc"
        with patch("huggingface_hub.HfApi", api):
            sha = base_models.latest_revision("org/repo", {"download_source": "hf_mirror"})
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
        with patch.object(httpx, "Client", lambda **kw: real(transport=transport, **kw)):
            result = connection.check_hub("https://hf-mirror.com")
        self.assertEqual(result["host"], "hf-mirror.com")
        self.assertTrue(result["reachable"])
        self.assertTrue(requested[0].startswith("https://hf-mirror.com/api/models/"))

    def test_a_failed_check_still_names_the_source(self):
        with patch.object(connection, "_check_hub", side_effect=RuntimeError("boom")):
            result = connection.check_hub("https://hf-mirror.com")
        self.assertEqual(result["host"], "hf-mirror.com")
        self.assertFalse(result["reachable"])


if __name__ == "__main__":
    unittest.main()
