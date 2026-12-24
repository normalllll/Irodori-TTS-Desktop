"""The FastAPI applications: the app's own (token, CORS, events) and the external API."""

from __future__ import annotations

import asyncio
import contextlib
import hmac
import json
from contextlib import asynccontextmanager
from urllib.parse import urlsplit

from fastapi import Depends, FastAPI, Request, WebSocket, WebSocketDisconnect
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException
from starlette.requests import ClientDisconnect

from irodori_tts.api_changes import RENAMED_PARAMETERS, renamed
from irodori_tts.desktop import APP_VERSION
from irodori_tts.desktop.messages import BusinessError, english, t

from . import errors
from .errors import ApiError, busy_key
from .routes import ROUTERS
from .routes.external import external_only, known_parameters
from .routes.external import router as external_router
from .state import ServerState
from .tasks import TasksHeld

ORIGINS = ["http://tauri.localhost", "tauri://localhost", "http://localhost:1420"]
EXTERNAL_PORT = 7863
MAX_BODY = 2 * 1024 * 1024


def bearer_dependency(token: str):
    expected = f"Bearer {token}".encode()

    def require_token(request: Request) -> None:
        given = request.headers.get("authorization", "").encode()
        if not hmac.compare_digest(given, expected):
            raise ApiError(401, t("api.unauthorized"))

    return require_token


def create_app(state: ServerState, token: str, *, poll: bool = True) -> FastAPI:
    """The app's backend. Every route needs `Authorization: Bearer <token>`; the event
    stream takes the token as `/events?token=`."""

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        state.hub.bind(asyncio.get_running_loop())
        if poll:
            for lane in state.lanes:
                lane.start_polling()
        from .external import sync_external

        await sync_external(state)
        try:
            yield
        finally:
            from .external import stop_external

            await stop_external(state)
            for lane in state.lanes:
                await lane.close()

    app = FastAPI(
        title="Irodori TTS Desktop backend",
        version=APP_VERSION,
        lifespan=lifespan,
        # The schema is exported by scripts/export_openapi.py, not served.
        openapi_url=None,
    )
    app.state.server = state
    app.state.external = False
    app.add_middleware(
        CORSMiddleware,
        allow_origins=ORIGINS,
        allow_methods=["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
        allow_headers=["Authorization", "Content-Type", "Range"],
        expose_headers=["Content-Range", "Accept-Ranges", "Content-Length"],
    )
    errors.install(app)
    auth = [Depends(bearer_dependency(token))]
    # The app's own routes first: /v1/tasks/busy is not a task id.
    for router in ROUTERS:
        app.include_router(router, dependencies=auth)
    app.include_router(external_router, dependencies=auth)

    @app.websocket("/events")
    async def events(socket: WebSocket):
        given = socket.query_params.get("token", "").encode()
        if not hmac.compare_digest(given, token.encode()):
            await socket.close(code=4401)
            return
        await socket.accept()
        queue = state.hub.subscribe()
        try:
            receiver = asyncio.create_task(_drain(socket))
            while True:
                getter = asyncio.create_task(queue.get())
                done, _pending = await asyncio.wait(
                    {getter, receiver}, return_when=asyncio.FIRST_COMPLETED
                )
                if receiver in done:
                    getter.cancel()
                    break
                await socket.send_text(json.dumps(getter.result(), ensure_ascii=False))
        except (WebSocketDisconnect, RuntimeError):
            pass
        finally:
            state.hub.unsubscribe(queue)
            with contextlib.suppress(Exception):
                receiver.cancel()

    return app


async def _drain(socket: WebSocket) -> None:
    """Read (and ignore) what the client sends, to notice when it goes away."""
    with contextlib.suppress(WebSocketDisconnect, RuntimeError):
        while True:
            await socket.receive_text()


def allowed_host(header: str | None, port: int) -> bool:
    """Only requests addressed to this machine's loopback name: a page on another site that
    resolves its own name to 127.0.0.1 is refused."""
    if not header:
        return False
    try:
        parts = urlsplit("//" + header)
        host, given = parts.hostname, parts.port
    except ValueError:
        return False
    return host in {"127.0.0.1", "localhost", "::1"} and given in (None, port)


def create_external_app(state: ServerState, port: int = EXTERNAL_PORT) -> FastAPI:
    """The external API: no token, but only for requests addressed to localhost, and only
    JSON bodies (a web page cannot send JSON to another site without asking first). Errors
    are `{"error": "<English text>"}`."""
    app = FastAPI(title="Irodori TTS Desktop local API", version=APP_VERSION, openapi_url=None)
    app.state.server = state
    app.state.external = True

    def failure(status: int, message, **extra) -> JSONResponse:
        return JSONResponse(
            {"error": english(message), **extra},
            status_code=status,
            headers={"Cache-Control": "no-store"},
        )

    def refused(request: Request) -> JSONResponse | None:
        if not allowed_host(request.headers.get("host"), port):
            return failure(403, t("api.forbidden"))
        if request.method in {"POST", "PUT", "PATCH"}:
            content_type = request.headers.get("content-type", "").lower()
            if not content_type.startswith("application/json"):
                return failure(400, t("api.invalid_json"))
        return None

    @app.middleware("http")
    async def protect(request: Request, call_next):
        # A request without a valid length does not get past the HTTP server.
        if int(request.headers.get("content-length", 0)) > MAX_BODY:
            return failure(413, t("api.too_large"))
        # Read before anything answers: a connection closed with unread data is reset, and the
        # client gets a connection error instead of the answer.
        with contextlib.suppress(ClientDisconnect):
            await request.body()
        response = refused(request) or await call_next(request)
        response.headers.setdefault("Cache-Control", "no-store")
        return response

    @app.exception_handler(ApiError)
    async def api_error(_request, exc: ApiError):
        return failure(exc.status, exc.message, **exc.extra)

    @app.exception_handler(BusinessError)
    async def business_error(_request, exc: BusinessError):
        return failure(400, exc.message)

    @app.exception_handler(TasksHeld)
    async def held(_request, exc: TasksHeld):
        return failure(
            409, t(busy_key(exc.task)), **({"task_id": exc.task["id"]} if exc.task else {})
        )

    @app.exception_handler(RequestValidationError)
    async def invalid_request(_request, exc: RequestValidationError):
        problems = exc.errors()
        unknown = next((p["loc"][-1] for p in problems if p["type"] == "extra_forbidden"), None)
        if unknown in RENAMED_PARAMETERS:
            return failure(400, renamed("parameter", unknown, RENAMED_PARAMETERS[unknown]))
        if unknown is not None:
            return failure(400, t("api.unknown_parameter", name=str(unknown)))
        location = problems[0]["loc"] if problems else ()
        if problems and problems[0].get("type") == "json_invalid" or location[1:] == ():
            return failure(400, t("api.invalid_json"))
        field = ".".join(str(part) for part in location[1:])
        return failure(400, t("api.invalid_field", field=field))

    @app.exception_handler(StarletteHTTPException)
    async def http_error(_request, exc: StarletteHTTPException):
        key = errors.STATUS_MESSAGES.get(exc.status_code)
        return failure(exc.status_code, t(key) if key else str(exc.detail))

    @app.exception_handler(Exception)
    async def unexpected(_request, exc: Exception):
        # Any other failure (a full disk, say) still answers the client.
        return failure(500, str(exc))

    checked = [Depends(known_parameters)]
    app.include_router(external_router, dependencies=checked)
    app.include_router(external_only, dependencies=checked)
    return app
