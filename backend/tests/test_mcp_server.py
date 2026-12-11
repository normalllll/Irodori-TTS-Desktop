"""The MCP server's JSON-RPC handling, with the HTTP client stubbed."""

from __future__ import annotations

import io
import json
import shutil
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch

from irodori_tts import mcp_server
from irodori_tts.mcp_server import HttpClient, McpServer, ToolError


class StubClient:
    def __init__(self, tasks=None, audio=b"RIFFaudio"):
        self.calls = []
        self.tasks = list(tasks or [])
        self.audio = audio
        self.fail = None

    def json(self, method, path, body=None):
        self.calls.append((method, path, body))
        if self.fail:
            raise ToolError(self.fail)
        if path == "/v1/voices":
            return {"voices": [{"id": None, "name": "Default"}]}
        if path in {"/v1/generate", "/v1/batch"}:
            return {"task_id": "t1"}
        if path.startswith("/v1/tasks/"):
            return self.tasks.pop(0) if len(self.tasks) > 1 else self.tasks[0]
        raise AssertionError(path)

    def download(self, path):
        self.calls.append(("GET", path, None))
        return self.audio


def done(**values):
    record = {"id": "rec-1", "duration": 1.25, "seed": 4, "audio_url": "/v1/audio/rec-1"}
    return {"id": "t1", "status": "completed", "records": [record], **values}


