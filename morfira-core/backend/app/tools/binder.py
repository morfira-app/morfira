"""ToolBinder: resolves tool assignments (catalog + skills + MCP servers)
into executable BoundTools.

Enforces the autonomy policy: `external_write` tools never execute
directly — they create an approval request (ApprovalGateway, ADR-009);
the dispatcher executes them after human approval. Failures degrade to
error results, never exceptions. Every invocation is logged into
tool_executions (redacted args)."""

import base64
import json
import logging
import re
import time
import uuid
from collections.abc import Awaitable, Callable
from dataclasses import dataclass, field
from typing import Any, cast
from urllib.parse import quote

from sqlalchemy import or_, select

from app.agents.run_context import current_agent_run, current_run_handle
from app.core.crypto import get_crypto
from app.core.secret_config import effective_config as merge_secret_config
from app.db.database import get_session_factory
from app.db.models import (
    ChatHistory,
    Collection,
    Document,
    McpServer,
    ToolDefinition,
    ToolExecution,
)
from app.db.settings_service import get_settings_service
from app.gateway.history import ERASED_ROLE, visible_to_caller
from app.gateway.pii import PII_TYPES, redact
from app.gateway.resolver import ResolvedSetup
from app.knowledge.acl import current_end_user, current_principal, scope_allows
from app.knowledge.retriever import retrieve
from app.pluginkernel.contracts import (
    McpConnectorPlugin,
    ToolCategory,
    ToolContext,
    ToolResult,
)
from app.pluginkernel.registry import get_plugin_registry
from app.tools import categories

logger = logging.getLogger(__name__)

_EMPTY_SCHEMA: dict[str, Any] = {"type": "object", "properties": {}}


@dataclass
class BoundTool:
    name: str
    description: str
    parameters_schema: dict[str, Any] = field(default_factory=dict)
    category: ToolCategory = ToolCategory.READ
    run: Callable[[dict[str, Any]], Awaitable[ToolResult]] = None  # type: ignore[assignment]
    #: ADR-105: the result brings no foreign text — the run stays clean (ADR-102).
    clean_result: bool = False
    #: ADR-114: the call creates an approval request although the category does not say so
    #: (`require_approval` on the binding) — a dry run must not execute it.
    needs_approval: bool = False
    #: ADR-114: does **this** call change something? For a tool that reads with one action and
    #: writes with another (`memory`). ``None`` = the category decides.
    writes: Callable[[dict[str, Any]], bool] | None = None


class KnowledgeGatewayImpl:
    """Knowledge access for tool plugins (contracts.KnowledgeGateway)."""

    async def search(
        self,
        collection: str,
        query: str,
        top_k: int | None = None,
        folder: str | None = None,
        tags: list[str] | None = None,
        properties: dict[str, str] | None = None,
    ) -> dict[str, Any]:
        result = await retrieve(
            collection,
            query,
            top_k,
            folder=folder,
            tags=frozenset(tags) if tags else None,
            properties=properties or None,
        )
        return {"context": result.context, "sources": result.sources}

    async def gardening(self, collection: str, stale_days: int = 90) -> dict[str, Any]:
        from app.knowledge.gardener import format_report, tend

        # An agent reads it: the explanations in English, like the report text (AP9).
        report = await tend(collection, stale_days, language="en")
        return {**report, "text": format_report(report)}

    async def search_sessions(self, query: str, limit: int = 5) -> list[dict[str, Any]]:
        """Keyword search in the history — only in what belongs to the caller (ADR-036).

        The tool searched **all** conversations of all users: an agent that Bob asked
        quoted Alice's salary negotiation to him. The ownership rule is the same as with the
        session API (`visible_to_caller`); in the system context (heartbeat) everything stays
        visible."""
        statement = select(ChatHistory).where(
            ChatHistory.content.ilike(f"%{query}%"), ChatHistory.role != ERASED_ROLE
        )
        eigene = visible_to_caller()
        if eigene is not None:
            statement = statement.where(eigene)
        async with get_session_factory()() as session:
            rows = (
                (
                    await session.execute(
                        statement.order_by(ChatHistory.created_at.desc()).limit(limit)
                    )
                )
                .scalars()
                .all()
            )
        return [
            {"session_id": row.session_id, "role": row.role, "content": row.content[:500]}
            for row in rows
        ]

    async def list_collections(self) -> list[dict[str, Any]]:
        async with get_session_factory()() as session:
            rows = (
                (
                    await session.execute(
                        select(Collection).where(Collection.active).order_by(Collection.name)
                    )
                )
                .scalars()
                .all()
            )
        return [
            {"name": row.name, "embedder": row.embedder_plugin, "dimension": row.embedding_dim}
            for row in rows
        ]

    async def list_documents(self, collection: str, limit: int = 50) -> list[dict[str, Any]]:
        """Documents of a collection, as far as the caller may see them (ADR-036).

        The same visibility as retrieval (`scope_allows`) — before, `kb_explore` listed the
        titles of ACL-protected sources and of other people's private notes, which the same agent's
        search rightly kept quiet. Drafts and the recycle bin are not existing data (K9) and are
        also missing
        here. The limit is drawn **after** filtering, otherwise invisible rows would fill the
        list and the caller would get fewer than there are for them."""
        async with get_session_factory()() as session:
            coll = (
                await session.execute(
                    select(Collection).where(Collection.name == collection, Collection.active)
                )
            ).scalar_one_or_none()
            if coll is None:
                return []
            rows = (
                (
                    await session.execute(
                        select(Document)
                        .where(
                            Document.collection_id == coll.id,
                            Document.deleted_at.is_(None),
                            Document.status != "draft",
                        )
                        .order_by(Document.title)
                    )
                )
                .scalars()
                .all()
            )
        scope = current_principal.get()
        visible = [row for row in rows if scope_allows(scope, row.acl)]
        return [
            {
                "title": row.title,
                "uri": row.uri,
                "status": row.status,
                "chunks": row.chunk_count,
            }
            for row in visible[: max(1, min(limit, 500))]
        ]


