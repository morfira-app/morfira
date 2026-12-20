"""OpenAI-compatible gateway (strategic direction 1): passthrough + RAG mode.

`model` is resolved against the model registry; from Phase 5 on it may
also reference a setup slug (ADR-002). Morfira Core extensions: `session_id`
persists the exchange into chat_history, `collection` enables RAG
(context as system message, `sources` in the response).
"""

import json
import logging
import time
import uuid
from typing import Any, Literal

from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import StreamingResponse
from pydantic import BaseModel, ConfigDict, Field

from app.api.auth import SCOPE_ACT_AS, SCOPE_ADMIN, require_api_key
from app.api.rate_limit import rate_limit
from app.autonomy import budgets
from app.autonomy.event_log import EXPORT_LIMIT_MAX as EVENT_LIMIT_MAX
from app.autonomy.event_log import events_for_morfira, notification_routes
from app.autonomy.usage import EXPORT_LIMIT_MAX, export_for_morfira, usage_with_cost
from app.autonomy.usage_context import (
    BookingContext,
    collect_bookings,
    restore,
    snapshot,
    start_collecting,
)
from app.core.errors import ApiError
from app.db.settings_service import get_settings_service
from app.gateway.datenschutz_lage import datenschutz_lage
from app.gateway.execution import RESULT_EVENT, ExecutionMode, get_execution_mode
from app.gateway.executor import SetupInvocation
from app.gateway.guardrails_content import run_with_guardrails, stream_with_guardrails
from app.gateway.history import book_exchange
from app.gateway.resolver import ResolvedSetup, get_setup_resolver
from app.knowledge.acl import UNRESTRICTED, current_principal
from app.knowledge.anchor_rename import rename_anchors
from app.knowledge.anchors import is_rename_target
from app.knowledge.migration import embedder_overview
from app.knowledge.retriever import retrieve
from app.llm import factory
from app.llm.model_registry import get_model_registry
from app.maintenance.ops import ops_kurzfassung
from app.pluginkernel.contracts import ChatMessage, ToolCall
from app.prompts.language import answer_instruction
from app.tracing import span

logger = logging.getLogger(__name__)

router = APIRouter(
    prefix="/v1",
    tags=["openai"],
    dependencies=[
        Depends(require_api_key),
        Depends(rate_limit("gateway", "rate_limit_gateway_per_minute", 120)),
    ],
)


class ChatMessageIn(BaseModel):
    # `tool` = a tool result (with tool_call_id); an assistant turn may carry tool_calls and null
    # content. Both belong to an OpenAI function-calling loop driven by a client (pass-through).
    role: Literal["system", "user", "assistant", "tool"]
    # `content` may be a plain string or an OpenAI multimodal block array (text + image_url) — the
    # latter lets a vision request (ai_vision_extract) pass through Core to a multimodal model.
    content: str | list[dict[str, Any]] | None = None
    tool_call_id: str | None = None
    tool_calls: list[dict[str, Any]] | None = None


class ChatCompletionIn(BaseModel):
    model_config = ConfigDict(extra="ignore")

    model: str
    messages: list[ChatMessageIn] = Field(min_length=1)
    stream: bool = False
    temperature: float | None = None
    max_tokens: int | None = None
    # Function-calling pass-through (transparent proxy): a client may supply its own OpenAI-format
    # `tools` (e.g. the Morfira builder agent). Honoured only on the passthrough path (a
    # registry model), where the client owns the tool loop; setups compose their tools server-side.
    tools: list[dict[str, Any]] | None = None
    tool_choice: Any | None = None
    # Morfira Core extensions: persist the exchange under this session;
    # `collection` enables the RAG mode (Phase 4; setups follow in Phase 5).
    session_id: str | None = None
    collection: str | None = None
    top_k: int | None = None


def _parse_incoming_tool_calls(raw: list[dict[str, Any]] | None) -> tuple[ToolCall, ...]:
    """OpenAI-format client tool_calls → internal ToolCall (function-calling pass-through)."""
    calls: list[ToolCall] = []
    for tc in raw or []:
        fn = tc.get("function", {})
        args = fn.get("arguments")
        try:
            arguments = json.loads(args) if isinstance(args, str) and args else (args or {})
        except json.JSONDecodeError:
            arguments = {"_raw": args}
        calls.append(ToolCall(id=tc.get("id", ""), name=fn.get("name", ""), arguments=arguments))
    return tuple(calls)


