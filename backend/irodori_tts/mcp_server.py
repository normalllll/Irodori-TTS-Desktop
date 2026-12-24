"""A stdio MCP server that generates speech through the desktop app's local HTTP API and
helps an agent write the tags of the text.

It speaks JSON-RPC 2.0 over stdin/stdout itself (one JSON message per line) and calls the API
with urllib, so it needs nothing beyond the standard library. Start it with
`python -m irodori_tts.mcp_server [--port N]`. Generation needs the app running with its
Local API switched on in Settings; the tag tools and guides work without it. The agent
guide skills/irodori-tts-desktop/SKILL.md is the server's instructions to the client.
"""

from __future__ import annotations

import argparse
import json
import sys
import tempfile
import time
import urllib.error
import urllib.request
from pathlib import Path

from irodori_tts.api_changes import (
    RENAMED_PARAMETERS,
    RENAMED_TOOLS,
    renamed,
    upgrade_note,
    version_problem,
)
from irodori_tts.desktop.tags.advice import SITUATIONS, review
from irodori_tts.desktop.tags.vocabulary import load_vocabulary
from irodori_tts.upstream import UPSTREAM_ROOT

DEFAULT_PORT = 7863
PROTOCOL_VERSION = "2024-11-05"
SUPPORTED_VERSIONS = ("2025-06-18", "2025-03-26", PROTOCOL_VERSION)
SERVER_INFO = {"name": "irodori-tts", "version": "0.2.0"}
# How long synthesize waits for its audio, and how often it asks.
WAIT_SECONDS = 900.0
POLL_SECONDS = 0.5
FINISHED = {"completed", "failed", "stopped", "interrupted"}
SKILL = Path(__file__).resolve().parents[2] / "skills/irodori-tts-desktop"
MODEL_SKILL = UPSTREAM_ROOT / "skills/irodori-tts"
# The guides read_guide serves, by name; vocabulary/<page> serves a page of the skill's index.
GUIDES = {
    "skill": SKILL / "SKILL.md",
    "tags": MODEL_SKILL / "references/tags.md",
    "adult": MODEL_SKILL / "references/adult.md",
    "captions": MODEL_SKILL / "references/captions.md",
    "voice": MODEL_SKILL / "references/voice.md",
    "running": MODEL_SKILL / "references/running.md",
    "upstream-skill": MODEL_SKILL / "SKILL.md",
    "tag-examples": UPSTREAM_ROOT / "docs/tag_examples.md",
    "training": UPSTREAM_ROOT / "docs/training.md",
}
FALLBACK_INSTRUCTIONS = (
    "Irodori TTS Desktop speaks Japanese. Tag the text in English before synthesizing: a "
    "delivery tag such as [calm, gentle] at the start and sound tags such as "
    "[soft inhalation] after punctuation; untagged text sounds flat. Call read_guide('skill') "
    "for the rules and check_text before synthesize."
)

SETTINGS_SCHEMA = {
    "lora_model_id": {
        "type": ["string", "null"],
        "description": "The id of a LoRA model from list_lora_models; omit it to speak with the base model.",
    },
    "voice_caption": {
        "type": "string",
        "description": (
            "Description of the voice to speak with; replaces the saved one. Cannot be "
            "combined with reference audio."
        ),
    },
    "style_caption": {
        "type": "string",
        "description": "Description of the delivery; replaces the saved one.",
    },
    "seed": {"type": "integer", "description": "Fixed seed; -1 for random."},
    "steps": {"type": "integer", "description": "Sampling steps."},
    "seconds": {"type": "number", "description": "Target length in seconds; 0 for automatic."},
    "duration_scale": {"type": "number"},
    "cfg_text": {"type": "number"},
    "cfg_voice": {"type": "number"},
    "cfg_style": {"type": "number"},
    "cfg_tag": {"type": "number"},
    "cfg_speaker": {"type": "number"},
    "speaker_strength": {"type": "number"},
    "trim_tail": {"type": "boolean"},
}
# The tool arguments passed on to the API as generation settings.
SETTING_NAMES = tuple(SETTINGS_SCHEMA)