class AutonomyGatewayImpl:
    """contracts.AutonomyGateway implementation (messages/tasks)."""

    async def send_message(self, sender: str, recipient: str, subject: str, body: str) -> str:
        from app.autonomy.messages import send_message

        return await send_message(sender, recipient, subject, body)

    async def create_task(
        self, created_by: str, title: str, body: str = "", assigned_to: str | None = None
    ) -> str:
        from app.autonomy.tasks import create_task

        return await create_task(created_by, title, body, assigned_to)

    async def list_tasks(
        self, assigned_to: str | None = None, status: str | None = None, limit: int = 20
    ) -> list[dict[str, Any]]:
        from app.autonomy.tasks import list_tasks

        return await list_tasks(assigned_to, status, limit)


def _make_context(tool_config: dict[str, Any], actor: str | None = None) -> ToolContext:
    from app.autonomy.approvals import ApprovalGatewayImpl

    return ToolContext(
        settings=get_settings_service(),
        session_factory=get_session_factory(),
        actor=actor,
        knowledge=KnowledgeGatewayImpl(),
        autonomy=AutonomyGatewayImpl(),
        approvals=ApprovalGatewayImpl(),
        tool_config=tool_config,
    )


_SENSITIVE_KEY = re.compile(r"(key|token|secret|password|credential|authorization)", re.IGNORECASE)


def redact_args(args: dict[str, Any]) -> dict[str, Any]:
    """Redaction for tool_executions: secret-looking values are masked, PII is removed,
    the preview is truncated (pure, tested).

    **Personal values are dropped too** (audit S-20). The key-name filter hits
    `api_key` and `password` — but not `to`, `recipient` or a free text in which an
    email address appears. Email sending of all things wrote the recipient address into the
    log that is kept for a long time and travels into every backup. Detection uses **the same**
    detector that the content guardrail uses (`app/gateway/pii.py`) — a second one would be a
    second truth about what counts as personal."""
    masked = {key: ("***" if _SENSITIVE_KEY.search(key) else value) for key, value in args.items()}
    try:
        preview = json.dumps(masked, ensure_ascii=False)[:300]
    except (TypeError, ValueError):
        preview = str(masked)[:300]
    preview, _ = redact(preview, PII_TYPES)
    return {"keys": sorted(args.keys()), "preview": preview}


async def _log_execution(
    setup_slug: str | None,
    tool_name: str,
    args: dict[str, Any],
    status: str,
    duration_ms: int,
    run_id: uuid.UUID | None = None,
) -> None:
    try:
        async with get_session_factory()() as session:
            session.add(
                ToolExecution(
                    setup_slug=setup_slug,
                    run_id=run_id,
                    tool_name=tool_name,
                    args_redacted=redact_args(args),
                    status=status,
                    duration_ms=duration_ms,
                )
            )
            await session.commit()
    except Exception:
        logger.warning("failed to log tool execution", exc_info=True)


