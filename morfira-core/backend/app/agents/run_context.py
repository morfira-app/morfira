"""Identifier and control handle of the running agent run (ADR-084, ADR-085).

The executor assigns the identifier of a run **at the start** and stores it here; the ToolBinder
reads it when logging every tool call (`tool_executions.run_id`). Before, the
identifier only arose when booking at the end of the run, no tool call carried it, and the run
detail showed
always an empty tool chain (follow-up work from ADR-008).

In addition the **handle of the root run** (ADR-085): whoever wants to cancel a run needs it; the
executor checks it between the steps, the binder attaches its identifier and the
responsible person to every approval, so that a cancel can withdraw the open approvals of the run.

In the context instead of in a signature — like ``booking_source`` (ADR-071): a parameter would be
forgotten at the
next binding site. Subagents set their own identifier and restore that of the
parent run on leaving; they share the handle of the root run. Parallel
tool calls (``asyncio.gather``) inherit a copy of the context.

Deliberately without imports from the core: the binder (``app/tools``) reads here, the executor
(``app/agents``) writes — neither direction should have to load the other.
"""

from __future__ import annotations

import asyncio
import uuid
from contextvars import ContextVar
from dataclasses import dataclass, field
from datetime import UTC, datetime

current_agent_run: ContextVar[uuid.UUID | None] = ContextVar("current_agent_run", default=None)


@dataclass
class RunHandle:
    """A running root run: what is running, for whom, and the switch to cancel."""

    run_id: uuid.UUID
    agent: str
    trigger: str
    responsible: str | None
    started_at: datetime = field(default_factory=lambda: datetime.now(UTC))
    cancel_event: asyncio.Event = field(default_factory=asyncio.Event)
    cancelled_by: str | None = None
    current_agent: str | None = None  # who is working right now (root or subagent)
    #: ADR-086: the person who started the run (Morfira), otherwise ``None``.
    started_by: str | None = None
    #: ADR-086: approvals that arose in this run — a workflow step branches on them afterwards.
    approvals: list[str] = field(default_factory=list)
    #: ADR-102: Why the run read foreign text (empty = clean). A tainted run causes
    #: nothing more without asking back — no approval rule, only proposals in memory.
    befleckt: set[str] = field(default_factory=set)
    #: ADR-104: The wording with which the person started the run — it travels along with every call
    #: on behalf of the person, so that a template can show what the person asked for (Ü12).
    auftrag: str | None = None
    #: ADR-114: a dry run — calls that would change something are recorded here instead of executed.
    dry_run: bool = False
    dry_actions: list[dict[str, object]] = field(default_factory=list)
    #: ADR-116: the run this root run follows (repetition or continuation after an answer).
    previous_run_id: uuid.UUID | None = None

    @property
    def cancelled(self) -> bool:
        return self.cancel_event.is_set()


current_run_handle: ContextVar[RunHandle | None] = ContextVar("current_run_handle", default=None)


class RunCancelled(Exception):  # noqa: N818 — domain name, not an error in the usual sense
    """The run was canceled (ADR-085). Rises up to the root run, every level books itself
    as ``cancelled`` on the way."""
