"""Locale-neutral business messages, translated from the shared JSON catalogs."""

from __future__ import annotations

import json
import os
import threading
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path

from .moved_messages import MOVED

LANGUAGES = ("en", "zh_CN")
# The translations shared with the web frontend: one folder per language and one file per
# namespace (the first part of a key), nested by the remaining dots of the key.
LOCALES = Path(__file__).resolve().parents[1] / "locales"
_FOLDERS = {"en": "en", "zh_CN": "zh-CN"}
# The server sets the language from its settings; the workers it starts inherit it.
LANGUAGE_VARIABLE = "IRODORI_LANGUAGE"
_language = (
    os.environ.get(LANGUAGE_VARIABLE) if os.environ.get(LANGUAGE_VARIABLE) in LANGUAGES else "zh_CN"
)
# A language for the renders of one thread (the external API's English answers).
_local = threading.local()


@lru_cache(maxsize=2)
def catalog(language) -> dict[str, str]:
    """{dotted key: template}. A counted message is held as <key>_one and <key>_other."""
    messages = {}

    def add(prefix, node):
        for name, value in node.items():
            if isinstance(value, dict):
                add(f"{prefix}{name}.", value)
            else:
                messages[prefix + name] = value

    for path in sorted((LOCALES / _FOLDERS[language]).glob("*.json")):
        add(f"{path.stem}.", json.loads(path.read_text(encoding="utf-8")))
    return messages


def _template(language, key, count):
    """The template of key in language, in the plural form for count; None when it has none."""
    messages = catalog(language)
    if key in messages:
        return messages[key]
    other = messages.get(f"{key}_other")
    if other is None:
        return None
    form = "one" if language == "en" and count == 1 else "other"
    return messages.get(f"{key}_{form}", other)


def language() -> str:
    """The language of this process's messages."""
    return _language


def set_language(language: str) -> None:
    global _language
    if language not in LANGUAGES:
        raise ValueError(f"Unsupported language: {language}")
    _language = language


def render(message, language=None):
    """The message as text in `language` (the process's language when None)."""
    if language is None:
        return _render(message)
    previous = getattr(_local, "language", None)
    _local.language = language
    try:
        return _render(message)
    finally:
        _local.language = previous


def english(value) -> str:
    """Text for logs and the external API, which always speak English."""
    return render(value, "en") if isinstance(value, Message) else str(value)


def _render(message):
    # Persisted records can outlive a catalog key or its placeholders (an older or newer
    # app wrote them). Rendering never raises: it falls back to the key or raw template.
    known = catalog("en")
    plural = message.key not in known and f"{message.key}_other" in known
    if message.key not in known and not plural:
        return message.key
    # The plural count may arrive formatted (fmt(n)); plural selection needs a plain int.
    count = message.params.get("n", message.params.get("count", -1))
    count = count.value if isinstance(count, Formatted) else count
    try:
        count = int(count)
    except (TypeError, ValueError):
        count = -1
    template = _template(getattr(_local, "language", None) or _language, message.key, count)
    if template is None:
        template = _template("en", message.key, count)
    if template is None:
        return message.key
    params = {
        key: str(value) if isinstance(value, (Message, Formatted)) else value
        for key, value in message.params.items()
    }
    if plural:
        params["count"] = max(count, 0)
    try:
        return template.format(**params)
    except (KeyError, IndexError, ValueError, TypeError, AttributeError):
        return template


@dataclass(frozen=True)
class Formatted:
    value: object
    spec: str = ""
    conversion: int = -1

    def __str__(self):
        if self.conversion == 114:
            return format(repr(self.value), self.spec)
        if self.conversion == 97:
            return format(ascii(self.value), self.spec)
        return format(str(self.value) if isinstance(self.value, Message) else self.value, self.spec)


def fmt(value, spec="", conversion=-1):
    if isinstance(value, BaseException):
        value = error_message(value)
    if not isinstance(value, (int, float, str, Message)):
        value = str(value)
    return Formatted(value, spec, conversion)


class Message(str):
    """A string-compatible message that retains its key until the display boundary."""

    def __new__(cls, key, **params):
        obj = super().__new__(cls, "")
        obj.key, obj.params = key, params
        # A real initial string keeps JSON consumers interoperable; persistence
        # retains the key separately for rendering in another language.
        obj = super().__new__(cls, render(obj))
        obj.key, obj.params = key, params
        return obj

    def __str__(self):
        return render(self)

    def __add__(self, other):
        return t("common.concatenate", p0=self, p1=other)

    def __radd__(self, other):
        return t("common.concatenate", p0=other, p1=self)


