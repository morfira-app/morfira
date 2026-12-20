"""Admin API: DB-managed API keys (ADR-010).

Keys are stored hashed; the plaintext is returned **once** on creation and
never again. Revocation is a soft-delete (audit trail). Admin-scoped."""

import secrets
import uuid
from datetime import UTC, datetime
from typing import Any

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from sqlalchemy import select

from app.api.auth import KNOWN_SCOPES, SCOPE_API, SCOPE_MCP, hash_key, require_admin_key
from app.api.rate_limit import rate_limit
from app.core.errors import ApiError
from app.db.database import get_session_factory
from app.db.models import ApiKey

router = APIRouter(
    prefix="/api-keys",
    tags=["admin"],
    dependencies=[
        Depends(require_admin_key),
        Depends(rate_limit("admin", "rate_limit_admin_per_minute", 120)),
    ],
)


class ApiKeyIn(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    scopes: list[str] = Field(default_factory=lambda: [SCOPE_API])
    principal_groups: list[str] = Field(default_factory=list)


class ApiKeyPatch(BaseModel):
    name: str | None = Field(default=None, max_length=100)
    scopes: list[str] | None = None
    principal_groups: list[str] | None = None
    active: bool | None = None


def _serialize(row: ApiKey) -> dict[str, Any]:
    return {
        "id": str(row.id),
        "name": row.name,
        "scopes": row.scopes or [],
        # Visible, not secret: the groups decide which documents an access sees —
        # whoever cannot read them cannot judge what they have granted.
        "principal_groups": row.principal_groups or [],
        "active": row.active,
        "last_used_at": row.last_used_at.isoformat() if row.last_used_at else None,
        "created_at": row.created_at.isoformat() if row.created_at else None,
    }


def _validate_scopes(scopes: list[str]) -> None:
    if not scopes:
        raise ApiError(422, "INVALID_SCOPES", "at least one scope is required")
    unknown = [s for s in scopes if s not in KNOWN_SCOPES]
    if unknown:
        raise ApiError(
            422, "INVALID_SCOPES", f"unknown scopes: {unknown}; known: {sorted(KNOWN_SCOPES)}"
        )


def _validate_groups(scopes: list[str], groups: list[str]) -> None:
    """Reject groups without the `mcp` scope.

    `_apply_acl_scope` evaluates `principal_groups` **only** for the `mcp` scope. On an
    `api` key they would be ineffective — and a field that is set and does nothing
    reads to the operator like a restriction that they do not actually have.
    """
    if groups and SCOPE_MCP not in scopes:
        raise ApiError(
            422,
            "INVALID_SCOPES",
            f"principal_groups only apply to the '{SCOPE_MCP}' scope",
        )


@router.get("")
async def list_keys() -> list[dict[str, Any]]:
    async with get_session_factory()() as session:
        rows = (
            (
                await session.execute(
                    select(ApiKey).where(ApiKey.deleted_at.is_(None)).order_by(ApiKey.created_at)
                )
            )
            .scalars()
            .all()
        )
    return [_serialize(row) for row in rows]


@router.post("", status_code=201)
async def create_key(body: ApiKeyIn) -> dict[str, Any]:
    _validate_scopes(body.scopes)
    _validate_groups(body.scopes, body.principal_groups)
    secret = "kih_" + secrets.token_urlsafe(32)
    async with get_session_factory()() as session:
        row = ApiKey(
            name=body.name,
            key_hash=hash_key(secret),
            scopes=body.scopes,
            principal_groups=body.principal_groups,
        )
        session.add(row)
        await session.flush()
        serialized = _serialize(row)
        await session.commit()
    # The plaintext key is returned exactly once.
    serialized["key"] = secret
    return serialized


@router.put("/{key_id}")
async def update_key(key_id: uuid.UUID, body: ApiKeyPatch) -> dict[str, Any]:
    changes = body.model_dump(exclude_unset=True)
    if changes.get("scopes") is not None:
        _validate_scopes(changes["scopes"])
    async with get_session_factory()() as session:
        row = await session.get(ApiKey, key_id)
        if row is None or row.deleted_at is not None:
            raise ApiError(404, "KEY_NOT_FOUND", f"API key {key_id} not found")
        # The **resulting** state is checked, not the change: whoever only removes the
        # `mcp` scope would otherwise leave the groups on the key — ineffective,
        # but live again immediately as soon as someone grants `mcp` again.
        resulting_scopes = body.scopes if body.scopes is not None else list(row.scopes or ())
        resulting_groups = (
            body.principal_groups
            if body.principal_groups is not None
            else [str(g) for g in (row.principal_groups or ())]
        )
        _validate_groups(resulting_scopes, resulting_groups)
        for attr in ("name", "scopes", "principal_groups", "active"):
            if changes.get(attr) is not None:
                setattr(row, attr, changes[attr])
        await session.flush()
        serialized = _serialize(row)
        await session.commit()
    return serialized


@router.delete("/{key_id}", status_code=204)
async def revoke_key(key_id: uuid.UUID) -> None:
    async with get_session_factory()() as session:
        row = await session.get(ApiKey, key_id)
        if row is None or row.deleted_at is not None:
            raise ApiError(404, "KEY_NOT_FOUND", f"API key {key_id} not found")
        row.deleted_at = datetime.now(UTC)
        row.active = False
        await session.commit()