TOOLS = [
    {
        "name": "list_lora_models",
        "description": (
            "List the LoRA models of the Irodori TTS Desktop app, trained and imported. A model "
            "that is not ready lacks its base model. Without one, the base model speaks."
        ),
        "inputSchema": {"type": "object", "properties": {}},
    },
    {
        "name": "list_base_models",
        "description": (
            "List the installed base models. The selected one speaks when no LoRA model is "
            "given; the user selects it in the app's settings."
        ),
        "inputSchema": {"type": "object", "properties": {}},
    },
    {
        "name": "synthesize",
        "description": (
            "Generate Japanese speech for one text and wait for it. Returns the path of the "
            "saved WAV file and its duration. Omitted settings use the settings saved for "
            "the LoRA model in the app. Only one task runs at a time. Tag the text first and run check_text "
            "on it: untagged text sounds flat."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "text": {"type": "string", "description": "The Japanese text to speak."},
                "output_path": {
                    "type": "string",
                    "description": "Where to save the WAV; a temporary file when omitted.",
                },
                **SETTINGS_SCHEMA,
            },
            "required": ["text"],
        },
    },
    {
        "name": "synthesize_batch",
        "description": (
            "Start generating many texts as one task and return its task id at once; follow it "
            "with get_task. Each text becomes one record in the app's history."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "items": {
                    "type": "array",
                    "description": (
                        "Texts, or objects with text and optional voice_caption, style_caption, "
                        "file_name."
                    ),
                    "items": {
                        "anyOf": [
                            {"type": "string"},
                            {
                                "type": "object",
                                "properties": {
                                    "text": {"type": "string"},
                                    "voice_caption": {"type": "string"},
                                    "style_caption": {"type": "string"},
                                    "file_name": {"type": "string"},
                                },
                                "required": ["text"],
                            },
                        ]
                    },
                },
                **SETTINGS_SCHEMA,
            },
            "required": ["items"],
        },
    },
    {
        "name": "get_task",
        "description": "The status, progress and finished records of a task.",
        "inputSchema": {
            "type": "object",
            "properties": {"task_id": {"type": "string"}},
            "required": ["task_id"],
        },
    },
]


TOOLS += [
    {
        "name": "search_tags",
        "description": (
            "Find tag wordings the model knows: descriptions of its training data whose words "
            "start with every word of the query, most frequent (tier 1) first. Use it for a "
            "nuance the guides' lists lack. Adult vocabulary only with adult=true."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "English words, such as 'shaky sob'."},
                "kind": {
                    "type": "string",
                    "enum": ["tone", "sound", "pause"],
                    "description": "tone: delivery tags; sound and pause: event tags.",
                },
                "family": {
                    "type": "string",
                    "description": "A vocabulary page name, such as 'gasp' or 'narration'.",
                },
                "adult": {"type": "boolean", "description": "Include adult-scene vocabulary."},
                "max_tier": {
                    "type": "integer",
                    "enum": [1, 2, 3],
                    "description": "3 also returns rare wordings; default 2.",
                },
                "combinations": {
                    "type": "boolean",
                    "description": "Include wordings that join two with 'and' or 'with'.",
                },
                "limit": {"type": "integer", "description": "Default 30, at most 200."},
            },
            "required": ["query"],
        },
    },
    {
        "name": "check_text",
        "description": (
            "Review a tagged text before synthesizing it: broken or invented tags, wordings "
            "the model rarely or never saw (with frequent ones near them), adult vocabulary "
            "outside an adult scene, a missing delivery tag, sounds inside a word, and the "
            "number of tags against what the situation and length usually carry."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "text": {"type": "string"},
                "situation": {
                    "type": "string",
                    "enum": list(SITUATIONS),
                    "description": (
                        "plain: narration, announcements, talk; acted: characters and "
                        "emotional speech; breathy: whispered, close-mic, intimate; adult: "
                        "adult scenes. Default acted."
                    ),
                },
                "seconds": {
                    "type": "number",
                    "description": "Expected length; estimated from the text when omitted.",
                },
            },
            "required": ["text"],
        },
    },
    {
        "name": "read_guide",
        "description": (
            "Read a guide on writing the text: skill (the rules and the vocabulary index), "
            "tags, adult, captions, voice, running, tag-examples, upstream-skill, training, or "
            "vocabulary/<page> for a page of the index. Read one when it is needed, not all."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {"name": {"type": "string"}},
            "required": ["name"],
        },
    },
]


