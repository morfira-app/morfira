"""MCP server (Streamable HTTP): exposes each active setup as an MCP tool.

Sovereign composability — any MCP client (IDE, desktop assistant, Morfira) can call Core's
setups (model + prompt + RAG + tools) as standard MCP tools, without a second integration path.
Core stays an MCP *client* (``app/tools/mcp.py``) AND becomes an MCP *server* here.

Transport: JSON-RPC 2.0 over a single HTTP POST — the Streamable HTTP transport's non-streaming
response form (one JSON object/array back, no SSE session needed). Reuses Core's API-key auth and
runs a setup through the execution-mode registry (no mode branching — ADR-011). Opt-in via the
``mcp_server_enabled`` setting (default off — Sicherheit by Default)."""

import json
import time
from dataclasses import dataclass, field
from typing import Any

from fastapi import APIRouter, Depends, Request, Response

from app.api.auth import require_mcp_key
from app.api.rate_limit import rate_limit
from app.autonomy import budgets
from app.core.errors import ApiError
from app.db import audit_service
from app.db.settings_service import get_settings_service
from app.gateway.execution import get_execution_mode
from app.gateway.executor import SetupInvocation
from app.gateway.guardrails_content import run_with_guardrails
from app.gateway.history import persist_exchange
from app.gateway.resolver import get_setup_resolver
from app.knowledge.acl import AclScope, current_principal
from app.knowledge.mcp_wissen import MAX_TOP_K, sichtbare_collections, wissen_suchen
from app.pluginkernel.contracts import ChatMessage

#: Auth **before** the limit — otherwise the limit counted by address instead of by access
#: (ADR-038).
#: Its own group, because every `tools/call` runs a whole setup; the value comes from the
#: gateway setting, since it is the same kind of load.
router = APIRouter(
    prefix="/mcp",
    tags=["mcp"],
    dependencies=[
        Depends(require_mcp_key),
        Depends(rate_limit("mcp", "rate_limit_gateway_per_minute", 120)),
    ],
)

#: Upper bound for a JSON-RPC batch (ADR-038). The limit above counts HTTP requests; without this
#: bound **one** request could carry any number of `tools/call` and thus any number of setup runs.
#: The specification prescribes no size; a client that needs more splits up.
MAX_BATCH = 20

_PROTOCOL_VERSION = "2024-11-05"
_SERVER_INFO = {"name": "Morfira Core", "version": "0.1.0"}
_TOOL_INPUT_SCHEMA = {
    "type": "object",
    "properties": {
        "input": {"type": "string", "description": "The user message / query for this setup"},
    },
    "required": ["input"],
}


def _result(req_id: Any, result: Any) -> dict[str, Any]:
    return {"jsonrpc": "2.0", "id": req_id, "result": result}


def _error(req_id: Any, code: int, message: str) -> dict[str, Any]:
    return {"jsonrpc": "2.0", "id": req_id, "error": {"code": code, "message": message}}


def _text(text: str, *, is_error: bool = False) -> dict[str, Any]:
    return {"content": [{"type": "text", "text": text}], "isError": is_error}


@dataclass(frozen=True)
class _Outcome:
    """Result of a method branch that must be logged.

    Separates the **payload** (what the caller gets) from the **metrics** (what goes into the
    trail). `status_code` is the domain outcome, not the HTTP status: over MCP every response is an
    HTTP 200, even a rejected one — a trail in which everything is 200 does not answer the
    question "which accesses were denied?".
    """

    payload: Any = None
    error: tuple[int, str] | None = None
    tool: str | None = None
    status_code: int = 200
    detail: dict[str, Any] = field(default_factory=dict)


def _elapsed_ms(started: float) -> int:
    return int((time.monotonic() - started) * 1000)