def _to_chat_message(m: "ChatMessageIn") -> ChatMessage:
    return ChatMessage(
        role=m.role,
        content=m.content if m.content is not None else "",
        tool_call_id=m.tool_call_id,
        tool_calls=_parse_incoming_tool_calls(m.tool_calls),
    )


@router.get("/morfira/setup-status")
async def setup_status(request: Request) -> dict[str, Any]:
    """Morfira extension: what the setup status in Morfira asks about this connection.

    Two questions a caller cannot answer by itself: does *its own*
    key carry ``act_as`` — without it Core ignores the end-user identity and every Apps user is
    anonymous — and does the knowledge base rank by meaning, or by a demo embedder's letter count.
    Only the caller's own scopes are reported, never anyone else's.

    On top of that the privacy situation (ADR-052): which models and setups leave the house and how
    they are protected — Apps classifies Core as local and shows them in the “KI-Verbrauch” (AI
    usage)
    tab.

    And the operating state (ADR-064) — **only** for Morfira's server (``act_as``) and
    administration (``admin``): it names disk, migrations and key situation, and an ordinary
    key has no need to know that."""
    scopes = [str(scope) for scope in getattr(request.state, "scopes", ())]
    status: dict[str, Any] = {
        "identity": {
            "subject": getattr(request.state, "principal", None),
            "scopes": scopes,
            "act_as": SCOPE_ACT_AS in scopes,
        },
        "knowledge": {"collections": await embedder_overview()},
        "privacy": await datenschutz_lage(),
    }
    if {SCOPE_ACT_AS, SCOPE_ADMIN} & set(scopes):
        status["operations"] = await ops_kurzfassung()
    return status


@router.get("/morfira/usage")
async def morfira_usage(
    request: Request,
    after: str | None = Query(default=None, max_length=200),
    limit: int = Query(default=500, ge=1, le=EXPORT_LIMIT_MAX),
) -> dict[str, Any]:
    """Morfira extension: Core's **own** runs, so that Morfira can form a total without
    double counting (ADR-071, Apps ADR 0463).

    Morfira counts every call it sends itself (origin ``apps``); here is everything
    else — heartbeats, MCP accesses, internal calls, administration, foreign keys —, per booking
    with origin, identifier, tokens and cost in ``currency``. ``after`` is the mark of the last
    booking fetched (``<ISO timestamp>|<identifier>``), ``next`` the new one; the same mark returns
    the same rows. **Only** for Morfira's server (``act_as``) and administration
    (``admin``) — like the operating state in ``setup-status`` (ADR-064): who let which agent
    run how often is something an ordinary key has no need to know."""
    scopes = {str(scope) for scope in getattr(request.state, "scopes", ())}
    if not scopes & {SCOPE_ACT_AS, SCOPE_ADMIN}:
        raise ApiError(
            403,
            "USAGE_EXPORT_FORBIDDEN",
            "Only the Morfira server key (act_as) or an admin key may read Core usage",
        )
    try:
        return await export_for_morfira(after, limit)
    except ValueError as exc:
        raise ApiError(400, "INVALID_MARKER", str(exc)) from exc


def _nur_morfira(request: Request, code: str, was: str) -> None:
    """Only Morfira's server (``act_as``) or administration (``admin``) — otherwise 403."""
    scopes = {str(scope) for scope in getattr(request.state, "scopes", ())}
    if not scopes & {SCOPE_ACT_AS, SCOPE_ADMIN}:
        raise ApiError(
            403, code, f"Only the Morfira server key (act_as) or an admin key may read {was}"
        )


@router.get("/morfira/events")
async def morfira_events(
    request: Request,
    after: int = Query(default=0, ge=0),
    limit: int = Query(default=200, ge=1, le=EVENT_LIMIT_MAX),
) -> dict[str, Any]:
    """Morfira extension: Core's events, so that Morfira delivers them (ADR-073, Apps 0465).

    Every core event is in the log — even without a channel. ``after`` is the identifier of the last
    event fetched, ``next`` the new one; the same mark returns the same rows (idempotent),
    a row only from an age of ``SETTLE_SECONDS``. **Only** for Morfira's server (``act_as``) and
    administration (``admin``) — like operating state and bookings (ADR-064, ADR-071): who requests
    which approval and which source fails is something an ordinary key has no need to
    know. No new secret, no path from the Core to Morfira (spike V4)."""
    _nur_morfira(request, "EVENT_EXPORT_FORBIDDEN", "Core events")
    return await events_for_morfira(after, limit)


