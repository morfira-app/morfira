"""Built-in execution modes (ADR-011).

Each mode wraps an existing executor and exposes the normalised
``run``/``stream`` pair the registry expects. Registering here (on import)
keeps the executors free of registry knowledge and lets new modes be added
additively. Imported once at app startup (``app.main``) to self-register.
"""

from __future__ import annotations

import asyncio
import logging
import uuid
from collections.abc import AsyncIterator, Callable, Coroutine
from typing import Any

from app.agents.executor import AgentRunResult, run_agent_setup
from app.core.errors import ApiError
from app.gateway.council import CouncilOutcome, run_council
from app.gateway.execution import (
    RESULT_EVENT,
    ExecutionMode,
    ExecutionResult,
    StreamEvent,
    register_execution_mode,
)
from app.gateway.executor import (
    SetupInvocation,
    prepare_setup,
    run_tool_setup,
)
from app.gateway.resolver import ResolvedSetup
from app.llm import factory

logger = logging.getLogger(__name__)


def _result_event(result: ExecutionResult) -> StreamEvent:
    return {"type": RESULT_EVENT, "result": result}


# --- rag / passthrough: a single LLM completion (real token streaming) ---


async def _completion_run(setup: ResolvedSetup, invocation: SetupInvocation) -> ExecutionResult:
    prepared = await prepare_setup(setup, invocation)
    result = await factory.complete(
        prepared.model_name, prepared.messages, prepared.temperature, prepared.max_tokens
    )
    return ExecutionResult(
        content=result.content,
        finish_reason=result.finish_reason,
        tokens_in=result.tokens_in,
        tokens_out=result.tokens_out,
        sources=prepared.sources,
    )


async def _completion_stream(
    setup: ResolvedSetup, invocation: SetupInvocation
) -> AsyncIterator[StreamEvent]:
    prepared = await prepare_setup(setup, invocation)
    if prepared.sources is not None:
        yield {"type": "sources", "sources": prepared.sources}
    parts: list[str] = []
    tokens_in: int | None = None
    tokens_out: int | None = None
    try:
        async for chunk in factory.stream(
            prepared.model_name, prepared.messages, prepared.temperature, prepared.max_tokens
        ):
            if chunk.delta:
                parts.append(chunk.delta)
                yield {"type": "token", "token": chunk.delta}
            if chunk.done:
                tokens_in = chunk.tokens_in
                tokens_out = chunk.tokens_out
    except ApiError as exc:
        # A rejection with a reason — e.g. from PII protection (`PII_BLOCKED`, `PII_UNRESOLVED`,
        # ADR-050) — stays recognizable as such, instead of being absorbed into the general
        # `LLM_ERROR`.
        yield {"type": "error", "code": exc.code, "message": exc.message}
        return
    except Exception:
        logger.exception("setup streaming failed for %r", setup.slug)
        yield {"type": "error", "code": "LLM_ERROR", "message": "LLM call failed"}
        return
    yield _result_event(
        ExecutionResult(
            content="".join(parts),
            tokens_in=tokens_in or 0,
            tokens_out=tokens_out or 0,
            sources=prepared.sources,
        )
    )


# --- tool_calling: run the tool loop to completion, then replay events ---


async def _tool_run(setup: ResolvedSetup, invocation: SetupInvocation) -> ExecutionResult:
    loop = await run_tool_setup(setup, invocation)
    return ExecutionResult(
        content=loop.content,
        finish_reason=loop.finish_reason,
        tokens_in=loop.tokens_in,
        tokens_out=loop.tokens_out,
        tool_events=loop.tool_events,
    )


async def _tool_stream(
    setup: ResolvedSetup, invocation: SetupInvocation
) -> AsyncIterator[StreamEvent]:
    loop = await run_tool_setup(setup, invocation)
    for event in loop.tool_events:
        yield {"type": "tool_call", **event}
    if loop.content:
        yield {"type": "token", "token": loop.content}
    yield _result_event(
        ExecutionResult(
            content=loop.content,
            finish_reason=loop.finish_reason,
            tokens_in=loop.tokens_in,
            tokens_out=loop.tokens_out,
            tool_events=loop.tool_events,
        )
    )


# --- agent: hierarchical run with live events while it executes ---


def _agent_result(result: AgentRunResult) -> ExecutionResult:
    return ExecutionResult(
        content=result.content,
        finish_reason=result.finish_reason,
        tokens_in=result.tokens_in,
        tokens_out=result.tokens_out,
        tool_events=result.tool_events,
        agent_path=result.agent_path,
        usage_logged_in="agent_runs",  # the executor books every run itself (ADR-039)
    )


async def _agent_run(setup: ResolvedSetup, invocation: SetupInvocation) -> ExecutionResult:
    return _agent_result(await run_agent_setup(setup, invocation))


async def _agent_stream(
    setup: ResolvedSetup, invocation: SetupInvocation
) -> AsyncIterator[StreamEvent]:
    async for event in _runner_stream(run_agent_setup, setup, invocation):
        yield event


# --- agent_chain: Agenten nacheinander (ADR-087) ---


async def _chain_run(setup: ResolvedSetup, invocation: SetupInvocation) -> ExecutionResult:
    from app.agents.chain import run_chain  # local: the chain imports the executor

    return _agent_result(await run_chain(setup, invocation))


