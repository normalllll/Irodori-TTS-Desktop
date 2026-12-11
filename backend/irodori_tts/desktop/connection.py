"""Can this computer reach the download source? A light request, not a download.

Only Hugging Face publishes a status page (status.huggingface.co, Better Stack format); it tells
a problem of Hugging Face itself from a network that cannot get there. A mirror passes requests
on to Hugging Face, so its problems show there too.
"""

from __future__ import annotations

import time
from urllib.parse import urlsplit

from irodori_tts.desktop.messages import t

from .base_models import default_catalog_base

STATUS_URL = "https://status.huggingface.co/index.json"
TIMEOUT = 5.0


def reason(exc: Exception):
    """A short, readable cause for a failed request."""
    import httpx

    text = str(exc).lower()
    if isinstance(exc, httpx.TimeoutException):
        return t("connection.timeout")
    if "getaddrinfo" in text or "name or service" in text or "nodename" in text:
        return t("connection.no_dns")
    if "certificate" in text or "ssl" in text:
        return t("connection.certificate")
    return t("connection.unreachable")


def network_cause(exc: BaseException):
    """The readable cause when exc, or an error that led to it, is a failed connection (not an
    answer from the server); None otherwise."""
    seen = set()
    current = exc
    while current is not None and id(current) not in seen:
        seen.add(id(current))
        if _is_network(current):
            return reason(current)
        current = current.__cause__ or current.__context__
    return None


def _is_network(exc: BaseException) -> bool:
    import socket
    import ssl

    import httpx

    if isinstance(exc, httpx.TransportError | socket.gaierror | ssl.SSLError | TimeoutError):
        return True
    if isinstance(exc, ConnectionError):
        return True
    try:
        import requests
    except ImportError:
        return False
    return isinstance(exc, requests.ConnectionError | requests.Timeout)


def hub_status(client) -> str | None:
    """'operational', 'degraded', 'downtime' (Hugging Face's own report), or None."""
    try:
        data = client.get(STATUS_URL).json()
    except Exception:
        return None
    attributes = (data.get("data") or {}).get("attributes") or {}
    return attributes.get("aggregate_state")


def check_urls(settings) -> tuple[str, ...]:
    """The metadata requests a download from the chosen source makes first: the Hugging Face
    API's, and ModelScope's when ModelScope sends the files."""
    from .resources import MODELSCOPE, hub_endpoint, hub_source

    repo = default_catalog_base().repo
    urls = [f"{hub_endpoint(settings)}/api/models/{repo}"]
    if hub_source(settings) == "modelscope":
        urls.append(f"{MODELSCOPE}/api/v1/models/{repo}")
    return tuple(urls)


def check_hub(urls: tuple[str, ...]) -> dict:
    """{"host", "reachable", "latency_ms", "reason", "status"}: the requests in turn, answered
    for the first host that fails, else for the last one, with Hugging Face's official status
    when that page answers. Never raises: the page waits for this answer, and a failure without
    one left it checking for good."""
    result = {}
    for url in urls:
        host = urlsplit(url).hostname or url
        try:
            result = {"host": host, **_check_url(url)}
        except Exception as exc:
            result = {"host": host, "reachable": False, "latency_ms": None, "reason": reason(exc)}
        if not result["reachable"]:
            break
    try:
        import httpx

        with httpx.Client(timeout=TIMEOUT, follow_redirects=True) as client:
            result["status"] = hub_status(client)
    except Exception:
        result["status"] = None
    return result


def _check_url(url: str) -> dict:
    import httpx

    with httpx.Client(timeout=TIMEOUT, follow_redirects=True) as client:
        start = time.monotonic()
        try:
            response = client.get(url)
            latency = round((time.monotonic() - start) * 1000)
            if response.status_code != 200:
                return {
                    "reachable": False,
                    "latency_ms": latency,
                    "reason": t("connection.http_status", code=response.status_code),
                }
            return {"reachable": True, "latency_ms": latency, "reason": None}
        except Exception as exc:
            return {"reachable": False, "latency_ms": None, "reason": reason(exc)}
