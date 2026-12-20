"""Execution-mode registry (ADR-011) — the seam toward the ``pipeline_step``
contract.

A setup's ``mode`` selects an :class:`ExecutionMode` from a named registry
instead of an ``if mode == …`` switch duplicated across the executors and both
routers. Every mode produces a normalised :class:`ExecutionResult` (fields the
mode does not use stay ``None``) and a normalised SSE-event stream, so the
routers serialise **one** shape — no mode branching.

Built-in modes register themselves on import of ``execution_modes`` (same
discipline as the event/rule action registries); new modes are additive.
"""

from __future__ import annotations

from collections.abc import AsyncIterator, Awaitable, Callable
from dataclasses import dataclass
from typing import Any

from app.gateway.executor import SetupInvocation
from app.gateway.resolver import ResolvedSetup


@dataclass
class ExecutionResult:
    """Normalised outcome of any mode. Unused fields stay ``None``/empty."""

    content: str
    finish_reason: str = "stop"
    tokens_in: int = 0
    tokens_out: int = 0
    sources: list[dict] | None = None  # rag
    tool_events: list[dict] | None = None  # tool_calling / agent
    agent_path: list[str] | None = None  # agent
    guardrail: dict | None = None  # N5 (ADR-014): redaction report, e.g. {"input": {"email": 2}}
    # ADR-020: individual voices per round, consensus/dissent, budget, failures
    council: dict | None = None
    # ADR-039: Has the mode already booked its usage itself (`agent_runs`/`council_runs`)?
    # Then `chat_history` holds only the conversation, and the global budget does not count it
    # twice.
    usage_logged_in: str | None = None


# A mode's SSE stream yields normalised event dicts. The terminal event is
# ``{"type": "_result", "result": ExecutionResult}``; on failure a mode yields
# ``{"type": "error", "code": ..., "message": ...}`` and stops (no result).
StreamEvent = dict[str, Any]
RunFn = Callable[[ResolvedSetup, SetupInvocation], Awaitable[ExecutionResult]]
StreamFn = Callable[[ResolvedSetup, SetupInvocation], AsyncIterator[StreamEvent]]

RESULT_EVENT = "_result"


@dataclass(frozen=True)
class ExecutionMode:
    name: str
    run: RunFn
    stream: StreamFn


_MODES: dict[str, ExecutionMode] = {}


def register_execution_mode(mode: ExecutionMode) -> None:
    _MODES[mode.name] = mode


def get_execution_mode(name: str) -> ExecutionMode | None:
    return _MODES.get(name)


def execution_mode_names() -> list[str]:
    return sorted(_MODES)