@router.get("/morfira/notifications")
async def morfira_notifications(request: Request) -> dict[str, Any]:
    """Morfira extension: where the Core itself reports to — channels (without configuration and
    secret) and rules, for Morfira's overview “Wer bekommt was?” (who gets what?) (ADR-073). Only
    ``act_as``/``admin``."""
    _nur_morfira(request, "NOTIFICATION_ROUTES_FORBIDDEN", "notification routes")
    return await notification_routes()


class AnchorRenameIn(BaseModel):
    """Apps renamed an app, table or field: ``app:dach/auftraege`` → ``app:dach/auftrag``."""

    model_config = ConfigDict(populate_by_name=True)

    old: str = Field(alias="from", max_length=300)
    new: str = Field(alias="to", max_length=300)
    dry_run: bool = False


@router.post("/morfira/anchors/rename")
async def rename_anchors_endpoint(request: Request, body: AnchorRenameIn) -> dict[str, Any]:
    """Morfira extension: move anchors along when Apps renames (knowledge expansion M4, ADR-063).

    A note hangs on a table in Apps via ``data_ref``. If Apps renames the table, it moves
    along every place that carries the name — but the notes live here. **Only Apps' server**
    (``act_as``) or administration (``admin``) may do this: it writes other people's notes, private
    ones too, just as renaming a title does with their links (``_retarget_incoming_links``). An
    ordinary key gets 403; only ``data_ref`` is touched, never other text.

    ``dry_run`` only counts — for the plan that Apps shows before renaming."""
    scopes = {str(scope) for scope in getattr(request.state, "scopes", ())}
    if not scopes & {SCOPE_ACT_AS, SCOPE_ADMIN}:
        raise ApiError(
            403,
            "ANCHOR_RENAME_FORBIDDEN",
            "Only the Morfira server key (act_as) or an admin key may rename anchors",
        )
    old, new = body.old.strip(), body.new.strip()
    if not is_rename_target(old) or not is_rename_target(new) or old == new:
        raise ApiError(
            400,
            "INVALID_ANCHOR",
            "from/to must be distinct anchors of an app, table or field "
            "(app:<slug>[/<table>[/<field>]])",
        )
    if old.count("/") != new.count("/"):
        raise ApiError(400, "INVALID_ANCHOR", "from/to must name the same level")
    token = current_principal.set(UNRESTRICTED)
    try:
        result = await rename_anchors(old, new, dry_run=body.dry_run)
    finally:
        current_principal.reset(token)
    return {**result.as_dict(), "dry_run": body.dry_run}


@router.get("/models")
async def list_models() -> dict[str, Any]:
    models = await get_model_registry().list()
    setups = await get_setup_resolver().list()
    return {
        "object": "list",
        "data": [
            {
                "id": model.name,
                "object": "model",
                "created": 0,
                "owned_by": "morfira-core",
                "capabilities": model.capabilities,
            }
            for model in models
        ]
        + [
            {
                "id": setup.slug,
                "object": "model",
                "created": 0,
                "owned_by": "morfira-core-setup",
                "capabilities": {"mode": setup.mode},
            }
            for setup in setups
        ],
    }


def _completion_payload(
    model: str,
    content: str,
    finish_reason: str,
    usage: dict,
    tool_calls: list[Any] | None = None,
) -> dict:
    message: dict[str, Any] = {"role": "assistant", "content": content}
    if tool_calls:
        # Surface tool calls in OpenAI function-calling format for a client tool loop.
        message["tool_calls"] = [
            {
                "id": call.id,
                "type": "function",
                "function": {"name": call.name, "arguments": json.dumps(call.arguments)},
            }
            for call in tool_calls
        ]
    return {
        "id": f"chatcmpl-{uuid.uuid4().hex[:24]}",
        "object": "chat.completion",
        "created": int(time.time()),
        "model": model,
        "choices": [
            {
                "index": 0,
                "message": message,
                "finish_reason": finish_reason,
            }
        ],
        "usage": usage,
    }


def _sse(payload: dict) -> str:
    return f"data: {json.dumps(payload, ensure_ascii=False)}\n\n"


def _chunk_payload(completion_id: str, created: int, model: str, **choice: Any) -> dict:
    return {
        "id": completion_id,
        "object": "chat.completion.chunk",
        "created": created,
        "model": model,
        "choices": [
            {
                "index": 0,
                "delta": choice.get("delta", {}),
                "finish_reason": choice.get("finish_reason"),
            }
        ],
    }