def t(key, **params):
    return Message(key, **params)


class BusinessError(ValueError):
    def __init__(self, message):
        self.message = message
        super().__init__(str(message))

    def __str__(self):
        return str(self.message)


def error_message(error):
    """What a user is told of a failure. The app's own errors and the system's (a full disk) say
    what is wrong; the text of any other exception is about code and stays in the log."""
    if hasattr(error, "message"):
        return error.message
    if isinstance(error, OSError):
        return str(error)
    if "out of memory" in str(error).lower():
        return t("worker.the_current_task_ran_out_of_gpu")
    return t("worker.unexpected_error")


def pack(value):
    if isinstance(value, Formatted):
        return {"$format": pack(value.value), "spec": value.spec, "conversion": value.conversion}
    if isinstance(value, Message):
        return {"$message": value.key, "params": {k: pack(v) for k, v in value.params.items()}}
    if isinstance(value, dict):
        return {k: pack(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [pack(v) for v in value]
    return value


def unpack(value):
    if isinstance(value, dict):
        if "$format" in value:
            return fmt(unpack(value["$format"]), value["spec"], value["conversion"])
        if "$message" in value:
            key = value["$message"]
            return t(
                MOVED.get(key, key), **{k: unpack(v) for k, v in value.get("params", {}).items()}
            )
        return {k: unpack(v) for k, v in value.items()}
    if isinstance(value, list):
        return [unpack(v) for v in value]
    return value


def persist(value):
    """Keep existing readable fields and attach message identity as metadata."""
    if isinstance(value, dict):
        result = {k: persist(v) for k, v in value.items()}
        messages = {}
        for key, item in value.items():
            if isinstance(item, Message):
                result[key] = str(item)
                # Names and model inputs become user data at their creation boundary.
                if key not in {
                    "name",
                    "lora_model",
                    "text",
                    "voice_caption",
                    "style_caption",
                    "file_name",
                    "path",
                }:
                    messages[key] = pack(item)
        if messages:
            result["_i18n"] = {"format": "irodori.messages.v1", "fields": messages}
        return result
    if isinstance(value, (list, tuple)):
        return [persist(v) for v in value]
    return str(value) if isinstance(value, (Message, Formatted)) else value


def known(value) -> bool:
    """Whether every message in value has a translation."""
    if isinstance(value, Formatted):
        return known(value.value)
    if not isinstance(value, Message):
        return True
    messages = catalog("en")
    return (value.key in messages or f"{value.key}_other" in messages) and all(
        known(param) for param in value.params.values()
    )


def restore(value):
    if isinstance(value, dict):
        metadata = value.get("_i18n")
        localized = isinstance(metadata, dict) and metadata.get("format") == "irodori.messages.v1"
        result = {k: restore(v) for k, v in value.items() if not (localized and k == "_i18n")}
        if localized:
            for key, message in (metadata.get("fields") or {}).items():
                try:
                    found = unpack(message)
                except (KeyError, TypeError, AttributeError):
                    continue
                # A message that has no translation any more keeps the text it was written with.
                if known(found) or not isinstance(result.get(key), str):
                    result[key] = found
        return result
    if isinstance(value, list):
        return [restore(v) for v in value]
    return value


def message_json(value):
    """A message as the web frontend translates it: {"key", "params"}. A parameter that is a
    message itself is nested the same way; a formatted number arrives already formatted. A
    plain string (an unexpected error's text) stays a string."""
    if isinstance(value, Message):
        return {"key": value.key, "params": {k: _param_json(v) for k, v in value.params.items()}}
    return str(value)


def _param_json(value):
    if isinstance(value, Formatted):
        if value.spec or value.conversion != -1:
            return str(value)
        return _param_json(value.value)
    if isinstance(value, Message):
        return message_json(value)
    if isinstance(value, (int, float, str, bool)) or value is None:
        return value
    return str(value)


def plain_json(value):
    """A value read back with `restore`, with every message in it as `message_json`."""
    if isinstance(value, Message):
        return message_json(value)
    if isinstance(value, Formatted):
        return str(value)
    if isinstance(value, dict):
        return {k: plain_json(v) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [plain_json(v) for v in value]
    return value
