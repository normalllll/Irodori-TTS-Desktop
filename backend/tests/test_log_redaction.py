"""The session token stays out of the server's log."""

from __future__ import annotations

import logging
import unittest

from irodori_tts.server.redaction import install_token_redaction

TOKEN = "3b1ada4c80381e20ba195d50740ee37a96270ee6bdcc5de7dce45e63bf3e4260"


class Capture(logging.Handler):
    def __init__(self):
        super().__init__()
        self.lines: list[str] = []
        self.records: list[logging.LogRecord] = []

    def emit(self, record):
        self.records.append(record)
        self.lines.append(record.getMessage())


class TokenRedactionTests(unittest.TestCase):
    def setUp(self):
        install_token_redaction()
        self.capture = Capture()
        for name in ("uvicorn.error", "uvicorn.access"):
            logger = logging.getLogger(name)
            level = logger.level
            logger.setLevel(logging.INFO)
            logger.addHandler(self.capture)
            self.addCleanup(logger.setLevel, level)
            self.addCleanup(logger.removeHandler, self.capture)

    def test_a_websocket_handshake_comes_out_without_its_token(self):
        logging.getLogger("uvicorn.error").info(
            '%s - "WebSocket %s" [accepted]', "127.0.0.1:60665", f"/events?token={TOKEN}"
        )
        self.assertEqual(
            self.capture.lines, ['127.0.0.1:60665 - "WebSocket /events?token=\u2026" [accepted]']
        )

    def test_other_parameters_and_the_argument_count_are_kept(self):
        logging.getLogger("uvicorn.access").info(
            '%s - "%s %s HTTP/%s" %d', "client", "GET", f"/a?token={TOKEN}&x=1", "1.1", 200
        )
        [record] = self.capture.records
        self.assertEqual(len(record.args), 5)
        self.assertEqual(record.getMessage(), 'client - "GET /a?token=\u2026&x=1 HTTP/1.1" 200')

    def test_a_token_in_the_message_itself_is_rewritten(self):
        logging.getLogger("uvicorn.error").warning(f"rejected /events?token={TOKEN}")
        logging.getLogger("uvicorn.error").warning("rejected ?token=%s", TOKEN)
        self.assertEqual(
            self.capture.lines, ["rejected /events?token=\u2026", "rejected ?token=\u2026"]
        )


if __name__ == "__main__":
    unittest.main()
