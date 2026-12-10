"""Keeps the session token out of the log: uvicorn writes a WebSocket handshake with its
query string, which carries the token."""

from __future__ import annotations

import logging
import re

LOGGERS = ("uvicorn", "uvicorn.error", "uvicorn.access", "uvicorn.asgi")
_TOKEN = re.compile(r"(\btoken=)[^&\s\"']+")


def redact(text: str) -> str:
    return _TOKEN.sub("\\1\u2026", text)


class RedactToken(logging.Filter):
    """Rewrites `token=<value>` in a record; the arguments keep their number and order, which
    some formatters rely on."""

    def filter(self, record: logging.LogRecord) -> bool:
        if "token=" not in record.getMessage():
            return True
        if isinstance(record.args, tuple):
            record.args = tuple(
                redact(value) if isinstance(value, str) else value for value in record.args
            )
        message = record.getMessage()
        if redact(message) != message:
            record.msg, record.args = redact(message), ()
        return True


_FILTER = RedactToken()


def install_token_redaction() -> None:
    """Call after a `uvicorn.Config`, which sets up the loggers."""
    for name in LOGGERS:
        logging.getLogger(name).addFilter(_FILTER)
