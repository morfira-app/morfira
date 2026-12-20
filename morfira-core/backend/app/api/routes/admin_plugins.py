"""Admin API for the plugin registry (CRUD + reload, ADR-001).

Every mutation triggers a registry reload — activation/deactivation and
config changes apply without restart.
"""

import uuid
from typing import Any

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy import select

from app.api.auth import require_admin_key
from app.api.rate_limit import rate_limit
from app.core.errors import ApiError
from app.core.secret_config import encrypt_secret
from app.db.database import get_session_factory
from app.db.models import Plugin
from app.pluginkernel.contracts import CONTRACTS
from app.pluginkernel.registry import get_plugin_registry, plugins_root
from app.pluginkernel.security_scan import scan_plugin_report
from app.tools.catalog import sync_tool_catalog


async def _reload_plugins() -> None:
    await get_plugin_registry().load()
    await sync_tool_catalog()


async def _deactivate_with_reason(plugin_id: uuid.UUID) -> str:
    """Take back an activation and report what it failed on.

    The reason is in ``last_error``, which the registry set while loading — read BEFORE
    reloading, because for inactive plugins the registry does not write it anew."""
    async with get_session_factory()() as session:
        row = await session.get(Plugin, plugin_id)
        reason = (row.last_error if row is not None else None) or "no reason reported"
        if row is not None:
            row.active = False
            await session.commit()
    await _reload_plugins()
    return reason


router = APIRouter(
    prefix="/plugins",
    tags=["admin"],
    dependencies=[
        Depends(require_admin_key),
        Depends(rate_limit("admin", "rate_limit_admin_per_minute", 120)),
    ],
)


class PluginIn(BaseModel):
    name: str
    version: str = "0.1.0"
    type: str
    module_path: str
    entrypoint: str
    config: dict[str, Any] = Field(default_factory=dict)
    # Credentials that the plugin needs (K7) — write-only, Fernet-encrypted, never
    # returned. The visible `config` stays visible: an operator must be able to read and change
    # their settings.
    secret: dict[str, Any] | None = None
    active: bool = True


class PluginPatch(BaseModel):
    version: str | None = None
    type: str | None = None
    module_path: str | None = None
    entrypoint: str | None = None
    config: dict[str, Any] | None = None
    secret: dict[str, Any] | None = None  # write-only; {} löscht
    active: bool | None = None


class PluginOut(BaseModel):
    id: uuid.UUID
    name: str
    version: str
    type: str
    module_path: str
    entrypoint: str
    config: dict[str, Any]
    has_secret: bool
    active: bool
    last_error: str | None
    loaded: bool
    security_findings: dict[str, Any] | None


def _validate_type(contract_type: str) -> None:
    if contract_type not in CONTRACTS:
        raise ApiError(
            400,
            "UNKNOWN_CONTRACT_TYPE",
            f"Unknown contract type '{contract_type}' (known: {sorted(CONTRACTS)})",
        )


def _to_out(row: Plugin) -> PluginOut:
    return PluginOut(
        id=row.id,
        name=row.name,
        version=row.version,
        type=row.type,
        module_path=row.module_path,
        entrypoint=row.entrypoint,
        config=row.config or {},
        has_secret=row.secret_encrypted is not None,
        active=row.active,
        last_error=row.last_error,
        loaded=get_plugin_registry().is_loaded(row.name),
        security_findings=row.security_findings,
    )


async def _fetch_out(plugin_id: uuid.UUID) -> PluginOut:
    async with get_session_factory()() as session:
        row = await session.get(Plugin, plugin_id)
    if row is None:
        raise ApiError(404, "PLUGIN_NOT_FOUND", f"Plugin {plugin_id} not found")
    return _to_out(row)


@router.get("", response_model=list[PluginOut])
async def list_plugins() -> list[PluginOut]:
    async with get_session_factory()() as session:
        rows = (await session.execute(select(Plugin).order_by(Plugin.name))).scalars().all()
    return [_to_out(row) for row in rows]