def _logged(
    setup_slug: str | None,
    name: str,
    inner: Callable[[dict[str, Any]], Awaitable[ToolResult]],
) -> Callable[[dict[str, Any]], Awaitable[ToolResult]]:
    async def run(args: dict[str, Any]) -> ToolResult:
        start = time.monotonic()
        try:
            result = await inner(args)
        except Exception:
            logger.warning("tool %r raised", name, exc_info=True)
            result = ToolResult(error=True, content=f"Tool '{name}' failed")
        duration_ms = int((time.monotonic() - start) * 1000)
        await _log_execution(
            setup_slug,
            name,
            args,
            "error" if result.error else "ok",
            duration_ms,
            run_id=current_agent_run.get(),
        )
        return result

    return run


def _unavailable(setup_slug: str | None, name: str, description: str, reason: str) -> BoundTool:
    async def run(args: dict[str, Any]) -> ToolResult:
        return ToolResult(error=True, content=reason)

    return BoundTool(
        name=name,
        description=description or name,
        parameters_schema=_EMPTY_SCHEMA,
        run=_logged(setup_slug, name, run),
    )


async def _await_approval(
    actor: str | None, name: str, args: dict[str, Any], extra: dict[str, Any]
) -> ToolResult:
    """Autonomy policy: externally writing actions run through the approval workflow.

    **One** place for both binding paths (plugin and MCP) — before, the branch was only in the
    plugin path,
    and the second, equal-ranking entrance bypassed it (audit S-07)."""
    from app.autonomy.approvals import request_approval

    payload: dict[str, Any] = {"tool": name, "arguments": args, **extra}
    handle = current_run_handle.get()
    if handle is not None:
        # ADR-085: run and responsible person travel along — an abort pulls back the open approvals
        # of its run, and the oversight shows who is accountable for the agent.
        payload["run_id"] = str(handle.run_id)
        if handle.responsible:
            payload["responsible"] = handle.responsible
        if handle.started_by:
            payload["started_by"] = handle.started_by  # ADR-086: on behalf of this person
        if handle.befleckt:
            # ADR-102: the oversight shows why this approval did not come from a rule.
            payload["befleckt"] = sorted(handle.befleckt)
    approval_id = await request_approval(actor or "unknown", name, payload)
    # ADR-087: if a human has approved this action in advance (rule), it runs immediately — as an
    # approval with originator `regel:<name>`, through the same dispatcher.
    from app.autonomy.approval_rules import apply as apply_rules

    auto = None
    # ADR-102 (Ü5): a run that has read foreign text triggers nothing via a rule — an
    # injected instruction could otherwise order exactly the action that a rule allows.
    if handle is None or not handle.befleckt:
        try:
            auto = await apply_rules(approval_id, actor or "unknown", name, args)
        except Exception:
            logger.warning("approval rules failed for %s", approval_id, exc_info=True)
            auto = None
    if auto is not None:
        regel, executed = auto
        return ToolResult(
            content=(
                f"Action '{name}' was executed under the approval rule '{regel}': "
                f"{executed.get('result') or ''}"
            ),
            error=executed.get("status") != "executed",
        )
    if handle is not None:
        handle.approvals.append(approval_id)
    return ToolResult(
        content=(
            f"Action '{name}' requires human approval. "
            f"Approval request {approval_id} was created (status: pending); "
            "the action will be executed once approved."
        )
    )


def _bind_plugin_tool(
    label: str | None,
    row: ToolDefinition,
    config: dict[str, Any],
    actor: str | None,
    require_approval: bool = False,
) -> BoundTool:
    plugin = get_plugin_registry().get_tool(row.plugin or "")
    if plugin is None:
        return _unavailable(
            label,
            row.name,
            row.description,
            f"Tool '{row.name}' is not available (plugin not loaded)",
        )
    spec = plugin.spec()
    category = categories.stricter(
        spec.category, categories.parse(row.category_override, spec.category)
    )
    needs_approval = category == ToolCategory.EXTERNAL_WRITE or require_approval

    async def run(args: dict[str, Any]) -> ToolResult:
        if needs_approval:
            return await _await_approval(actor or label, row.name, args, {"config": config})
        return await plugin.run(args, _make_context(config, actor))

    return BoundTool(
        name=row.name,
        description=row.description or spec.description,
        parameters_schema=spec.parameters_schema or _EMPTY_SCHEMA,
        category=category,
        run=_logged(label, row.name, run),
        needs_approval=needs_approval,
    )