def guide_path(name: str) -> Path | None:
    if name.startswith("vocabulary/"):
        page = name.removeprefix("vocabulary/").removesuffix(".md")
        if page.replace("-", "").isalnum():
            return SKILL / "vocabulary" / f"{page}.md"
        return None
    return GUIDES.get(name)


def instructions() -> str:
    """What changed, then the agent guide without its front matter, for the client to keep in
    context."""
    try:
        text = GUIDES["skill"].read_text(encoding="utf-8")
    except OSError:
        text = FALLBACK_INSTRUCTIONS
    if text.startswith("---"):
        text = text.split("---", 2)[2]
    return f"{upgrade_note()}\n\n{text.strip()}"


class ToolError(Exception):
    """A tool call that failed; its message goes back to the model as the tool's result."""


class HttpClient:
    """Calls the app's API."""

    def __init__(self, port: int):
        self.port = port
        self.base = f"http://127.0.0.1:{port}"

    def open(self, method: str, path: str, body=None):
        data = None if body is None else json.dumps(body).encode("utf-8")
        request = urllib.request.Request(
            self.base + path,
            data=data,
            method=method,
            headers={"Content-Type": "application/json"},
        )
        try:
            with urllib.request.urlopen(request, timeout=30) as response:
                return response.status, response.read()
        except urllib.error.HTTPError as exc:
            return exc.code, exc.read()
        except (urllib.error.URLError, OSError) as exc:
            reason = getattr(exc, "reason", exc)
            raise ToolError(
                f"The Irodori TTS Desktop local API is not reachable on port {self.port} "
                f"({reason}). Start the app and switch on Local API in Settings."
            ) from exc

    def json(self, method: str, path: str, body=None):
        status, raw = self.open(method, path, body)
        try:
            answer = json.loads(raw.decode("utf-8"))
        except ValueError:
            answer = {"error": raw.decode("utf-8", "replace")}
        if status >= 400:
            message = answer.get("error", f"HTTP {status}") if isinstance(answer, dict) else answer
            if status == 409 and isinstance(answer, dict) and answer.get("task_id"):
                message = f"{message} (running task: {answer['task_id']})"
            raise ToolError(str(message))
        return answer

    def download(self, path: str) -> bytes:
        status, raw = self.open("GET", path)
        if status != 200:
            raise ToolError(f"Could not fetch the audio (HTTP {status}).")
        return raw


def failure(message: str) -> dict:
    return {"content": [{"type": "text", "text": message}], "isError": True}


def check_arguments(tool: dict, arguments: dict) -> None:
    """Refuse an argument the tool does not have: leaving it out would do something else than
    was asked for."""
    accepted = tool["inputSchema"]["properties"]
    unknown = [name for name in arguments if name not in accepted]
    for name in unknown:
        if RENAMED_PARAMETERS.get(name) in accepted:
            raise ToolError(renamed("argument", name, RENAMED_PARAMETERS[name]))
    if unknown:
        raise ToolError(
            f"Unknown argument: {', '.join(unknown)}. {tool['name']} accepts: "
            f"{', '.join(accepted) or 'no arguments'}. Nothing was run."
        )


def settings_of(arguments: dict) -> dict:
    return {name: arguments[name] for name in SETTING_NAMES if arguments.get(name) is not None}