class ServerTests(unittest.TestCase):
    def setUp(self):
        self.folder = Path(tempfile.mkdtemp())
        self.addCleanup(shutil.rmtree, self.folder, True)

    def server(self, client=None, **options):
        return McpServer(
            client or StubClient(), sleep=lambda _: None, folder=self.folder, **options
        )

    def rpc(self, server, method, params=None, identifier=1):
        message = {"jsonrpc": "2.0", "id": identifier, "method": method}
        if params is not None:
            message["params"] = params
        return server.handle(message)

    def call(self, server, name, arguments=None):
        return self.rpc(server, "tools/call", {"name": name, "arguments": arguments or {}})

    def text(self, response):
        return json.loads(response["result"]["content"][0]["text"])

    def test_initialize_echoes_the_clients_protocol_and_offers_tools(self):
        reply = self.rpc(self.server(), "initialize", {"protocolVersion": "2025-03-26"})
        self.assertEqual(reply["id"], 1)
        self.assertEqual(reply["result"]["protocolVersion"], "2025-03-26")
        self.assertIn("tools", reply["result"]["capabilities"])
        self.assertEqual(reply["result"]["serverInfo"]["name"], "irodori-tts")

    def test_notifications_get_no_answer_and_ping_is_empty(self):
        server = self.server()
        self.assertIsNone(server.handle({"jsonrpc": "2.0", "method": "notifications/initialized"}))
        self.assertEqual(self.rpc(server, "ping")["result"], {})

    def test_tools_list(self):
        tools = self.rpc(self.server(), "tools/list")["result"]["tools"]
        self.assertEqual(
            [tool["name"] for tool in tools],
            [
                "list_voices",
                "synthesize",
                "synthesize_batch",
                "get_task",
                "search_tags",
                "check_text",
                "read_guide",
            ],
        )
        for tool in tools:
            self.assertEqual(tool["inputSchema"]["type"], "object")

    def test_unknown_method_and_tool_are_rpc_errors(self):
        server = self.server()
        self.assertEqual(self.rpc(server, "resources/list")["error"]["code"], -32601)
        self.assertEqual(self.call(server, "nope")["error"]["code"], -32602)
        self.assertEqual(server.handle({"id": 1, "method": "ping"})["error"]["code"], -32600)
        self.assertEqual(server.handle_line("{")["error"]["code"], -32700)

    def test_malformed_notifications_get_no_answer(self):
        server = self.server()
        for message in (
            {"method": "notifications/initialized"},
            {"jsonrpc": "1.0", "method": "x"},
            {"jsonrpc": "2.0", "method": "x", "params": 5},
            {"jsonrpc": "2.0", "params": {}},
        ):
            with self.subTest(message=message):
                self.assertIsNone(server.handle(message))

    def test_unsupported_protocol_versions_get_the_servers_own(self):
        reply = self.rpc(self.server(), "initialize", {"protocolVersion": "1999-01-01"})
        self.assertEqual(reply["result"]["protocolVersion"], mcp_server.PROTOCOL_VERSION)

    def test_list_voices(self):
        reply = self.call(self.server(), "list_voices")
        self.assertFalse(reply["result"]["isError"])
        self.assertEqual(self.text(reply)["voices"][0]["name"], "Default")

    def test_synthesize_waits_saves_the_audio_and_reports_the_path(self):
        running = {"id": "t1", "status": "running", "message": "..."}
        client = StubClient([running, running, done()])
        reply = self.call(
            self.server(client), "synthesize", {"text": "こんにちは", "voice_id": "v", "seed": 3}
        )
        result = self.text(reply)
        self.assertEqual(Path(result["audio_path"]), self.folder / "rec-1.wav")
        self.assertEqual((result["duration"], result["seed"]), (1.25, 4))
        self.assertEqual((self.folder / "rec-1.wav").read_bytes(), b"RIFFaudio")
        self.assertEqual(
            client.calls[0],
            ("POST", "/v1/generate", {"text": "こんにちは", "voice_id": "v", "seed": 3}),
        )

    def test_synthesize_saves_to_the_requested_path(self):
        target = self.folder / "nested" / "out.wav"
        reply = self.call(
            self.server(StubClient([done()])),
            "synthesize",
            {"text": "a", "output_path": str(target)},
        )
        self.assertEqual(self.text(reply)["audio_path"], str(target))
        self.assertTrue(target.is_file())

    def test_a_failed_generation_is_a_tool_error(self):
        client = StubClient([{"id": "t1", "status": "failed", "message": "out of memory"}])
        reply = self.call(self.server(client), "synthesize", {"text": "a"})
        self.assertTrue(reply["result"]["isError"])
        self.assertIn("out of memory", reply["result"]["content"][0]["text"])

    def test_waiting_gives_up_and_names_the_task(self):
        client = StubClient([{"id": "t1", "status": "running"}])
        ticks = iter(range(0, 100000, 400))
        server = McpServer(
            client, sleep=lambda _: None, clock=lambda: next(ticks), folder=self.folder
        )
        reply = self.call(server, "synthesize", {"text": "a"})
        self.assertTrue(reply["result"]["isError"])
        self.assertIn("t1", reply["result"]["content"][0]["text"])

    def test_synthesize_needs_text(self):
        reply = self.call(self.server(), "synthesize", {"text": 5})
        self.assertTrue(reply["result"]["isError"])

    def test_batch_returns_the_task_id_and_passes_settings(self):
        client = StubClient()
        reply = self.call(
            self.server(client),
            "synthesize_batch",
            {"items": ["一", {"text": "二", "file_name": "b"}], "style_caption": "c", "ignored": 1},
        )
        self.assertEqual(self.text(reply), {"task_id": "t1"})
        self.assertEqual(
            client.calls[0],
            (
                "POST",
                "/v1/batch",
                {"items": ["一", {"text": "二", "file_name": "b"}], "style_caption": "c"},
            ),
        )

    def test_get_task(self):
        client = StubClient([done()])
        reply = self.call(self.server(client), "get_task", {"task_id": "t1"})
        self.assertEqual(self.text(reply)["status"], "completed")
        self.assertTrue(self.call(self.server(client), "get_task", {})["result"]["isError"])

    def test_api_errors_come_back_as_tool_errors(self):
        client = StubClient()
        client.fail = "Another task is running. (running task: t0)"
        reply = self.call(self.server(client), "list_voices")
        self.assertTrue(reply["result"]["isError"])
        self.assertIn("running task", reply["result"]["content"][0]["text"])

    def test_the_api_not_running_is_explained(self):
        with patch("urllib.request.urlopen", side_effect=ConnectionRefusedError("refused")):
            reply = self.call(McpServer(HttpClient(7863)), "list_voices")
        self.assertTrue(reply["result"]["isError"])
        text = reply["result"]["content"][0]["text"]
        self.assertIn("not reachable on port 7863", text)
        self.assertIn("Local API", text)

    def test_serve_reads_lines_and_writes_responses(self):
        lines = [
            json.dumps({"jsonrpc": "2.0", "id": 1, "method": "ping"}),
            "",
            json.dumps({"jsonrpc": "2.0", "method": "notifications/initialized"}),
            json.dumps([{"jsonrpc": "2.0", "id": 2, "method": "ping"}]),
        ]
        out = io.StringIO()
        self.server().serve(io.StringIO("\n".join(lines) + "\n"), out)
        replies = [json.loads(line) for line in out.getvalue().splitlines()]
        self.assertEqual(replies[0], {"jsonrpc": "2.0", "id": 1, "result": {}})
        self.assertEqual(replies[1], [{"jsonrpc": "2.0", "id": 2, "result": {}}])
        self.assertEqual(len(replies), 2)

    def test_initialize_gives_the_agent_guide_as_instructions(self):
        reply = self.rpc(self.server(), "initialize", {})
        instructions = reply["result"]["instructions"]
        self.assertIn("vocabulary/gasp.md", instructions)
        self.assertFalse(instructions.startswith("---"))

    def test_the_tag_tools_work_without_the_app(self):
        client = StubClient()
        client.fail = "not running"
        server = self.server(client)
        found = self.call(server, "search_tags", {"query": "sob", "limit": 3})["result"]
        self.assertFalse(found["isError"])
        self.assertTrue(found["content"][0]["text"].startswith("sob | tier"))
        review = self.text(self.call(server, "check_text", {"text": "[calm, gentle]はい。"}))
        self.assertIn("notes", review)
        guide = self.call(server, "read_guide", {"name": "vocabulary/pause"})["result"]
        self.assertTrue(guide["content"][0]["text"].startswith("# Pauses"))
        self.assertEqual(client.calls, [])

    def test_every_guide_exists(self):
        for name, path in mcp_server.GUIDES.items():
            with self.subTest(name):
                self.assertTrue(path.is_file(), path)

    def test_bad_tag_tool_arguments_are_tool_errors(self):
        server = self.server()
        for name, arguments in (
            ("search_tags", {"query": 3}),
            ("check_text", {"text": "はい", "situation": "dramatic"}),
            ("check_text", {"text": "はい", "seconds": -1}),
            ("read_guide", {"name": "../secrets"}),
            ("read_guide", {"name": "vocabulary/missing"}),
        ):
            with self.subTest(name=name, arguments=arguments):
                self.assertTrue(self.call(server, name, arguments)["result"]["isError"])

    def test_the_default_port_matches_the_apps(self):
        from irodori_tts.server.app import EXTERNAL_PORT

        self.assertEqual(mcp_server.DEFAULT_PORT, EXTERNAL_PORT)


if __name__ == "__main__":
    unittest.main()
