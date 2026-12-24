"""Errors as the frontend translates them: `{"error": {"key", "params"}}`."""

from __future__ import annotations

from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from starlette.exceptions import HTTPException as StarletteHTTPException

from irodori_tts.desktop.messages import BusinessError, Message, error_message, message_json, t

from .tasks import DOWNLOAD_KINDS, TasksHeld


def busy_key(task: dict | None) -> str:
    """The refusal for a lane that runs this task."""
    return "api.busy_downloading" if task and task["kind"] in DOWNLOAD_KINDS else "api.busy"


class ErrorMessage(BaseModel):
    """A translation key and its parameters. A parameter may be an ErrorMessage itself."""

    key: str
    params: dict = {}


class ErrorBody(BaseModel):
    error: ErrorMessage


class ApiError(Exception):
    """A request answered with an error status."""

    def __init__(self, status: int, message: Message, **extra):
        super().__init__(str(message))
        self.status, self.message, self.extra = status, message, extra


def error_json(message) -> dict:
    """A message as `{"key", "params"}`; a plain text becomes the `api.text` message."""
    value = message_json(message)
    if isinstance(value, str):
        return {"key": "api.text", "params": {"text": value}}
    return value


def body(message, **extra) -> dict:
    return {"error": error_json(message), **extra}


STATUS_MESSAGES = {
    401: "api.unauthorized",
    403: "api.forbidden",
    404: "api.not_found",
    405: "api.method_not_allowed",
    413: "api.too_large",
}


def install(app: FastAPI) -> None:
    @app.exception_handler(ApiError)
    async def api_error(_request: Request, exc: ApiError):
        return JSONResponse(body(exc.message, **exc.extra), status_code=exc.status)

    @app.exception_handler(TasksHeld)
    async def held(_request: Request, exc: TasksHeld):
        extra = {"task_id": exc.task["id"]} if exc.task else {}
        return JSONResponse(body(t(busy_key(exc.task)), **extra), status_code=409)

    @app.exception_handler(BusinessError)
    async def business_error(_request: Request, exc: BusinessError):
        return JSONResponse(body(exc.message), status_code=400)

    @app.exception_handler(RequestValidationError)
    async def invalid_request(_request: Request, exc: RequestValidationError):
        problems = exc.errors()
        field = ".".join(str(part) for part in problems[0]["loc"][1:]) if problems else ""
        return JSONResponse(body(t("api.invalid_field", field=field or "body")), status_code=422)

    @app.exception_handler(StarletteHTTPException)
    async def http_error(_request: Request, exc: StarletteHTTPException):
        key = STATUS_MESSAGES.get(exc.status_code, "api.text")
        message = t(key) if key != "api.text" else t(key, text=str(exc.detail))
        return JSONResponse(body(message), status_code=exc.status_code, headers=exc.headers)

    @app.exception_handler(Exception)
    async def unexpected(_request: Request, exc: Exception):
        # Any other failure (a full disk, say) still answers with the shape of an error.
        return JSONResponse(body(error_message(exc)), status_code=500)
