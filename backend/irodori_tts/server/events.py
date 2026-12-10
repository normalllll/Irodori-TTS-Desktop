"""Task events for every connected WebSocket client."""

from __future__ import annotations

import asyncio
import contextlib

from irodori_tts.desktop.messages import plain_json

# A client that falls this far behind loses its oldest events instead of holding memory.
QUEUE_LIMIT = 2000


class EventHub:
    """Hands events to the clients' queues on the event loop, from any thread."""

    def __init__(self):
        self.loop: asyncio.AbstractEventLoop | None = None
        self.clients: set[asyncio.Queue] = set()

    def bind(self, loop: asyncio.AbstractEventLoop) -> None:
        self.loop = loop

    def subscribe(self) -> asyncio.Queue:
        queue = asyncio.Queue(QUEUE_LIMIT)
        self.clients.add(queue)
        return queue

    def unsubscribe(self, queue: asyncio.Queue) -> None:
        self.clients.discard(queue)

    def publish(self, message: dict) -> None:
        loop = self.loop
        if loop is None or loop.is_closed():
            return
        try:
            running = asyncio.get_running_loop()
        except RuntimeError:
            running = None
        if running is loop:
            self._deliver(message)
        else:
            with contextlib.suppress(RuntimeError):
                loop.call_soon_threadsafe(self._deliver, message)

    def _deliver(self, message: dict) -> None:
        for queue in list(self.clients):
            if queue.full():
                with contextlib.suppress(asyncio.QueueEmpty):
                    queue.get_nowait()
            queue.put_nowait(message)

    def task_event(self, task: dict, event: str, fields: dict) -> None:
        """`{task_id, kind, event, ...fields}`, messages as `{key, params}`."""
        self.publish(
            {**plain_json(fields), "task_id": task["id"], "kind": task["kind"], "event": event}
        )