@router.post("", response_model=PluginOut, status_code=201)
async def create_plugin(body: PluginIn) -> PluginOut:
    _validate_type(body.type)
    async with get_session_factory()() as session:
        existing = (
            await session.execute(select(Plugin).where(Plugin.name == body.name))
        ).scalar_one_or_none()
        if existing is not None:
            raise ApiError(409, "PLUGIN_EXISTS", f"Plugin '{body.name}' already exists")
        daten = body.model_dump()
        # `secret` is not a column but the write-only input to `secret_encrypted` (K7).
        row = Plugin(**{k: v for k, v in daten.items() if k != "secret"})
        row.secret_encrypted = encrypt_secret(daten.get("secret"))
        session.add(row)
        await session.commit()
        plugin_id = row.id
    await _reload_plugins()
    # Creating succeeds even for a plugin that does not load — the registration is documentation
    # (ADR-001), and the failure is reported in `last_error`. It still does not become active:
    # the same rule as on activating, otherwise the back door would stand open (ADR-023).
    if body.active and not get_plugin_registry().is_loaded(body.name):
        await _deactivate_with_reason(plugin_id)
    return await _fetch_out(plugin_id)


@router.put("/{plugin_id}", response_model=PluginOut)
async def update_plugin(plugin_id: uuid.UUID, body: PluginPatch) -> PluginOut:
    changes = body.model_dump(exclude_unset=True)
    if "type" in changes:
        _validate_type(changes["type"])
    async with get_session_factory()() as session:
        row = await session.get(Plugin, plugin_id)
        if row is None:
            raise ApiError(404, "PLUGIN_NOT_FOUND", f"Plugin {plugin_id} not found")
        if "secret" in changes:
            row.secret_encrypted = encrypt_secret(changes.pop("secret"))
        for attr, value in changes.items():
            setattr(row, attr, value)
        await session.commit()
        name = row.name
    await _reload_plugins()
    # ACTIVE MEANS LOADED (ADR-023). Until 2026-09 an activation that the core could not
    # load stayed in place: administration showed "active", `loaded` was false, and the error only
    # came at the
    # first call of the plugin — for an embedder that is when saving a note, long after the
    # decision. A human who activates here now gets the refusal immediately.
    if changes.get("active") is True and not get_plugin_registry().is_loaded(name):
        reason = await _deactivate_with_reason(plugin_id)
        raise ApiError(
            422,
            "PLUGIN_NOT_LOADABLE",
            f"Plugin '{name}' cannot be loaded and therefore stays inactive: {reason}",
        )
    return await _fetch_out(plugin_id)


@router.delete("/{plugin_id}", status_code=204)
async def delete_plugin(plugin_id: uuid.UUID) -> None:
    async with get_session_factory()() as session:
        row = await session.get(Plugin, plugin_id)
        if row is None:
            raise ApiError(404, "PLUGIN_NOT_FOUND", f"Plugin {plugin_id} not found")
        await session.delete(row)
        await session.commit()
    await _reload_plugins()


@router.post("/{plugin_id}/scan", response_model=PluginOut)
async def scan_plugin(plugin_id: uuid.UUID) -> PluginOut:
    """Re-run the static security scan (N7) against the plugin's current on-disk source and
    store the report. Purely static — does not import/reload the plugin."""
    async with get_session_factory()() as session:
        row = await session.get(Plugin, plugin_id)
        if row is None:
            raise ApiError(404, "PLUGIN_NOT_FOUND", f"Plugin {plugin_id} not found")
        row.security_findings = scan_plugin_report(row.module_path, plugins_root())
        await session.commit()
    return await _fetch_out(plugin_id)


@router.post("/reload", response_model=list[PluginOut])
async def reload_plugins() -> list[PluginOut]:
    await _reload_plugins()
    return await list_plugins()
