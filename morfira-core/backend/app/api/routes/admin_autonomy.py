"""Admin API: notification channels, event rules, contacts, manual
heartbeat trigger."""

import uuid
from typing import Any

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy import select

from app.api.auth import require_admin_key
from app.api.rate_limit import rate_limit
from app.autonomy.events import (
    PERSONAL_RULE_MESSAGE,
    RULE_ACTION_REQUIRED_PARAMS,
    assert_known_notifier,
    assert_notifier_not_deprecated,
    probe_channel,
)
from app.autonomy.heartbeat import run_heartbeat_cycle
from app.core.errors import ApiError
from app.core.secret_config import encrypt_secret
from app.db.database import get_session_factory
from app.db.models import Contact, EventRule, NotificationChannel

_deps = [
    Depends(require_admin_key),
    Depends(rate_limit("admin", "rate_limit_admin_per_minute", 120)),
]

channels_router = APIRouter(prefix="/channels", tags=["admin"], dependencies=_deps)
event_rules_router = APIRouter(prefix="/event-rules", tags=["admin"], dependencies=_deps)
contacts_router = APIRouter(prefix="/contacts", tags=["admin"], dependencies=_deps)
heartbeat_router = APIRouter(prefix="/heartbeat", tags=["admin"], dependencies=_deps)


class ChannelIn(BaseModel):
    name: str
    plugin: str
    config: dict[str, Any] = Field(default_factory=dict)
    # The webhook URL of a Slack/Teams channel is a bearer equivalent (K7) — write-only,
    # stored Fernet-encrypted, never returned.
    secret: dict[str, Any] | None = None
    events: list[str] = Field(default_factory=lambda: ["*"])
    active: bool = True


@channels_router.get("")
async def list_channels() -> list[dict[str, Any]]:
    async with get_session_factory()() as session:
        rows = (
            (await session.execute(select(NotificationChannel).order_by(NotificationChannel.name)))
            .scalars()
            .all()
        )
    return [
        {
            "id": str(row.id),
            "name": row.name,
            "plugin": row.plugin,
            "config": row.config or {},
            "has_secret": row.secret_encrypted is not None,
            "events": row.events or [],
            "active": row.active,
        }
        for row in rows
    ]


@channels_router.post("", status_code=201)
async def create_channel(body: ChannelIn) -> dict[str, Any]:
    # First the deprecation (ADR-073), then the typo (ADR-070): `smtp` is installed but should
    # not get a new channel anymore.
    assert_notifier_not_deprecated(body.plugin)
    await assert_known_notifier(body.plugin)
    async with get_session_factory()() as session:
        existing = (
            await session.execute(
                select(NotificationChannel).where(NotificationChannel.name == body.name)
            )
        ).scalar_one_or_none()
        if existing is not None:
            raise ApiError(409, "CHANNEL_EXISTS", f"Channel '{body.name}' already exists")
        daten = body.model_dump()
        secret = daten.pop("secret", None)
        row = NotificationChannel(**daten)
        row.secret_encrypted = encrypt_secret(secret)
        session.add(row)
        await session.commit()
        return {"id": str(row.id), "name": row.name}


@channels_router.post("/{channel_id}/test")
async def probe_channel_route(channel_id: uuid.UUID) -> dict[str, Any]:
    """Send a test message through this channel."""
    return await probe_channel(channel_id)


@channels_router.delete("/{channel_id}", status_code=204)
async def delete_channel(channel_id: uuid.UUID) -> None:
    async with get_session_factory()() as session:
        row = await session.get(NotificationChannel, channel_id)
        if row is None:
            raise ApiError(404, "CHANNEL_NOT_FOUND", f"Channel {channel_id} not found")
        await session.delete(row)
        await session.commit()


class EventRuleIn(BaseModel):
    event: str
    action: str = "create_task"
    params: dict[str, Any] = Field(default_factory=dict)
    active: bool = True


@event_rules_router.get("")
async def list_event_rules() -> list[dict[str, Any]]:
    async with get_session_factory()() as session:
        rows = (await session.execute(select(EventRule).order_by(EventRule.event))).scalars().all()
    return [
        {
            "id": str(row.id),
            "event": row.event,
            "action": row.action,
            "params": row.params or {},
            "active": row.active,
        }
        for row in rows
    ]


