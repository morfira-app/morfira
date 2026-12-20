"""Start and answer an agent run — shared by administration (ADR-085) and the
bridge to Morfira (ADR-086).

Three answer forms: ``wait`` (answer with identifier, costs and approvals), ``stream`` (events
as SSE, ``done`` at the end) and ``background`` (immediately ``202`` with the identifier). The costs
come
from exactly the bookings that the budget counts (``collect_bookings``, ADR-071) — as in the
gateway.
"""

from __future__ import annotations

import asyncio
import json
import logging
import uuid
from collections.abc import AsyncIterator, Sequence
from typing import Any, Literal

from fastapi.responses import JSONResponse, StreamingResponse

from app.agents import befleckung, person_memory, runs
from app.agents.executor import AgentRunResult, execute_agent
from app.agents.registry import ResolvedAgent
from app.autonomy.usage import usage_with_cost
from app.autonomy.usage_context import BookingRef, collect_bookings, start_collecting
from app.core.errors import ApiError
from app.pluginkernel.contracts import ChatMessage

logger = logging.getLogger(__name__)

RunMode = Literal["wait", "stream", "background"]


async def result_body(
    run_id: uuid.UUID, result: AgentRunResult, refs: list[BookingRef]
) -> dict[str, Any]:
    return {
        "run_id": str(run_id),
        "answer": result.content,
        "finish_reason": result.finish_reason,
        "agent_path": result.agent_path,
        "tool_calls": result.tool_events,
        "usage": await usage_with_cost(result.tokens_in, result.tokens_out, refs),
        "output_valid": result.output_valid,
        "output_error": result.output_error,
        # ADR-086: approvals requested in this run — a workflow step branches on them afterwards.
        "approvals": result.approvals,
        # ADR-114: a dry run, and what it recorded instead of executing.
        "dry_run": result.dry_run,
        "dry_actions": result.dry_actions,
        # ADR-117: the run ended with a question to the responsible person.
        "question": result.question,
    }


def _sse(event: dict[str, Any]) -> str:
    return f"data: {json.dumps(event, ensure_ascii=False)}\n\n"


async def respond(
    agent: ResolvedAgent,
    question: str,
    mode: RunMode,
    *,
    trigger: str,
    person: str,
    started_by: str | None = None,
    history: Sequence[tuple[str, str]] = (),
    people: frozenset[str] = frozenset(),
    history_clean: bool = False,
    dry_run: bool = False,
    previous_run_id: uuid.UUID | None = None,
    run_id: uuid.UUID | None = None,
) -> Any:
    """``history`` is the conversation up to here as ``(role, text)`` — the caller keeps the
    thread, the core receives it per run (ADR-095). Without a history as before: one question.

    ``people`` are the names of the other accounts (ADR-101): they apply to the content rule of
    memory **in this run** and are stored nowhere.

    ``history_clean`` is assured by the caller if no earlier answer in the history read foreign text
    (ADR-102); otherwise a history with answers counts as tainted."""
    run_id = run_id or uuid.uuid4()
    messages = [ChatMessage(role=role, content=text) for role, text in history]
    messages.append(ChatMessage(role="user", content=question))

    async def mit_namen(emit: Any) -> AgentRunResult:
        # Set within the task of the run — so the names travel along wherever the run
        # branches, and end with it.
        token = person_memory.current_people.set(people)
        # ADR-102: if the caller says that its history contains no foreign text, it does not taint
        # the
        # run; without that assurance a history with answers counts as tainted.
        sauber = befleckung.verlauf_sauber.set(history_clean)
        try:
            return await execute_agent(
                agent,
                messages,
                trigger=trigger,
                run_id=run_id,
                emit=emit,
                started_by=started_by,
                dry_run=dry_run,
                previous_run_id=previous_run_id,
            )
        finally:
            befleckung.verlauf_sauber.reset(sauber)
            person_memory.current_people.reset(token)

    def start(emit: Any = None) -> Any:
        return mit_namen(emit)

    if mode == "wait":
        with collect_bookings() as refs:
            result = await start()
        return await result_body(run_id, result, refs)

    if mode == "background":

        async def background() -> None:
            try:
                await start()
            except ApiError as exc:
                logger.info("background run %s ended: %s", run_id, exc.code)

        runs.spawn(background())
        return JSONResponse(status_code=202, content={"run_id": str(run_id)})

    async def stream() -> AsyncIterator[str]:
        queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue()
        refs = start_collecting()  # the run inherits the collector when the task is created
        task = runs.spawn(start(queue.put_nowait))
        finished = False
        try:
            yield _sse({"type": "run", "run_id": str(run_id), "agent": agent.name})
            while True:
                getter = asyncio.ensure_future(queue.get())
                done, _ = await asyncio.wait({task, getter}, return_when=asyncio.FIRST_COMPLETED)
                if getter in done:
                    yield _sse(getter.result())
                    continue
                getter.cancel()
                while not queue.empty():
                    yield _sse(queue.get_nowait())
                break
            finished = True
            try:
                yield _sse({"type": "done", **await result_body(run_id, task.result(), refs)})
            except ApiError as exc:
                yield _sse({"type": "error", "code": exc.code, "message": exc.message})
        finally:
            if not finished:
                # The client is gone (window closed, connection dropped): whoever is watching
                # started the run
                # — without them it does not continue (ADR-085).
                await runs.cancel(run_id, f"{person}:verbindung")

    return StreamingResponse(
        stream(), media_type="text/event-stream", headers={"Cache-Control": "no-cache"}
    )