#: The built-in tools (ADR-053): knowledge as hits with sources, read only. They come before the
#: setups and win on equal names — setup slugs are freely chosen, and a setup must not silently
#: displace a tool with a fixed contract.
_SUCHE = "core_search_knowledge"
_KATALOG = "core_list_collections"
_LESEND = {"readOnlyHint": True, "openWorldHint": False}
_WISSENS_WERKZEUGE: list[dict[str, Any]] = [
    {
        "name": _SUCHE,
        "description": (
            "Search the Morfira knowledge base. Returns matching passages with their source "
            "(title, uri, heading) — only documents this access may read. Without `collection` all "
            "collections are searched (see core_list_collections)."
        ),
        "inputSchema": {
            "type": "object",
            "properties": {
                "query": {"type": "string", "description": "What to look for"},
                "collection": {"type": "string", "description": "Limit to one collection"},
                "folder": {"type": "string", "description": "Limit to a folder (notes)"},
                "tags": {
                    "type": "array",
                    "items": {"type": "string"},
                    "description": "Only documents carrying all of these tags",
                },
                "top_k": {"type": "integer", "minimum": 1, "maximum": MAX_TOP_K},
            },
            "required": ["query"],
        },
        "annotations": _LESEND,
    },
    {
        "name": _KATALOG,
        "description": (
            "List the knowledge collections and how many documents this access can read in each."
        ),
        "inputSchema": {"type": "object", "properties": {}},
        "annotations": _LESEND,
    },
]


async def _tools_list() -> dict[str, Any]:
    setups = await get_setup_resolver().list()
    eingebaut = {t["name"] for t in _WISSENS_WERKZEUGE}
    return {
        "tools": [
            *_WISSENS_WERKZEUGE,
            *(
                {
                    "name": s.slug,
                    "description": f"{s.name} (Morfira-Core-Setup, Modus: {s.mode})",
                    "inputSchema": _TOOL_INPUT_SCHEMA,
                }
                for s in setups
                if s.slug not in eingebaut
            ),
        ]
    }


async def _wissen_call(name: str, arguments: dict[str, Any], scope: AclScope) -> _Outcome:
    """The knowledge tools (ADR-053). Metrics go into the log — never the question or the hits."""
    started = time.monotonic()
    try:
        if name == _KATALOG:
            katalog = await sichtbare_collections(scope)
            return _Outcome(
                _text(json.dumps({"collections": katalog}, ensure_ascii=False)),
                tool=name,
                detail={"ms": _elapsed_ms(started), "collections": len(katalog)},
            )
        tags = arguments.get("tags")
        antwort = await wissen_suchen(
            scope,
            str(arguments.get("query") or ""),
            collection=str(arguments["collection"]) if arguments.get("collection") else None,
            folder=str(arguments["folder"]) if arguments.get("folder") else None,
            tags=frozenset(str(t) for t in tags) if isinstance(tags, list) and tags else None,
            top_k=int(arguments["top_k"]) if arguments.get("top_k") is not None else None,
        )
    except ApiError as exc:
        return _Outcome(
            _text(f"{exc.code}: {exc.message}", is_error=True),
            tool=name,
            status_code=exc.status_code,
            detail={"ms": _elapsed_ms(started)},
        )
    except (TypeError, ValueError):
        return _Outcome(_text("Invalid arguments", is_error=True), tool=name, status_code=422)
    return _Outcome(
        _text(json.dumps(antwort, ensure_ascii=False)),
        tool=name,
        detail={
            "ms": _elapsed_ms(started),
            "hits": len(antwort["results"]),
            "skipped": len(antwort.get("skipped", [])),
        },
    )


async def _tools_call(params: dict[str, Any], principal: str) -> _Outcome:
    name = str(params.get("name") or "")
    arguments = params.get("arguments") or {}
    if name in (_SUCHE, _KATALOG):
        # The request's principal — set by the login, for an MCP access its groups
        # (ADR-018). It is read here and travels on as a parameter.
        return await _wissen_call(
            name, arguments if isinstance(arguments, dict) else {}, current_principal.get()
        )
    started = time.monotonic()
    setup = await get_setup_resolver().get(name)
    if setup is None:
        return _Outcome(_text(f"Unknown setup '{name}'", is_error=True), tool=name, status_code=404)
    mode = get_execution_mode(setup.mode)
    if mode is None:
        return _Outcome(
            _text(f"Setup mode '{setup.mode}' is not available", is_error=True),
            tool=name,
            status_code=501,
        )
    # The access's own quota **and** the house's — `block_reason_for_mcp_client`
    # checks both (a global budget covers every scope).
    block = await budgets.block_reason_for_mcp_client(principal)
    if block is not None:
        return _Outcome(_text(block, is_error=True), tool=name, status_code=429)
    messages = [ChatMessage(role="user", content=str(arguments.get("input") or ""))]
    invocation = SetupInvocation(messages=messages)
    try:
        result = await run_with_guardrails(mode, setup, invocation)
    except Exception as exc:  # tool failures are results, not protocol errors
        return _Outcome(
            _text(f"Setup '{name}' failed: {exc}", is_error=True),
            tool=name,
            status_code=500,
            detail={"ms": _elapsed_ms(started)},
        )
    # Book the usage — otherwise it is invisible to every budget. It is booked under the
    # **model name**, not the setup slug: pricing looks it up in `llm_models.name`,
    # a slug finds nothing there and would yield a cost budget that always measures €0.
    await persist_exchange(
        budgets.mcp_session_id(principal),
        setup.model_name or setup.slug,
        messages,
        result.content,
        result.tokens_in,
        result.tokens_out,
        mcp_client=principal,
        usage_logged_in=result.usage_logged_in,  # Agent/Council buchen selbst (ADR-039)
    )
    return _Outcome(
        _text(result.content),
        tool=name,
        detail={
            "ms": _elapsed_ms(started),
            "chars": len(result.content),
            "tokens_in": result.tokens_in,
            "tokens_out": result.tokens_out,
        },
    )


