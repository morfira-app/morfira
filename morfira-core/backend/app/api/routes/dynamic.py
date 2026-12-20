"""Dynamic setup endpoints: POST /api/v1/x/{slug}.

Implemented as a catch-all route resolving against the SetupResolver per
request — new or changed setups are reachable immediately without any
route (re-)registration or restart (ADR-002). Auth and rate limit are
enforced per setup (`auth_mode`, `rate_limit`).

The setup's mode selects an execution mode from the registry (ADR-011);
this router serialises one normalised result — no mode branching."""

import json
import logging
from typing import Any, Literal

from fastapi import APIRouter, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, ConfigDict

from app.api.auth import require_api_key
from app.api.rate_limit import enforce_rate_limit
from app.autonomy import budgets
from app.core.errors import ApiError
from app.db.settings_service import get_settings_service
from app.gateway.execution import RESULT_EVENT, ExecutionMode, ExecutionResult, get_execution_mode
from app.gateway.executor import SetupInvocation
from app.gateway.guardrails_content import run_with_guardrails, stream_with_guardrails
from app.gateway.history import book_exchange
from app.gateway.resolver import ResolvedSetup, get_setup_resolver
from app.pluginkernel.contracts import ChatMessage

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/v1/x", tags=["setups"])


class MessageIn(BaseModel):
    role: Literal["system", "user", "assistant"]
    content: str


class InvokeIn(BaseModel):
    model_config = ConfigDict(extra="ignore")

    question: str | None = None
    messages: list[MessageIn] | None = None
    stream: bool = False
    session_id: str | None = None
    temperature: float | None = None
    max_tokens: int | None = None
    top_k: int | None = None


def _sse(payload: dict) -> str:
    return f"data: {json.dumps(payload, ensure_ascii=False)}\n\n"


def _input_messages(body: InvokeIn) -> list[ChatMessage]:
    if body.messages:
        return [ChatMessage(role=m.role, content=m.content) for m in body.messages]
    if body.question:
        return [ChatMessage(role="user", content=body.question)]
    raise ApiError(400, "MISSING_INPUT", "Provide either 'question' or 'messages'")


def _usage(result: ExecutionResult) -> dict[str, int]:
    return {
        "prompt_tokens": result.tokens_in,
        "completion_tokens": result.tokens_out,
        "total_tokens": result.tokens_in + result.tokens_out,
    }


@router.post("/{slug}")
async def invoke_setup(slug: str, body: InvokeIn, request: Request):
    setup = await get_setup_resolver().get(slug)
    if setup is None:
        raise ApiError(404, "SETUP_NOT_FOUND", f"Unknown setup '{slug}'")
    if setup.auth_mode != "public":
        await require_api_key(request)
    limit = (
        setup.rate_limit
        if setup.rate_limit is not None
        else get_settings_service().get_int("rate_limit_gateway_per_minute", 120)
    )
    enforce_rate_limit(request, f"setup:{slug}", limit)

    mode = get_execution_mode(setup.mode)
    if mode is None:
        raise ApiError(501, "MODE_NOT_AVAILABLE", f"Setup mode '{setup.mode}' is not available")

    block = await budgets.block_reason_global()
    if block is not None:
        raise ApiError(429, "BUDGET_EXCEEDED", block)

    messages = _input_messages(body)
    invocation = SetupInvocation(
        messages=messages,
        temperature=body.temperature,
        max_tokens=body.max_tokens,
        top_k=body.top_k,
    )

    if body.stream:
        return StreamingResponse(
            _stream(mode, setup, invocation, body.session_id, messages),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache"},
        )

    result = await run_with_guardrails(mode, setup, invocation)
    request.state.tokens_in = result.tokens_in
    request.state.tokens_out = result.tokens_out
    # Usage is always booked, even without a session (ADR-039). Under the slug as before — the
    # session
    # keeps showing which setup answered; the price is found by `usage.price_maps` via the
    # setup's model.
    await book_exchange(
        body.session_id,
        setup.slug,
        messages,
        result.content,
        result.tokens_in,
        result.tokens_out,
        usage_logged_in=result.usage_logged_in,
    )
    response: dict[str, Any] = {
        "setup": setup.slug,
        "answer": result.content,
        "finish_reason": result.finish_reason,
        "usage": _usage(result),
    }
    if result.agent_path is not None:
        response["agent_path"] = result.agent_path
    if result.tool_events is not None:
        response["tool_calls"] = result.tool_events
    if result.sources is not None:
        response["sources"] = result.sources
    if result.guardrail is not None:
        response["guardrail"] = result.guardrail  # N5: redaction report (counts only)
    if result.council is not None:
        response["council"] = result.council  # ADR-020: Einzelstimmen, Konsens/Dissens, Protokoll
    return response


async def _stream(
    mode: ExecutionMode,
    setup: ResolvedSetup,
    invocation: SetupInvocation,
    session_id: str | None,
    messages: list[ChatMessage],
):
    """Translate the mode's normalised event stream into Morfira Core SSE; the final
    `_result` becomes persistence + the `done` event."""
    async for event in stream_with_guardrails(mode, setup, invocation):
        if event.get("type") == RESULT_EVENT:
            result: ExecutionResult = event["result"]
            await book_exchange(
                session_id,
                setup.slug,
                messages,
                result.content,
                result.tokens_in,
                result.tokens_out,
                usage_logged_in=result.usage_logged_in,
            )
            done: dict[str, Any] = {
                "type": "done",
                "setup": setup.slug,
                "finish_reason": result.finish_reason,
                "usage": _usage(result),
            }
            if result.agent_path is not None:
                done["agent_path"] = result.agent_path
            if result.council is not None:
                done["council"] = result.council
            if result.guardrail is not None:
                # as without streaming: counters only (ADR-014/050)
                done["guardrail"] = result.guardrail
            yield _sse(done)
        else:
            yield _sse(event)