def server_config(server: McpServer) -> dict[str, Any]:
    config: dict[str, Any] = {
        "endpoint": server.endpoint,
        "command": server.command,
        "args": server.args or [],
        "env": merge_secret_config(server.env, server.env_secret_encrypted),
        **(server.config or {}),
    }
    if server.auth_encrypted:
        try:
            config["headers"] = json.loads(get_crypto().decrypt(server.auth_encrypted))
        except Exception:
            logger.warning("could not decrypt MCP auth headers for %r", server.name)
    return config


#: Header in which the core names the person to a server "on behalf" (ADR-094) — the same
#: name under which Morfira names them to the core (ADR-018).
END_USER_HEADER = "X-End-User"
#: ADR-104: headers of a call on behalf that the run sets — never the model.
RUN_HEADER = "X-Morfira-Run"
AUFTRAG_HEADER = "X-Morfira-Auftrag"
BEFLECKT_HEADER = "X-Morfira-Befleckt"
#: This many characters of the wording travel along — a header is not a thread.
AUFTRAG_MAX = 1000

#: Marker on a tool's result: the server refused **access** (401/403),
#: not merely failed. The executor then ends the run instead of letting the model answer without
#: data
#: (ADR-094, spike V1 finding F4).
ACCESS_DENIED = "access_denied"


def _status_of(exc: BaseException) -> int | None:
    """The HTTP status behind an error of the MCP client — it comes wrapped (`ExceptionGroup`
    of the task group, cause, context)."""
    seen: set[int] = set()
    stack: list[BaseException] = [exc]
    while stack:
        current = stack.pop()
        if id(current) in seen:
            continue
        seen.add(id(current))
        status = getattr(getattr(current, "response", None), "status_code", None)
        if isinstance(status, int):
            return status
        stack.extend(getattr(current, "exceptions", ()) or ())
        for linked in (current.__cause__, current.__context__):
            if linked is not None:
                stack.append(linked)
    return None


def on_behalf_config(server: McpServer, config: dict[str, Any]) -> dict[str, Any] | None:
    """The configuration of a call **on behalf** (ADR-094): with the person from the run.

    ``None`` means: this server must not be called now — it works on behalf, and the
    run has nobody. Fail-closed; a call without a person would otherwise hit an access that speaks
    for
    everyone. The name is percent-encoded: a header carries only ASCII, a login name
    not necessarily."""
    if not server.forward_end_user:
        return config
    person = current_end_user.get()
    if not person:
        return None
    headers = {**(config.get("headers") or {}), END_USER_HEADER: quote(person, safe="@._-+")}
    # ADR-104: what the run knows about itself travels along — from the run, not from the model's
    # arguments:
    # the person's wording (for the proposal, Ü12) and the taint (ADR-102).
    handle = current_run_handle.get()
    if handle is not None:
        headers[RUN_HEADER] = str(handle.run_id)
        if handle.auftrag:
            wortlaut = handle.auftrag[:AUFTRAG_MAX].encode("utf-8")
            headers[AUFTRAG_HEADER] = base64.urlsafe_b64encode(wortlaut).decode("ascii")
        if handle.befleckt:
            headers[BEFLECKT_HEADER] = quote(",".join(sorted(handle.befleckt)), safe=",:_-.")
    return {**config, "headers": headers}