#: The handshake of the protocol layer — it fetches no data from the house. Everything else is
#: logged, **even an unknown method**: the list is an exception list, not an
#: allowlist, so that a future branch (`resources/read`, phase 5) cannot forget the entry,
#: but would have to enter the exception here deliberately.
_UNAUDITED_METHODS = frozenset({"initialize", "ping"})


async def _dispatch(
    message: dict[str, Any],
    principal: str,
    *,
    end_user: str | None = None,
    actor_key: str | None = None,
) -> dict[str, Any] | None:
    method = message.get("method")
    req_id = message.get("id")
    params = message.get("params") or {}
    if req_id is None:
        return None  # notification — no response
    if method == "initialize":
        return _result(
            req_id,
            {
                "protocolVersion": params.get("protocolVersion") or _PROTOCOL_VERSION,
                "capabilities": {"tools": {"listChanged": False}},
                "serverInfo": _SERVER_INFO,
            },
        )
    if method == "ping":
        return _result(req_id, {})

    if method == "tools/list":
        listing = await _tools_list()
        outcome = _Outcome(listing, detail={"tools": len(listing["tools"])})
    elif method == "tools/call":
        outcome = await _tools_call(params, principal)
    else:
        outcome = _Outcome(error=(-32601, f"Method not found: {method}"), status_code=404)

    if method not in _UNAUDITED_METHODS:
        await audit_service.log_mcp_call(
            principal=principal,
            jsonrpc_method=str(method),
            tool=outcome.tool,
            status_code=outcome.status_code,
            detail=outcome.detail,
            end_user=end_user,
            actor_key=actor_key,
        )
    if outcome.error is not None:
        return _error(req_id, *outcome.error)
    return _result(req_id, outcome.payload)


@router.post("")
async def mcp_endpoint(request: Request):
    if not get_settings_service().get_bool("mcp_server_enabled", False):
        raise ApiError(404, "NOT_FOUND", "MCP server is disabled")
    try:
        body = await request.json()
    except Exception as exc:
        raise ApiError(400, "BAD_REQUEST", "Invalid JSON-RPC payload") from exc

    # Who calls — set by `require_api_key` (name of the API key or `admin`). It travels as a
    # **parameter** through the dispatch, not as process-local state: a batch can carry several
    # calls, and every entry in the trail must name the access that triggered it.
    principal = str(getattr(request.state, "principal", None) or "unknown")
    # Who is behind it (Apps ADR 0420, N5): the key and — only from `admin`/`act_as` —
    # the human.
    wer = {
        "end_user": getattr(request.state, "end_user", None),
        "actor_key": getattr(request.state, "actor_key", None),
    }

    if isinstance(body, list):
        if len(body) > MAX_BATCH:
            # Reject the whole batch instead of executing the first N: a half-executed batch would
            # leave
            # the client guessing which calls ran.
            return _error(None, -32600, f"Batch too large (max {MAX_BATCH} messages)")
        responses: list[dict[str, Any]] = []
        for message in body:
            if isinstance(message, dict):
                response = await _dispatch(message, principal, **wer)
                if response is not None:
                    responses.append(response)
        return responses if responses else Response(status_code=202)

    if isinstance(body, dict):
        response = await _dispatch(body, principal, **wer)
        return response if response is not None else Response(status_code=202)

    raise ApiError(400, "BAD_REQUEST", "Invalid JSON-RPC payload")