async def _augment_with_rag(
    body: ChatCompletionIn, messages: list[ChatMessage]
) -> tuple[list[ChatMessage], list[dict] | None]:
    """RAG mode: retrieve context for the last user message and prepend it
    as a system message. Returns (messages, sources)."""
    if not body.collection:
        return messages, None
    last_user = next((m for m in reversed(messages) if m.role == "user"), None)
    if last_user is None:
        return messages, []
    retrieval = await retrieve(body.collection, last_user.text_content(), body.top_k)
    if not retrieval.context:
        return messages, []
    template = get_settings_service().get_str("rag_system_prompt", "Context:\n{context}")
    text = template.replace("{context}", retrieval.context)
    system = ChatMessage(role="system", content=f"{text}\n\n{answer_instruction()}")
    return [system, *messages], retrieval.sources


@router.post("/chat/completions")
async def chat_completions(body: ChatCompletionIn, request: Request):
    """`model` may be a setup slug (takes precedence, ADR-002) or a
    registry model name (passthrough/legacy RAG via `collection`)."""
    messages = [_to_chat_message(m) for m in body.messages]
    # ACL scope comes from PrincipalMiddleware + the auth layer (ADR-018) — not from this route.
    block = await budgets.block_reason_global()
    if block is not None:
        raise ApiError(429, "BUDGET_EXCEEDED", block)

    setup = await get_setup_resolver().get(body.model)
    if setup is not None:
        # Setup mode → execution-mode registry (ADR-011); no mode branching.
        mode = get_execution_mode(setup.mode)
        if mode is None:
            raise ApiError(501, "MODE_NOT_AVAILABLE", f"Setup mode '{setup.mode}' is not available")
        invocation = SetupInvocation(
            messages=messages,
            temperature=body.temperature,
            max_tokens=body.max_tokens,
            top_k=body.top_k,
        )
        if body.stream:
            return StreamingResponse(
                _stream_mode(
                    body.model, mode, setup, invocation, body.session_id, messages, snapshot()
                ),
                media_type="text/event-stream",
                headers={"Cache-Control": "no-cache"},
            )
        # Collect this call's bookings — with sub-agents and council members —, so that
        # `usage.cost` names exactly what the budget counts (ADR-071).
        with collect_bookings() as refs:
            async with span(
                "gateway.request", kind="request", setup=body.model, mode=setup.mode
            ) as sp:
                result = await run_with_guardrails(mode, setup, invocation)
                sp.set("tokens_in", result.tokens_in)
                sp.set("tokens_out", result.tokens_out)
            request.state.tokens_in = result.tokens_in
            request.state.tokens_out = result.tokens_out
            # Always book, even without a session (ADR-039).
            await book_exchange(
                body.session_id,
                body.model,
                messages,
                result.content,
                result.tokens_in,
                result.tokens_out,
                usage_logged_in=result.usage_logged_in,
            )
        payload = _completion_payload(
            body.model,
            result.content,
            result.finish_reason,
            usage=await usage_with_cost(result.tokens_in, result.tokens_out, refs),
        )
        if result.tool_events is not None:
            payload["tool_calls"] = result.tool_events
        if result.agent_path is not None:
            payload["agent_path"] = result.agent_path
        # Non-standard extension like `tool_calls`/`agent_path`: whoever only reads `choices` — that
        # is
        # every OpenAI client — notices nothing of it; whoever needs the structure gets it here
        # without the second path (ADR-020 §6).
        if result.council is not None:
            payload["council"] = result.council
        if result.sources is not None:
            payload["sources"] = result.sources
        return payload

    # Legacy: a registry model name (passthrough, or RAG via `collection`).
    messages, sources = await _augment_with_rag(body, messages)
    factory_model = body.model
    temperature = body.temperature
    max_tokens = body.max_tokens

    if body.stream:
        return StreamingResponse(
            _stream_completion(
                body.model,
                factory_model,
                messages,
                sources,
                body.session_id,
                temperature,
                max_tokens,
                snapshot(),
            ),
            media_type="text/event-stream",
            headers={"Cache-Control": "no-cache"},
        )

    completion = await factory.complete(
        factory_model, messages, temperature, max_tokens, tools=body.tools
    )
    request.state.tokens_in = completion.tokens_in
    request.state.tokens_out = completion.tokens_out
    with collect_bookings() as refs:
        await book_exchange(
            body.session_id,
            body.model,
            messages,
            completion.content,
            completion.tokens_in,
            completion.tokens_out,
        )
    payload = _completion_payload(
        body.model,
        completion.content,
        completion.finish_reason,
        usage=await usage_with_cost(completion.tokens_in, completion.tokens_out, refs),
        tool_calls=completion.tool_calls,
    )
    if sources is not None:
        payload["sources"] = sources
    return payload