def _check_rule(action: str, params: dict[str, Any]) -> None:
    """Only registered actions with their mandatory field (ADR-085: `send_message` and
    `run_agent` were registered but could not be created)."""
    if action not in RULE_ACTION_REQUIRED_PARAMS:
        raise ApiError(
            400, "INVALID_ACTION", f"action must be one of {sorted(RULE_ACTION_REQUIRED_PARAMS)}"
        )
    required = RULE_ACTION_REQUIRED_PARAMS[action]
    if required and not str(params.get(required) or "").strip():
        raise ApiError(400, "MISSING_PARAM", f"action '{action}' needs params.{required}")


async def _check_target(action: str, params: dict[str, Any]) -> None:
    """No rule starts a **personal** agent (ADR-107). Its heartbeat is blocked,
    because the core does not learn of its owner's lock (ADR-093); an event run would have
    the same gap — it would run as the person, even if Morfira has long since locked them. An
    unknown agent is allowed by the rule (as before); on triggering the same check applies."""
    if action != "run_agent":
        return
    from app.agents.registry import get_agent_registry  # local: no cycle

    agent = await get_agent_registry().get(str(params.get("agent") or ""))
    if agent is not None and agent.owner:
        raise ApiError(409, "PERSONAL_AGENT_NO_RULE", PERSONAL_RULE_MESSAGE)


class EventRulePatch(BaseModel):
    event: str | None = None
    action: str | None = None
    params: dict[str, Any] | None = None
    active: bool | None = None


def _rule_out(row: EventRule) -> dict[str, Any]:
    return {
        "id": str(row.id),
        "event": row.event,
        "action": row.action,
        "params": row.params or {},
        "active": row.active,
    }


@event_rules_router.post("", status_code=201)
async def create_event_rule(body: EventRuleIn) -> dict[str, Any]:
    _check_rule(body.action, body.params)
    await _check_target(body.action, body.params)
    async with get_session_factory()() as session:
        row = EventRule(**body.model_dump())
        session.add(row)
        await session.commit()
        return {"id": str(row.id), "event": row.event}


@event_rules_router.put("/{rule_id}")
async def update_event_rule(rule_id: uuid.UUID, body: EventRulePatch) -> dict[str, Any]:
    """Change a rule instead of deleting and recreating it (ADR-085)."""
    async with get_session_factory()() as session:
        row = await session.get(EventRule, rule_id)
        if row is None:
            raise ApiError(404, "RULE_NOT_FOUND", f"Rule {rule_id} not found")
        changes = body.model_dump(exclude_unset=True)
        action = changes.get("action", row.action)
        params = changes.get("params", row.params or {})
        _check_rule(action, params)
        await _check_target(action, params)
        for attr, value in changes.items():
            setattr(row, attr, value)
        await session.commit()
        return _rule_out(row)


@event_rules_router.delete("/{rule_id}", status_code=204)
async def delete_event_rule(rule_id: uuid.UUID) -> None:
    async with get_session_factory()() as session:
        row = await session.get(EventRule, rule_id)
        if row is None:
            raise ApiError(404, "RULE_NOT_FOUND", f"Rule {rule_id} not found")
        await session.delete(row)
        await session.commit()


class ContactIn(BaseModel):
    name: str
    kind: str = "human"
    address: str | None = None


@contacts_router.get("")
async def list_contacts() -> list[dict[str, Any]]:
    async with get_session_factory()() as session:
        rows = (await session.execute(select(Contact).order_by(Contact.name))).scalars().all()
    return [
        {"id": str(row.id), "name": row.name, "kind": row.kind, "address": row.address}
        for row in rows
    ]


@contacts_router.post("", status_code=201)
async def create_contact(body: ContactIn) -> dict[str, Any]:
    if body.kind not in ("agent", "human"):
        raise ApiError(400, "INVALID_KIND", "kind must be agent or human")
    async with get_session_factory()() as session:
        existing = (
            await session.execute(select(Contact).where(Contact.name == body.name))
        ).scalar_one_or_none()
        if existing is not None:
            raise ApiError(409, "CONTACT_EXISTS", f"Contact '{body.name}' already exists")
        row = Contact(**body.model_dump())
        session.add(row)
        await session.commit()
        return {"id": str(row.id), "name": row.name}


@contacts_router.delete("/{contact_id}", status_code=204)
async def delete_contact(contact_id: uuid.UUID) -> None:
    async with get_session_factory()() as session:
        row = await session.get(Contact, contact_id)
        if row is None:
            raise ApiError(404, "CONTACT_NOT_FOUND", f"Contact {contact_id} not found")
        await session.delete(row)
        await session.commit()


@heartbeat_router.post("/{agent_name}/run")
async def trigger_heartbeat(agent_name: str) -> dict[str, Any]:
    return await run_heartbeat_cycle(agent_name)
