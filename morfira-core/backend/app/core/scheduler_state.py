"""Heartbeat of the background loops (K1).

Core runs three permanent loops (sync, heartbeat, cleanup), started in the lifespan. Whether they
are alive
was **not determinable**: the task list is a local variable, and nowhere was there a
“last ticked” timestamp. The only clue was `agents.last_heartbeat_at` — but that
stays old even when the loop runs and simply no agent is due. A dead
loop and a quiet installation looked the same.

**Process-local, and that is right:** Core runs as one instance (ADR-004), and a
timestamp in the database would write on every tick to answer a question that concerns only
the running process. After a restart the table is empty — that is no gap,
but the truth: before the start, nothing has ticked in this process.

A tick means “the loop has begun its round”, not “the round was successful”. An
error in the tick is caught by the loop and logged; for the question “is it alive?” what counts is
that
it came around again.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime


@dataclass
class SchedulerTick:
    last_tick_at: datetime
    ticks: int


_ticks: dict[str, SchedulerTick] = {}


def tick(name: str) -> None:
    """The loop `name` reports its round."""
    vorher = _ticks.get(name)
    _ticks[name] = SchedulerTick(
        last_tick_at=datetime.now(UTC), ticks=(vorher.ticks + 1) if vorher else 1
    )


def snapshot() -> dict[str, SchedulerTick]:
    return dict(_ticks)


def reset() -> None:
    """For tests only — everyone gets a fresh process state."""
    _ticks.clear()
