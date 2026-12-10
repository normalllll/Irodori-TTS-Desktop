"""The external API's own uvicorn server, running in this process while the settings say so."""

from __future__ import annotations

import asyncio
import contextlib
import socket

from irodori_tts.desktop.messages import english, fmt, t

from .redaction import install_token_redaction
from .state import ServerState

HOST = "127.0.0.1"


def quiet_server_class():
    import uvicorn

    class Quiet(uvicorn.Server):
        """Leaves the process's signal handlers to the app's own server."""

        @contextlib.contextmanager
        def capture_signals(self):
            yield

    return Quiet


class ExternalServer:
    def __init__(self, server, task: asyncio.Task, port: int):
        self.server, self.task, self.port = server, task, port

    async def stop(self) -> None:
        self.server.should_exit = True
        with contextlib.suppress(asyncio.CancelledError, Exception):
            await asyncio.wait_for(self.task, 5)


def wanted_port(state: ServerState) -> int | None:
    settings = state.store.settings
    if not settings.get("api_enabled"):
        return None
    try:
        port = int(settings.get("api_port") or 0)
    except (TypeError, ValueError):
        port = 0
    return port if 0 < port < 65536 else None


async def stop_external(state: ServerState) -> None:
    running, state.external = state.external, None
    if running is not None:
        await running.stop()


async def sync_external(state: ServerState):
    """Start, move or stop the external API as the settings say. Returns what keeps it from
    listening (a message), or None."""
    import uvicorn

    from .app import create_external_app

    port = wanted_port(state)
    running = state.external
    if running is not None and running.port == port and not running.task.done():
        return None
    await stop_external(state)
    state.external_problem = None
    if port is None:
        return None
    # Another process may not share the port: bind it here, so a port in use is reported.
    listener = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    try:
        listener.bind((HOST, port))
        listener.listen(64)
    except OSError as exc:
        listener.close()
        problem = t(
            "settings_page.api_unavailable",
            port=state.store.settings.get("api_port"),
            reason=fmt(exc),
        )
        state.external_problem = problem
        state.log(english(problem))
        return problem
    config = uvicorn.Config(
        create_external_app(state, port),
        log_level="warning",
        access_log=False,
        lifespan="off",
    )
    install_token_redaction()
    server = quiet_server_class()(config)
    task = asyncio.get_running_loop().create_task(server.serve(sockets=[listener]))
    state.external = ExternalServer(server, task, port)
    return None
