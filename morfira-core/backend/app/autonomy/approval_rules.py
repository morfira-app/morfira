"""Approval rules (ADR-087, ADR-009 stage 2).

A human can decide in advance: “This action of this agent may run without a follow-up question
if …”. Narrowly cut, because a rule **replaces** an approval:

- **one** agent (name) and **one** tool — no wildcards;
- the agent needs a **responsible person** (ADR-085): without someone who vouches for it, no
  advance yes;
- conditions on the arguments (``equals``, ``in``, ``prefix``, ``suffix``, ``max``) — **all**
  must hold, a missing argument never holds;
- at most ``max_per_day`` auto-approvals per rule and day (UTC), after that the action waits again
  for a human.

The approval remains a row in ``approvals`` (``decided_by = regel:<name>``), is executed through the
same
dispatcher (``dispatch_one``) and appears in the audit — it only saves the waiting time.
"""

from __future__ import annotations

import logging
import uuid
from datetime import UTC, datetime
from datetime import time as dt_time
from typing import Any

from sqlalchemy import func, select

from app.core.errors import ApiError
from app.db.database import get_session_factory
from app.db.models import Approval, ApprovalRule

logger = logging.getLogger(__name__)

OPERATORS = ("equals", "in", "prefix", "suffix", "max")
DECIDED_PREFIX = "regel:"


def condition_errors(conditions: dict[str, Any]) -> list[str]:
    errors: list[str] = []
    for arg, cond in conditions.items():
        if not isinstance(cond, dict) or len(cond) != 1 or next(iter(cond)) not in OPERATORS:
            errors.append(f"{arg}: exactly one operator from {OPERATORS}")
            continue
        op, value = next(iter(cond.items()))
        if op == "in" and not isinstance(value, list):
            errors.append(f"{arg}: 'in' needs a list")
        if op in ("prefix", "suffix") and not isinstance(value, str):
            errors.append(f"{arg}: '{op}' needs a text")
        if op == "max" and not isinstance(value, int | float):
            errors.append(f"{arg}: 'max' needs a number")
    return errors


def conditions_hold(conditions: dict[str, Any], arguments: dict[str, Any]) -> bool:
    for arg, cond in conditions.items():
        if arg not in arguments:
            return False
        value = arguments[arg]
        op, expected = next(iter(cond.items()))
        if op == "equals" and value != expected:
            return False
        if op == "in" and value not in expected:
            return False
        if op == "prefix" and not str(value).startswith(expected):
            return False
        if op == "suffix" and not str(value).endswith(expected):
            return False
        if op == "max":
            try:
                if float(value) > float(expected):
                    return False
            except (TypeError, ValueError):
                return False
    return True


def serialize(row: ApprovalRule) -> dict[str, Any]:
    return {
        "id": str(row.id),
        "name": row.name,
        "agent": row.agent,
        "tool": row.tool,
        "conditions": row.conditions or {},
        "max_per_day": row.max_per_day,
        "active": row.active,
        "created_by": row.created_by,
        "created_at": row.created_at.isoformat() if row.created_at else None,
    }


async def list_rules(agent: str | None = None) -> list[dict[str, Any]]:
    query = select(ApprovalRule).order_by(ApprovalRule.agent, ApprovalRule.name)
    if agent is not None:
        query = query.where(ApprovalRule.agent == agent)
    async with get_session_factory()() as session:
        rows = (await session.execute(query)).scalars().all()
    return [serialize(r) for r in rows]


def _check(conditions: dict[str, Any], max_per_day: int) -> None:
    errors = condition_errors(conditions)
    if max_per_day < 1 or max_per_day > 1000:
        errors.append("max_per_day: 1 to 1000")
    if errors:
        raise ApiError(400, "INVALID_APPROVAL_RULE", "; ".join(errors))


async def create_rule(
    name: str,
    agent: str,
    tool: str,
    conditions: dict[str, Any],
    max_per_day: int,
    created_by: str | None,
) -> dict[str, Any]:
    _check(conditions, max_per_day)
    async with get_session_factory()() as session:
        if (
            await session.execute(select(ApprovalRule).where(ApprovalRule.name == name))
        ).scalar_one_or_none() is not None:
            raise ApiError(409, "APPROVAL_RULE_EXISTS", f"Rule '{name}' already exists")
        row = ApprovalRule(
            name=name,
            agent=agent,
            tool=tool,
            conditions=conditions,
            max_per_day=max_per_day,
            created_by=created_by,
        )
        session.add(row)
        await session.commit()
        await session.refresh(row)
        return serialize(row)


async def update_rule(rule_id: uuid.UUID, changes: dict[str, Any]) -> dict[str, Any]:
    async with get_session_factory()() as session:
        row = await session.get(ApprovalRule, rule_id)
        if row is None:
            raise ApiError(404, "APPROVAL_RULE_NOT_FOUND", "Rule not found")
        _check(
            changes.get("conditions", row.conditions or {}),
            changes.get("max_per_day", row.max_per_day),
        )
        for key in ("conditions", "max_per_day", "active"):
            if key in changes:
                setattr(row, key, changes[key])
        await session.commit()
        await session.refresh(row)
        return serialize(row)


async def delete_rule(rule_id: uuid.UUID) -> None:
    async with get_session_factory()() as session:
        row = await session.get(ApprovalRule, rule_id)
        if row is None:
            raise ApiError(404, "APPROVAL_RULE_NOT_FOUND", "Rule not found")
        await session.delete(row)
        await session.commit()


async def _used_today(rule_name: str) -> int:
    start = datetime.combine(datetime.now(UTC).date(), dt_time.min, tzinfo=UTC)
    async with get_session_factory()() as session:
        total = (
            await session.execute(
                select(func.count())
                .select_from(Approval)
                .where(
                    Approval.decided_by == f"{DECIDED_PREFIX}{rule_name}",
                    Approval.decided_at >= start,
                )
            )
        ).scalar()
    return int(total or 0)


async def matching_rule(
    requester: str, tool: str, arguments: dict[str, Any]
) -> ApprovalRule | None:
    """The first active rule that approves this request — or ``None``."""
    from app.agents.registry import get_agent_registry  # local: no cycle

    agent = await get_agent_registry().get(requester)
    if agent is None or not agent.responsible:
        return None
    async with get_session_factory()() as session:
        rows = (
            (
                await session.execute(
                    select(ApprovalRule)
                    .where(
                        ApprovalRule.active,
                        ApprovalRule.agent == requester,
                        ApprovalRule.tool == tool,
                    )
                    .order_by(ApprovalRule.name)
                )
            )
            .scalars()
            .all()
        )
    for rule in rows:
        if not conditions_hold(rule.conditions or {}, arguments):
            continue
        if await _used_today(rule.name) >= rule.max_per_day:
            logger.info("approval rule %r: daily cap reached", rule.name)
            continue
        return rule
    return None


async def apply(
    approval_id: str, requester: str, tool: str, arguments: dict[str, Any]
) -> tuple[str, dict[str, Any]] | None:
    """If a rule applies, the approval just created is granted in its name and executed
    immediately. Returns: (rule name, executed approval) — or ``None``, then it waits."""
    from app.autonomy import approvals  # local: approvals imports the events

    rule = await matching_rule(requester, tool, arguments)
    if rule is None:
        return None
    await approvals.decide(uuid.UUID(approval_id), True, f"{DECIDED_PREFIX}{rule.name}")
    executed = await approvals.dispatch_one(uuid.UUID(approval_id))
    if executed is None:
        return None
    return rule.name, executed
