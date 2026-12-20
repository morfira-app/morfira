"""Running agent runs: registry, canceling, starting in the background (ADR-085).

Every **root run** — whether via a setup, the heartbeat, an event rule or the
new start endpoint — registers here and deregisters again at the end. The registry is
process-local: Core runs as one instance (ADR-004), and a run exists only in the process that
executes it; after a restart nothing is running anymore either.

**Canceling is cooperative, but not sluggish.** The executor waits for model and tool calls
via :func:`cancellable` — the signal ends the waiting call immediately, instead of waiting for the
next
iteration. What is canceled is the *inner* call, never the HTTP request that carries the run:
it gets an orderly answer (`409 RUN_CANCELLED`). Open approvals of the run are
withdrawn (`withdrawn`) — a human should not approve anything anymore that nobody wants anymore.
"""

from __future__ import annotations

import asyncio
import logging
import uuid
from collections.abc import Awaitable
from typing import Any

from app.agents.run_context import RunCancelled, RunHandle, current_run_handle

logger = logging.getLogger(__name__)

_active: dict[uuid.UUID, RunHandle] = {}
#: Runs started in the background — so that the garbage collector does not collect the tasks.
_background: set[asyncio.Task[Any]] = set()


def register(handle: RunHandle) -> None:
    _active[handle.run_id] = handle


def unregister(run_id: uuid.UUID) -> None:
    _active.pop(run_id, None)


def get(run_id: uuid.UUID) -> RunHandle | None:
    return _active.get(run_id)


def list_active() -> list[dict[str, Any]]:
    return [
        {
            "run_id": str(h.run_id),
            "agent": h.agent,
            "current_agent": h.current_agent or h.agent,
            "trigger": h.trigger,
            "responsible": h.responsible,
            "started_by": h.started_by,
            "started_at": h.started_at.isoformat(),
            "cancelling": h.cancelled,
        }
        for h in sorted(_active.values(), key=lambda h: h.started_at)
    ]


def reset() -> None:
    """For tests only."""
    _active.clear()


def check_cancelled() -> None:
    handle = current_run_handle.get()
    if handle is not None and handle.cancelled:
        raise RunCancelled(handle.run_id)


async def cancellable[T](awaitable: Awaitable[T]) -> T:
    """Waits for ``awaitable`` — or aborts as soon as the run is canceled."""
    handle = current_run_handle.get()
    if handle is None:
        return await awaitable
    check_cancelled()
    work: asyncio.Future[T] = asyncio.ensure_future(awaitable)
    stop: asyncio.Future[bool] = asyncio.ensure_future(handle.cancel_event.wait())
    pending: set[asyncio.Future[Any]] = {work, stop}
    try:
        await asyncio.wait(pending, return_when=asyncio.FIRST_COMPLETED)
    finally:
        stop.cancel()
    if work.done():
        return work.result()
    work.cancel()
    try:
        await work
    except (asyncio.CancelledError, Exception):
        pass
    raise RunCancelled(handle.run_id)


async def cancel(run_id: uuid.UUID, by: str) -> bool:
    """Cancels a running run. ``False`` if it is not (or no longer) running."""
    handle = _active.get(run_id)
    if handle is None:
        return False
    if not handle.cancelled:
        handle.cancelled_by = by
        handle.cancel_event.set()
    return True


async def withdraw_open_approvals(handle: RunHandle) -> None:
    """Called by the root run itself as soon as it ends canceled — after that no approval arises in
    this
    run anymore, so none is left behind."""
    try:
        from app.autonomy.approvals import withdraw_for_run  # local: no cycle

        await withdraw_for_run(handle.run_id, handle.cancelled_by or "unbekannt")
    except Exception:
        logger.warning("withdrawing approvals of run %s failed", handle.run_id, exc_info=True)


async def cancel_all(by: str) -> int:
    """Kill switch: cancel all running runs."""
    ids = list(_active)
    for run_id in ids:
        await cancel(run_id, by)
    return len(ids)


def spawn(coro: Awaitable[Any]) -> asyncio.Task[Any]:
    """Starts a run in the background and holds the task until it is finished."""
    task = asyncio.ensure_future(coro)
    _background.add(task)
    task.add_done_callback(_background.discard)
    return task