def _bind_mcp_tool(
    setup_slug: str | None,
    row: ToolDefinition,
    server: McpServer | None,
    actor: str | None = None,
    require_approval: bool = False,
) -> BoundTool:
    description = row.description or f"MCP tool {row.mcp_tool}"
    if server is None or not server.active:
        return _unavailable(
            setup_slug,
            row.name,
            description,
            f"Tool '{row.name}' is not available (MCP server inactive)",
        )
    connector = get_plugin_registry().get(
        McpConnectorPlugin.contract_type, f"mcp_{server.transport}"
    )
    if connector is None:
        return _unavailable(
            setup_slug,
            row.name,
            description,
            f"Tool '{row.name}' is not available (no connector for transport '{server.transport}')",
        )
    connector = cast(McpConnectorPlugin, connector)
    tool_name = row.mcp_tool or row.name

    # Audit S-07: the approval requirement hung on the `category` from the plugin spec — MCP tools
    # have none and bypassed it completely. The category now sits on the catalog entry,
    # set from the server's declaration; **without a statement it counts as writing**.
    # ADR-085: can be tightened in the catalog, never loosened.
    declared = categories.mcp_declared(row.category)
    category = categories.stricter(declared, categories.parse(row.category_override, declared))
    needs_approval = category == ToolCategory.EXTERNAL_WRITE or require_approval

    async def run(args: dict[str, Any]) -> ToolResult:
        if needs_approval:
            # Requester as in the plugin branch: the actor (agent name or `setup:<slug>`), not
            # the protocol label. With the label (`agent:<name>`) the agent's heartbeat never
            # found its own granted MCP approval (ADR-084, finding B1).
            return await _await_approval(
                actor or setup_slug, row.name, args, {"mcp_tool": tool_name}
            )
        config = on_behalf_config(server, server_config(server))
        if config is None:
            return ToolResult(
                error=True,
                content=f"Tool '{row.name}' works only on behalf of a person — this run has none",
                data={ACCESS_DENIED: True},
            )
        try:
            content = await connector.call_tool(config, tool_name, args)
        except Exception as exc:
            logger.warning("MCP tool %r failed: %s", row.name, exc)
            if _status_of(exc) in (401, 403):
                return ToolResult(
                    error=True,
                    content=f"Tool '{row.name}': Zugang verweigert",
                    data={ACCESS_DENIED: True},
                )
            return ToolResult(
                error=True, content=f"Tool '{row.name}' is not available (MCP server error)"
            )
        return ToolResult(content=content)

    return BoundTool(
        name=row.name,
        description=description,
        parameters_schema=row.parameters_schema or _EMPTY_SCHEMA,
        category=category,
        run=_logged(setup_slug, row.name, run),
        clean_result=bool(getattr(row, "clean_result", False)),
        needs_approval=needs_approval,
    )


async def bind_tools(
    label: str | None,
    overrides: dict[str, dict[str, Any]],
    mcp_server_ids: tuple[uuid.UUID, ...] = (),
    actor: str | None = None,
    require_approval: frozenset[str] = frozenset(),
) -> list[BoundTool]:
    """Resolve catalog names (+ all tools of assigned MCP servers) into
    BoundTools. Used by setups (tool_calling) and agents (Phase 7)."""
    server_ids = list(mcp_server_ids)
    if not overrides and not server_ids:
        return []

    conditions = []
    if overrides:
        conditions.append(ToolDefinition.name.in_(list(overrides)))
    if server_ids:
        conditions.append(ToolDefinition.mcp_server_id.in_(server_ids))
    async with get_session_factory()() as session:
        rows = (
            (
                await session.execute(
                    select(ToolDefinition).where(ToolDefinition.active, or_(*conditions))
                )
            )
            .scalars()
            .all()
        )
        referenced_servers = {row.mcp_server_id for row in rows if row.mcp_server_id is not None}
        servers: dict[uuid.UUID, McpServer] = {}
        if referenced_servers:
            for server in (
                (
                    await session.execute(
                        select(McpServer).where(McpServer.id.in_(referenced_servers))
                    )
                )
                .scalars()
                .all()
            ):
                servers[server.id] = server

    bound: list[BoundTool] = []
    seen: set[str] = set()
    for row in rows:
        if row.name in seen:
            continue
        seen.add(row.name)
        if row.kind == "mcp":
            mcp_server = servers.get(row.mcp_server_id) if row.mcp_server_id else None
            bound.append(
                _bind_mcp_tool(label, row, mcp_server, actor, row.name in require_approval)
            )
        else:
            config = {**(row.default_config or {}), **overrides.get(row.name, {})}
            bound.append(_bind_plugin_tool(label, row, config, actor, row.name in require_approval))
    return bound


async def bind_setup_tools(setup: ResolvedSetup) -> list[BoundTool]:
    overrides: dict[str, dict[str, Any]] = {t.name: dict(t.config_override) for t in setup.tools}
    for skill in setup.skills:
        for ref in skill.tool_refs:
            overrides.setdefault(ref, {})
    return await bind_tools(
        setup.slug, overrides, setup.mcp_server_ids, actor=f"setup:{setup.slug}"
    )