async def _chain_stream(
    setup: ResolvedSetup, invocation: SetupInvocation
) -> AsyncIterator[StreamEvent]:
    from app.agents.chain import run_chain

    async for event in _runner_stream(run_chain, setup, invocation):
        yield event


async def _runner_stream(
    runner: Callable[..., Coroutine[Any, Any, AgentRunResult]],
    setup: ResolvedSetup,
    invocation: SetupInvocation,
) -> AsyncIterator[StreamEvent]:
    queue: asyncio.Queue[dict] = asyncio.Queue()
    task = asyncio.create_task(runner(setup, invocation, emit=queue.put_nowait))
    getter = asyncio.create_task(queue.get())
    root_run: str | None = None
    finished = False
    try:
        while True:
            done, _ = await asyncio.wait({task, getter}, return_when=asyncio.FIRST_COMPLETED)
            if getter in done:
                event = getter.result()
                if event.get("type") == "agent_start" and event.get("depth") == 0:
                    # With a chain (ADR-087) this is the run of the station currently working.
                    root_run = event.get("run_id")
                yield event
                getter = asyncio.create_task(queue.get())
                continue
            while not queue.empty():
                yield queue.get_nowait()
            break
        finished = True
    finally:
        getter.cancel()
        if not finished and not task.done():
            # The client has left the stream: the run stops too, instead of unobserved continuing to
            # call model and tools (ADR-085; before, it ran on to the end).
            from app.agents import runs  # local: no cycle

            if root_run is not None:
                # The run books `cancelled` and reports RUN_CANCELLED — a chain (ADR-087) ends
                # on that, instead of starting the next station.
                if not await runs.cancel(uuid.UUID(root_run), "client:verbindung"):
                    task.cancel()  # between two stations: start no further one
            else:
                task.cancel()
    try:
        result: AgentRunResult = task.result()
    except ApiError as exc:
        yield {"type": "error", "code": exc.code, "message": exc.message}
        return
    except Exception:
        logger.exception("agent streaming failed for %r", setup.slug)
        yield {"type": "error", "code": "AGENT_ERROR", "message": "Agent run failed"}
        return
    # ADR-087: If the agent has already streamed its answer, it does not come a second time.
    if result.content and not result.streamed:
        yield {"type": "token", "token": result.content}
    yield _result_event(_agent_result(result))


# --- council: mehrere Rollen beraten dieselbe Frage (ADR-020) ---


def _council_result(outcome: CouncilOutcome) -> ExecutionResult:
    return ExecutionResult(
        content=outcome.content,
        finish_reason="stop",
        tokens_in=outcome.tokens_in,
        tokens_out=outcome.tokens_out,
        # As with the `rag` mode: what the deliberation rests on belongs in the same place as
        # there — otherwise every consumer would have to know two places.
        sources=outcome.sources or None,
        council=outcome.as_dict(),
        usage_logged_in="council_runs",  # the run books its real cost itself (ADR-039)
    )


async def _council_run(setup: ResolvedSetup, invocation: SetupInvocation) -> ExecutionResult:
    return _council_result(await run_council(setup, invocation))


async def _council_stream(
    setup: ResolvedSetup, invocation: SetupInvocation
) -> AsyncIterator[StreamEvent]:
    """Live events per member while the council is in session.

    The same shape as ``_agent_stream``: the run pushes events into a queue, the
    generator emits them until the run ends. It matters even more here than with the agent —
    a five-member council over three rounds otherwise leaves a user sitting for minutes in front of
    an
    empty box.
    """
    queue: asyncio.Queue[dict] = asyncio.Queue()
    task = asyncio.create_task(run_council(setup, invocation, emit=queue.put_nowait))
    getter = asyncio.create_task(queue.get())
    try:
        while True:
            done, _ = await asyncio.wait({task, getter}, return_when=asyncio.FIRST_COMPLETED)
            if getter in done:
                yield getter.result()
                getter = asyncio.create_task(queue.get())
                continue
            while not queue.empty():
                yield queue.get_nowait()
            break
    finally:
        getter.cancel()
    try:
        outcome: CouncilOutcome = task.result()
    except ApiError as exc:
        yield {"type": "error", "code": exc.code, "message": exc.message}
        return
    except Exception:
        logger.exception("council streaming failed for %r", setup.slug)
        yield {"type": "error", "code": "COUNCIL_ERROR", "message": "Council run failed"}
        return
    if outcome.content:
        yield {"type": "token", "token": outcome.content}
    yield _result_event(_council_result(outcome))


def register_builtin_execution_modes() -> None:
    register_execution_mode(ExecutionMode("rag", _completion_run, _completion_stream))
    register_execution_mode(ExecutionMode("passthrough", _completion_run, _completion_stream))
    register_execution_mode(ExecutionMode("tool_calling", _tool_run, _tool_stream))
    register_execution_mode(ExecutionMode("agent", _agent_run, _agent_stream))
    register_execution_mode(ExecutionMode("council", _council_run, _council_stream))
    register_execution_mode(ExecutionMode("agent_chain", _chain_run, _chain_stream))


register_builtin_execution_modes()
