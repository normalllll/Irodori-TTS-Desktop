"""python -m irodori_tts.server --host 127.0.0.1 --port 0 --token <t> --data-dir <dir>

Prints one line `{"event": "ready", "port": N}` on stdout once it listens; everything after
that on stdout and stderr is log."""

from __future__ import annotations

import argparse
import json
import os
import socket
import sys
from pathlib import Path

from irodori_tts import diagnostics


def parse_arguments(argv=None):
    parser = argparse.ArgumentParser(prog="python -m irodori_tts.server")
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", type=int, default=0)
    parser.add_argument("--token", default=os.environ.get("IRODORI_BACKEND_TOKEN"))
    parser.add_argument("--data-dir", type=Path)
    arguments = parser.parse_args(argv)
    if not arguments.token:
        parser.error("--token is required")
    return arguments


def main(argv=None) -> int:
    arguments = parse_arguments(argv)
    from irodori_tts.desktop.paths import REPO, default_data_root

    data_root = (arguments.data_dir or default_data_root()).resolve()
    diagnostics.install(data_root / "logs", "backend")

    from irodori_tts.desktop.resources import configure_environment, hide_child_consoles

    configure_environment(REPO)
    hide_child_consoles()

    import uvicorn

    from .app import create_app
    from .redaction import install_token_redaction
    from .state import ServerState

    listener = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    listener.bind((arguments.host, arguments.port))
    listener.listen(128)
    port = listener.getsockname()[1]

    class Server(uvicorn.Server):
        async def startup(self, sockets=None):
            await super().startup(sockets)
            if self.started:
                # The one line the app waits for; stdout carries only logs after it.
                sys.stdout.write(json.dumps({"event": "ready", "port": port}) + "\n")
                sys.stdout.flush()

    state = ServerState(data_root)
    config = uvicorn.Config(
        create_app(state, arguments.token),
        log_level="info",
        # Request lines would write the event stream's token query into the log.
        access_log=False,
        ws_ping_interval=20,
    )
    install_token_redaction()
    Server(config).run(sockets=[listener])
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
