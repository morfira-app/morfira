"""Approval workflow (ADR-009): external writes create approval requests,
humans decide, the dispatcher executes approved tool actions.

Soft delete + structured audit log on every status change. Events are
emitted after commit."""

import logging
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any, cast

from sqlalchemy import select, update

from app.agents.guardrails import validate_args
from app.autonomy.audit import audit
from app.autonomy.events import (
    EVENT_APPROVAL_DECIDED,
    EVENT_APPROVAL_EXECUTED,
    EVENT_APPROVAL_REQUESTED,
    emit_event,
)
from app.core.errors import ApiError
from app.db.database import get_session_factory
from app.db.models import Approval, ToolDefinition
from app.db.settings_service import get_settings_service
from app.pluginkernel.registry import get_plugin_registry

logger = logging.getLogger(__name__)

#: Intermediate state while the dispatcher executes an approved action (`_claim`).
DISPATCHING = "dispatching"
#: ADR-106: The execution was interrupted (restart) or ended without a result — whether it happened,
#: the core does not know. Nothing is repeated: whoever approved it checks and records it.
UNCERTAIN = "uncertain"
#: After this many minutes without a result, an execution counts as uncertain.
UNCERTAIN_AFTER_MINUTES = 30


def _rowcount(result: Any) -> int:
    """How many rows an UPDATE hit (`CursorResult.rowcount`)."""
    return int(getattr(result, "rowcount", 0) or 0)


def serialize(row: Approval) -> dict[str, Any]:
    return {
        "id": str(row.id),
        "requester": row.requester,
        "action_type": row.action_type,
        "payload": row.payload or {},
        "status": row.status,
        "decided_by": row.decided_by,
        "decided_at": row.decided_at.isoformat() if row.decided_at else None,
        "expires_at": row.expires_at.isoformat() if row.expires_at else None,
        "executed_at": row.executed_at.isoformat() if row.executed_at else None,
        "result": row.result,
        "created_at": row.created_at.isoformat() if row.created_at else None,
    }


def _for_whom(payload: dict[str, Any] | None) -> dict[str, str]:
    """Whom the event of an approval concerns (ADR-093): the agent's responsible person, as stated
    in
    the approval. Morfira delivers the notification **to them** instead of to all admins — without
    this, the old path remains."""
    responsible = (payload or {}).get("responsible")
    if isinstance(responsible, str) and responsible.strip():
        return {"responsible": responsible.strip()}
    return {}


async def request_approval(requester: str, action_type: str, payload: dict[str, Any]) -> str:
    ttl_hours = get_settings_service().get_int("approval_ttl_hours", 72)
    async with get_session_factory()() as session:
        row = Approval(
            requester=requester,
            action_type=action_type,
            payload=payload,
            status="pending",
            expires_at=datetime.now(UTC) + timedelta(hours=ttl_hours),
        )
        session.add(row)
        await session.commit()
        approval_id = str(row.id)
    audit(
        "approval_requested", approval_id=approval_id, requester=requester, action_type=action_type
    )
    await emit_event(
        EVENT_APPROVAL_REQUESTED,
        {
            "approval_id": approval_id,
            "requester": requester,
            "action_type": action_type,
            **_for_whom(payload),
        },
    )
    return approval_id


class ApprovalGatewayImpl:
    """contracts.ApprovalRequestGateway implementation for tools."""

    async def request(self, requester: str, action_type: str, payload: dict[str, Any]) -> str:
        return await request_approval(requester, action_type, payload)


def _ergebnis_setzen(row: Approval, status: str, result_text: str) -> None:
    """The result of an execution — it wins over an “uncertain” after a timeout, not over
    a human's note (ADR-106). The result is there in any case."""
    if row.status in (DISPATCHING, UNCERTAIN):
        row.status = status
    row.executed_at = datetime.now(UTC)
    row.result = result_text