class McpServer:
    def __init__(
        self, client, *, sleep=time.sleep, clock=time.monotonic, folder: Path | None = None
    ):
        self.client = client
        self.sleep, self.clock = sleep, clock
        self.folder = folder

    def check_version(self) -> None:
        """Refuse an app of another API version: it would ignore or refuse what is sent."""
        if problem := version_problem(self.client.json("GET", "/v1/status").get("api_version")):
            raise ToolError(problem)

    # Tools

    def list_lora_models(self, arguments):
        self.check_version()
        return self.client.json("GET", "/v1/lora-models")

    def list_base_models(self, arguments):
        self.check_version()
        return self.client.json("GET", "/v1/base-models")

    def synthesize(self, arguments):
        text = arguments.get("text")
        if not isinstance(text, str):
            raise ToolError("text must be a string.")
        self.check_version()
        started = self.client.json("POST", "/v1/generate", {"text": text, **settings_of(arguments)})
        task = self.wait(started["task_id"])
        if task["status"] != "completed":
            raise ToolError(f"Generation {task['status']}: {task.get('message', '')}")
        record = task["records"][0]
        audio = self.client.download(record["audio_url"])
        path = self.audio_path(arguments.get("output_path"), record["id"])
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(audio)
        return {
            "audio_path": str(path),
            "duration": record.get("duration"),
            "seed": record.get("seed"),
            "task_id": task["id"],
        }

    def synthesize_batch(self, arguments):
        items = arguments.get("items")
        if not isinstance(items, list):
            raise ToolError("items must be a list.")
        self.check_version()
        return self.client.json("POST", "/v1/batch", {"items": items, **settings_of(arguments)})

    def get_task(self, arguments):
        task_id = arguments.get("task_id")
        if not isinstance(task_id, str) or not task_id:
            raise ToolError("task_id must be a string.")
        self.check_version()
        return self.client.json("GET", f"/v1/tasks/{task_id}")

    def search_tags(self, arguments):
        query = arguments.get("query")
        if not isinstance(query, str):
            raise ToolError("query must be a string.")
        limit = arguments.get("limit", 30)
        max_tier = arguments.get("max_tier", 2)
        if not isinstance(limit, int) or not isinstance(max_tier, int):
            raise ToolError("limit and max_tier must be integers.")
        found = load_vocabulary().search(
            query,
            kind=arguments.get("kind"),
            family=arguments.get("family"),
            adult=bool(arguments.get("adult")),
            max_tier=max_tier,
            combos=bool(arguments.get("combinations")),
            limit=max(1, min(limit, 200)),
        )
        if not found:
            return "No wording matches. Try fewer or shorter words, or a higher max_tier."
        # One line a wording keeps a long list cheap to read.
        return "\n".join(
            f"{entry.en} | tier {entry.tier} | {entry.kind} | {entry.family}" for entry in found
        )

    def check_text(self, arguments):
        text = arguments.get("text")
        if not isinstance(text, str):
            raise ToolError("text must be a string.")
        seconds = arguments.get("seconds")
        if seconds is not None and (not isinstance(seconds, int | float) or seconds <= 0):
            raise ToolError("seconds must be a positive number.")
        try:
            return review(text, arguments.get("situation", "acted"), seconds)
        except ValueError as exc:
            raise ToolError(str(exc)) from exc

    def read_guide(self, arguments):
        name = arguments.get("name")
        path = guide_path(name) if isinstance(name, str) else None
        if path is None:
            raise ToolError(
                f"Unknown guide: {name}. Guides: {', '.join(GUIDES)}, vocabulary/<page>."
            )
        try:
            return path.read_text(encoding="utf-8")
        except OSError as exc:
            raise ToolError(f"The guide {name} is not in this copy of the app.") from exc

    def wait(self, task_id: str) -> dict:
        deadline = self.clock() + WAIT_SECONDS
        while True:
            task = self.client.json("GET", f"/v1/tasks/{task_id}")
            if task["status"] in FINISHED:
                return task
            if self.clock() >= deadline:
                raise ToolError(
                    f"Still running after {WAIT_SECONDS:.0f} s; follow task {task_id} with get_task."
                )
            self.sleep(POLL_SECONDS)

    def audio_path(self, requested, record_id: str) -> Path:
        if requested:
            return Path(requested).expanduser()
        folder = self.folder or Path(tempfile.gettempdir()) / "irodori-tts-mcp"
        return folder / f"{record_id}.wav"

    # JSON-RPC

    def call_tool(self, params: dict) -> dict:
        name = params.get("name")
        if name in RENAMED_TOOLS:
            return failure(renamed("tool", name, RENAMED_TOOLS[name]))
        tool = next((tool for tool in TOOLS if tool["name"] == name), None)
        if tool is None:
            raise RpcError(-32602, f"Unknown tool: {name}")
        arguments = params.get("arguments") or {}
        if not isinstance(arguments, dict):
            raise RpcError(-32602, "arguments must be an object.")
        try:
            check_arguments(tool, arguments)
            result = getattr(self, name)(arguments)
        except ToolError as exc:
            return failure(str(exc))
        # A guide is markdown and goes as it is; anything else as JSON.
        text = (
            result if isinstance(result, str) else json.dumps(result, ensure_ascii=False, indent=2)
        )
        return {
            "content": [{"type": "text", "text": text}],
            "isError": False,
        }

    def dispatch(self, method: str, params: dict):
        match method:
            case "initialize":
                version = params.get("protocolVersion")
                return {
                    "protocolVersion": version
                    if version in SUPPORTED_VERSIONS
                    else PROTOCOL_VERSION,
                    "capabilities": {"tools": {}},
                    "serverInfo": SERVER_INFO,
                    "instructions": instructions(),
                }
            case "ping":
                return {}
            case "tools/list":
                return {"tools": TOOLS}
            case "tools/call":
                return self.call_tool(params)
        raise RpcError(-32601, f"Method not found: {method}")

    def handle(self, message):
        """The response to one JSON-RPC message, None for a notification."""
        if isinstance(message, dict) and "id" not in message:
            # A notification never gets an answer, however malformed.
            return None
        if not isinstance(message, dict) or message.get("jsonrpc") != "2.0":
            return error_response(None, -32600, "Invalid request.")
        identifier = message.get("id")
        method = message.get("method")
        params = message.get("params") or {}
        if not isinstance(method, str) or not isinstance(params, dict):
            return error_response(identifier, -32600, "Invalid request.")
        try:
            return {"jsonrpc": "2.0", "id": identifier, "result": self.dispatch(method, params)}
        except RpcError as exc:
            return error_response(identifier, exc.code, str(exc))
        except Exception as exc:
            return error_response(identifier, -32603, f"Internal error: {exc}")

    def handle_line(self, line: str):
        try:
            message = json.loads(line)
        except ValueError:
            return error_response(None, -32700, "Parse error.")
        if isinstance(message, list):
            replies = [reply for item in message if (reply := self.handle(item)) is not None]
            return replies or None
        return self.handle(message)

    def serve(self, stdin, stdout):
        for line in stdin:
            if not line.strip():
                continue
            reply = self.handle_line(line)
            if reply is not None:
                stdout.write(json.dumps(reply, ensure_ascii=False) + "\n")
                stdout.flush()


class RpcError(Exception):
    def __init__(self, code: int, message: str):
        super().__init__(message)
        self.code = code


def error_response(identifier, code: int, message: str) -> dict:
    return {"jsonrpc": "2.0", "id": identifier, "error": {"code": code, "message": message}}


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description="Irodori TTS Desktop MCP server (stdio).")
    parser.add_argument("--port", type=int, default=DEFAULT_PORT, help="the app's Local API port")
    arguments = parser.parse_args(argv)
    for stream in (sys.stdin, sys.stdout):
        stream.reconfigure(encoding="utf-8")
    McpServer(HttpClient(arguments.port)).serve(sys.stdin, sys.stdout)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