async def _stream_mode(
    response_model: str,
    mode: ExecutionMode,
    setup: ResolvedSetup,
    invocation: SetupInvocation,
    session_id: str | None,
    messages: list[ChatMessage],
    booking: BookingContext,
):
    """Translate a mode's normalised event stream into OpenAI chunks. Real
    token deltas (rag/passthrough) stream through; tool/agent modes yield the
    answer as one delta (pseudo-streaming, Seam). Agent live events are not
    part of the OpenAI shape and are skipped.

    Origin and identifier of the request travel along as a snapshot (ADR-071): the stream runs when
    the route has long returned, and need not be iterated in the request's context. Usage
    is booked **before** the usage frame, so that the last chunk carries the cost."""
    restore(booking)
    refs = start_collecting()
    completion_id = f"chatcmpl-{uuid.uuid4().hex[:24]}"
    created = int(time.time())
    yield _sse(_chunk_payload(completion_id, created, response_model, delta={"role": "assistant"}))
    async for event in stream_with_guardrails(mode, setup, invocation):
        kind = event.get("type")
        if kind == "sources":
            yield _sse({"sources": event["sources"]})
        elif kind == "token":
            yield _sse(
                _chunk_payload(
                    completion_id, created, response_model, delta={"content": event["token"]}
                )
            )
        elif kind == "error":
            yield _sse({"error": {"code": event["code"], "message": event["message"]}})
            yield "data: [DONE]\n\n"
            return
        elif kind == RESULT_EVENT:
            result = event["result"]
            if result.tool_events:
                yield _sse({"tool_calls": result.tool_events})
            yield _sse(_chunk_payload(completion_id, created, response_model, finish_reason="stop"))
            await book_exchange(
                session_id,
                response_model,
                messages,
                result.content,
                result.tokens_in,
                result.tokens_out,
                usage_logged_in=result.usage_logged_in,
            )
            yield _sse(
                {
                    "id": completion_id,
                    "object": "chat.completion.chunk",
                    "created": created,
                    "model": response_model,
                    "choices": [],
                    "usage": await usage_with_cost(result.tokens_in, result.tokens_out, refs),
                }
            )
            yield "data: [DONE]\n\n"


async def _stream_completion(
    response_model: str,
    factory_model: str,
    messages: list[ChatMessage],
    sources: list[dict] | None,
    session_id: str | None,
    temperature: float | None,
    max_tokens: int | None,
    booking: BookingContext,
):
    restore(booking)  # ADR-071: origin and identifier of the request, as in `_stream_mode`
    refs = start_collecting()
    completion_id = f"chatcmpl-{uuid.uuid4().hex[:24]}"
    created = int(time.time())
    parts: list[str] = []
    tokens_in: int | None = None
    tokens_out: int | None = None

    yield _sse(_chunk_payload(completion_id, created, response_model, delta={"role": "assistant"}))
    if sources is not None:
        yield _sse({"sources": sources})
    try:
        async for chunk in factory.stream(factory_model, messages, temperature, max_tokens):
            if chunk.delta:
                parts.append(chunk.delta)
                yield _sse(
                    _chunk_payload(
                        completion_id, created, response_model, delta={"content": chunk.delta}
                    )
                )
            if chunk.done:
                tokens_in = chunk.tokens_in
                tokens_out = chunk.tokens_out
    except ApiError as exc:
        # A rejection with a reason (e.g. `PII_BLOCKED`, ADR-050) stays recognizable as such.
        yield _sse({"error": {"code": exc.code, "message": exc.message}})
        yield "data: [DONE]\n\n"
        return
    except Exception:
        logger.exception("LLM streaming failed for model %r", factory_model)
        yield _sse({"error": {"code": "LLM_ERROR", "message": "LLM call failed"}})
        yield "data: [DONE]\n\n"
        return

    yield _sse(_chunk_payload(completion_id, created, response_model, finish_reason="stop"))
    # Book first, then the usage frame — it carries the cost of exactly this booking (ADR-071).
    await book_exchange(session_id, response_model, messages, "".join(parts), tokens_in, tokens_out)
    if tokens_in is not None or tokens_out is not None:
        yield _sse(
            {
                "id": completion_id,
                "object": "chat.completion.chunk",
                "created": created,
                "model": response_model,
                "choices": [],
                "usage": await usage_with_cost(tokens_in, tokens_out, refs),
            }
        )
    yield "data: [DONE]\n\n"