async def mark_interrupted() -> int:
    """At startup: whatever is still ``dispatching`` was begun by the previous process and not
    finished — its outcome is uncertain (ADR-106). The core runs as one process; the new one
    executes
    none of it."""
    async with get_session_factory()() as session:
        result = await session.execute(
            update(Approval)
            .where(Approval.deleted_at.is_(None), Approval.status == DISPATCHING)
            .values(status=UNCERTAIN)
        )
        await session.commit()
    count = _rowcount(result)
    if count:
        logger.warning("approvals with interrupted execution: %d — outcome uncertain", count)
    return count


async def _ungewiss_nachziehen() -> None:
    """An execution without a result after the deadline is uncertain — caught up on read."""
    grenze = datetime.now(UTC) - timedelta(minutes=UNCERTAIN_AFTER_MINUTES)
    async with get_session_factory()() as session:
        await session.execute(
            update(Approval)
            .where(
                Approval.deleted_at.is_(None),
                Approval.status == DISPATCHING,
                Approval.dispatched_at.is_not(None),
                Approval.dispatched_at < grenze,
            )
            .values(status=UNCERTAIN)
        )
        await session.commit()


async def resolve_uncertain(approval_id: uuid.UUID, happened: bool, by: str) -> dict[str, Any]:
    """Records the outcome of an uncertain approval (ADR-106): whoever approved
    has checked. ``happened`` ⇒ ``executed``, otherwise ``failed`` — never a new execution."""
    async with get_session_factory()() as session:
        result = await session.execute(
            update(Approval)
            .where(
                Approval.id == approval_id,
                Approval.deleted_at.is_(None),
                Approval.status == UNCERTAIN,
                Approval.decided_by == by,
            )
            .values(
                status="executed" if happened else "failed",
                result=f"Outcome uncertain — checked by {by}: "
                + ("happened" if happened else "did not happen"),
            )
        )
        await session.commit()
        if _rowcount(result) != 1:
            raise ApiError(404, "APPROVAL_NOT_FOUND", "No pending approval of this person")
        row = await session.get(Approval, approval_id)
        assert row is not None
        serialized = serialize(row)
    audit(
        "approval_resolved",
        approval_id=str(approval_id),
        happened=happened,
        by=by,
    )
    return serialized


async def list_approvals(status: str | None = None, limit: int = 50) -> list[dict[str, Any]]:
    await _ungewiss_nachziehen()
    query = (
        select(Approval)
        .where(Approval.deleted_at.is_(None))
        .order_by(Approval.created_at.desc())
        .limit(limit)
    )
    if status is not None:
        query = query.where(Approval.status == status)
    async with get_session_factory()() as session:
        rows = (await session.execute(query)).scalars().all()
    return [serialize(row) for row in rows]


async def _corrected_payload(
    session: Any, approval_id: uuid.UUID, arguments: dict[str, Any], decided_by: str
) -> dict[str, Any] | None:
    """ADR-116: the payload with the human's correction — or ``None`` if nothing changed.

    Checked against the tool's own schema (the same check as a model's call), and only keys the
    schema or the original arguments know: a correction changes values, it does not hand the tool
    something new to do. Original and correction both stay in the approval, with the person."""
    row = await session.get(Approval, approval_id)
    if row is None or row.deleted_at is not None:
        raise ApiError(404, "APPROVAL_NOT_FOUND", f"Approval {approval_id} not found")
    payload = dict(row.payload or {})
    tool = payload.get("tool")
    if not tool:
        raise ApiError(400, "NOT_A_TOOL_APPROVAL", "Only the arguments of a tool can be corrected")
    original = dict(payload.get("arguments") or {})
    if arguments == original:
        return None
    definition = (
        await session.execute(select(ToolDefinition).where(ToolDefinition.name == tool))
    ).scalar_one_or_none()
    schema = definition.parameters_schema if definition is not None else {}
    known = set(original) | set((schema or {}).get("properties") or {})
    unknown = sorted(set(arguments) - known)
    if unknown:
        raise ApiError(422, "INVALID_ARGUMENTS", f"Unknown argument(s): {', '.join(unknown)}")
    violation = validate_args(arguments, schema)
    if violation:
        raise ApiError(422, "INVALID_ARGUMENTS", violation)
    return {
        **payload,
        "arguments": arguments,
        "original_arguments": original,
        "corrected_by": decided_by[:100],
    }


async def decide(
    approval_id: uuid.UUID,
    approve: bool,
    decided_by: str,
    arguments: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Decides an open request — exactly once.

    The change `pending` → `approved`/`rejected` is **one conditional UPDATE** (ADR-036): reading,
    checking, writing in three steps let two simultaneous decisions both through, and
    the second overwrote the first together with `decided_by`.

    ``arguments`` (ADR-116) approves **with a correction**: the tool runs with exactly these
    arguments; the original stays in the approval next to them. Only together with ``approve``."""
    if arguments is not None and not approve:
        raise ApiError(400, "CORRECTION_NEEDS_APPROVAL", "A correction is an approval")
    now = datetime.now(UTC)
    async with get_session_factory()() as session:
        corrected = (
            await _corrected_payload(session, approval_id, arguments, decided_by)
            if arguments is not None
            else None
        )
        changed = await session.execute(
            update(Approval)
            .where(
                Approval.id == approval_id,
                Approval.deleted_at.is_(None),
                Approval.status == "pending",
            )
            .values(
                status="approved" if approve else "rejected",
                decided_by=decided_by[:100],
                decided_at=now,
                **({"payload": corrected} if corrected is not None else {}),
            )
        )
        await session.commit()
        row = await session.get(Approval, approval_id, populate_existing=True)
        if row is None or row.deleted_at is not None:
            raise ApiError(404, "APPROVAL_NOT_FOUND", f"Approval {approval_id} not found")
        if _rowcount(changed) != 1:
            raise ApiError(409, "APPROVAL_NOT_PENDING", f"Approval is '{row.status}'")
        serialized = serialize(row)
    audit(
        "approval_decided",
        approval_id=str(approval_id),
        status=serialized["status"],
        decided_by=decided_by,
    )
    if corrected is not None:
        audit(
            "approval_corrected",
            approval_id=str(approval_id),
            decided_by=decided_by,
            original=corrected["original_arguments"],
            corrected=corrected["arguments"],
        )
    await emit_event(EVENT_APPROVAL_DECIDED, serialized)
    return serialized


#: Withdrawn because the run that requested the approval was canceled (ADR-085).
WITHDRAWN = "withdrawn"


async def withdraw_for_run(run_id: uuid.UUID, by: str) -> int:
    """Withdraws the **open** approvals of a canceled run (ADR-085).

    Only `pending`: what a human has already granted stays their decision and is not
    silently revoked. Since ADR-085 the identifier is in the payload (`run_id`); filtering happens
    in Python, because JSON queries differ between SQLite and PostgreSQL and the list of
    open approvals is small."""
    key = str(run_id)
    now = datetime.now(UTC)
    withdrawn: list[dict[str, Any]] = []
    async with get_session_factory()() as session:
        rows = (
            (
                await session.execute(
                    select(Approval).where(
                        Approval.deleted_at.is_(None), Approval.status == "pending"
                    )
                )
            )
            .scalars()
            .all()
        )
        for row in rows:
            if (row.payload or {}).get("run_id") != key:
                continue
            row.status = WITHDRAWN
            row.decided_by = f"system:abbruch:{by}"[:100]
            row.decided_at = now
            withdrawn.append(serialize(row))
        await session.commit()
    for item in withdrawn:
        audit("approval_withdrawn", approval_id=item["id"], run_id=key, by=by)
        await emit_event(EVENT_APPROVAL_DECIDED, item)
    return len(withdrawn)


async def expire_due() -> int:
    now = datetime.now(UTC)
    expired = 0
    async with get_session_factory()() as session:
        rows = (
            (
                await session.execute(
                    select(Approval).where(
                        Approval.deleted_at.is_(None),
                        Approval.status == "pending",
                        Approval.expires_at.is_not(None),
                    )
                )
            )
            .scalars()
            .all()
        )
        for row in rows:
            expires = row.expires_at
            if expires is not None and expires.tzinfo is None:
                expires = expires.replace(tzinfo=UTC)
            if expires is not None and expires <= now:
                row.status = "expired"
                expired += 1
                audit("approval_expired", approval_id=str(row.id))
        await session.commit()
    return expired


async def _execute(row_id: uuid.UUID, payload: dict[str, Any], requester: str) -> tuple[str, str]:
    """Execute an approved tool action. Returns (status, result_text)."""
    tool_name = payload.get("tool")
    if not tool_name:
        return "approved", "Manual action — nothing to dispatch"
    async with get_session_factory()() as session:
        definition = (
            await session.execute(select(ToolDefinition).where(ToolDefinition.name == tool_name))
        ).scalar_one_or_none()
    executor = _EXECUTORS.get(definition.kind) if definition is not None else None
    if definition is None or executor is None:
        return "failed", f"Tool '{tool_name}' not found in catalog"
    return await executor(row_id, definition, payload, requester)


async def _execute_plugin(
    row_id: uuid.UUID, definition: ToolDefinition, payload: dict[str, Any], requester: str
) -> tuple[str, str]:

    if not definition.plugin:
        return "failed", f"Tool '{definition.name}' not found in catalog"
    plugin = get_plugin_registry().get_tool(definition.plugin)
    if plugin is None:
        return "failed", f"Tool plugin '{definition.plugin}' is not loaded"
    # The same context as when binding (knowledge, autonomy, approvals): without the gateways, every
    # approved action of a tool that needs them — `create_task`, `send_message` — failed
    # with “Autonomy gateway is not available”, granted by hand as well as by rule (live finding
    # ADR-087).
    from app.tools.binder import _make_context  # local: the binder imports this module

    ctx = _make_context(payload.get("config") or {}, requester)
    try:
        result = await plugin.run(payload.get("arguments") or {}, ctx)
    except Exception as exc:
        logger.warning("approval dispatch failed for %s", row_id, exc_info=True)
        return "failed", f"Execution failed: {str(exc)[:300]}"
    return ("failed" if result.error else "executed"), result.content[:2000]


async def _execute_mcp(
    row_id: uuid.UUID, definition: ToolDefinition, payload: dict[str, Any], requester: str
) -> tuple[str, str]:
    """An approved tool of a connected MCP server (audit S-07 creates the approval).

    Until 2026-11 the dispatcher knew only plugins: every MCP approval ended as `failed`. Server
    and catalog entry are rechecked **on execution** — hours can pass between approval and
    execution, and whoever has shut down the server in the meantime has decided that nothing
    happens there anymore."""
    from app.db.models import McpServer
    from app.knowledge.acl import current_end_user
    from app.pluginkernel.contracts import McpConnectorPlugin
    from app.tools.binder import on_behalf_config, server_config

    if not definition.active:
        return "failed", f"Tool '{definition.name}' is inactive"
    async with get_session_factory()() as session:
        server = (
            await session.get(McpServer, definition.mcp_server_id)
            if definition.mcp_server_id
            else None
        )
    if server is None or not server.active:
        return "failed", f"Tool '{definition.name}' is not available (MCP server inactive)"
    connector = get_plugin_registry().get(
        McpConnectorPlugin.contract_type, f"mcp_{server.transport}"
    )
    if connector is None:
        return "failed", f"No MCP connector for transport '{server.transport}'"
    config = server_config(server)
    if server.forward_end_user:
        # ADR-094, addendum (finding B10): a server on behalf of needs the person also when
        # executing after the approval — it is in the approval (`started_by`, from the run). Without
        # them
        # it is not called: the access would otherwise speak for nobody or reject.
        person = str(payload.get("started_by") or "")
        token = current_end_user.set(person or None)
        try:
            im_auftrag = on_behalf_config(server, config)
        finally:
            current_end_user.reset(token)
        if im_auftrag is None:
            return "failed", (
                f"Tool '{definition.name}' runs on behalf of a person, but the approval names none"
            )
        config = im_auftrag
    try:
        content = await cast(McpConnectorPlugin, connector).call_tool(
            config,
            definition.mcp_tool or definition.name,
            payload.get("arguments") or {},
        )
    except Exception as exc:
        logger.warning("approval dispatch failed for %s", row_id, exc_info=True)
        return "failed", f"Execution failed: {str(exc)[:300]}"
    return "executed", content[:2000]


#: How an approved tool is executed, per `tool_definitions.kind` — one entry per kind
#: instead of a type switch in `_execute`. A kind without an entry fails visibly (“not found”).
_EXECUTORS = {"plugin": _execute_plugin, "mcp": _execute_mcp}


async def _claim(approval_id: uuid.UUID) -> bool:
    """Takes an approved request into possession for execution — atomically (ADR-036).

    Heartbeat and administration trigger the dispatcher independently of each other. Before, both
    read
    the same `approved` rows and both executed them: an email sent twice, a booking
    created twice. The conditional UPDATE to `dispatching` lets exactly one win.
    If the process dies in the middle of the execution, the row stays at `dispatching` — better
    a visibly hanging action that a human checks than one executed twice."""
    async with get_session_factory()() as session:
        claimed = await session.execute(
            update(Approval)
            .where(
                Approval.id == approval_id,
                Approval.deleted_at.is_(None),
                Approval.status == "approved",
            )
            .values(status=DISPATCHING, dispatched_at=datetime.now(UTC))
        )
        await session.commit()
    return _rowcount(claimed) == 1


async def dispatch_one(approval_id: uuid.UUID) -> dict[str, Any] | None:
    """Executes **one** granted approval immediately (ADR-086; Mensch und Agent E12: after the
    approval the action runs immediately, with frozen parameters) — instead of waiting for the next
    heartbeat. Same path as the dispatcher: `_claim`, `_execute`, event."""
    async with get_session_factory()() as session:
        row = await session.get(Approval, approval_id)
        if row is None or row.deleted_at is not None or row.status != "approved":
            return None
        payload, requester = dict(row.payload or {}), row.requester
    if not payload.get("tool") or not await _claim(approval_id):
        return None
    status, result_text = await _execute(approval_id, payload, requester)
    async with get_session_factory()() as session:
        row = await session.get(Approval, approval_id)
        if row is None:
            return None
        _ergebnis_setzen(row, status, result_text)
        await session.commit()
        serialized = serialize(row)
    audit("approval_" + status, approval_id=str(approval_id), result=result_text[:200])
    await emit_event(
        EVENT_APPROVAL_EXECUTED,
        {"approval_id": str(approval_id), "status": status, **_for_whom(payload)},
    )
    return serialized


async def dispatch_approved(requester: str | None = None, limit: int = 20) -> dict[str, int]:
    """Execute approved actions (heartbeat phase A / admin trigger)."""
    query = (
        select(Approval)
        .where(Approval.deleted_at.is_(None), Approval.status == "approved")
        .order_by(Approval.created_at)
        .limit(limit)
    )
    if requester is not None:
        query = query.where(Approval.requester == requester)
    async with get_session_factory()() as session:
        rows = (await session.execute(query)).scalars().all()
        candidates = [(row.id, row.payload or {}, row.requester) for row in rows]

    summary = {"executed": 0, "failed": 0, "skipped": 0}
    for approval_id, payload, row_requester in candidates:
        if not payload.get("tool"):
            summary["skipped"] += 1
            continue
        if not await _claim(approval_id):
            continue  # another run already has it — do not execute it again
        status, result_text = await _execute(approval_id, payload, row_requester)
        async with get_session_factory()() as session:
            row = await session.get(Approval, approval_id)
            if row is None:
                continue
            _ergebnis_setzen(row, status, result_text)
            await session.commit()
        audit("approval_" + status, approval_id=str(approval_id), result=result_text[:200])
        await emit_event(
            EVENT_APPROVAL_EXECUTED,
            {"approval_id": str(approval_id), "status": status, **_for_whom(payload)},
        )
        summary["executed" if status == "executed" else "failed"] += 1
    return summary
