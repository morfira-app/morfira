"""Admin API: daily cost/token budgets with alerting + enforcement (ADR-013).

The list endpoint merges each budget's config with its current usage/state so
the frontend can render a usage bar without a second round-trip."""

import uuid
from typing import Any

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field, model_validator
from sqlalchemy import select

from app.api.auth import require_admin_key
from app.api.rate_limit import rate_limit
from app.autonomy import budgets as budget_service
from app.core.errors import ApiError
from app.db.database import get_session_factory
from app.db.models import Budget

router = APIRouter(
    prefix="/budgets",
    tags=["admin"],
    dependencies=[
        Depends(require_admin_key),
        Depends(rate_limit("admin", "rate_limit_admin_per_minute", 120)),
    ],
)

#: The scopes come from the budget service — two lists of the same vocabulary would be two
#: truths, and one of them would eventually be outdated.
_SCOPES = budget_service.SCOPES

#: Scopes that are meaningless without a reference: "budget for an agent" without saying *which one*
#: would behave like a second global budget — and would never be found as such.
_SCOPES_NEEDING_REF = {
    budget_service.SCOPE_AGENT: "agent name",
    budget_service.SCOPE_MCP_CLIENT: "MCP access name",
    budget_service.SCOPE_COUNCIL: "council setup slug",
}


class BudgetIn(BaseModel):
    scope_type: str = budget_service.SCOPE_GLOBAL
    scope_ref: str | None = None
    limit_cost: float | None = Field(default=None, ge=0)
    limit_tokens: int | None = Field(default=None, ge=0)
    warn_pct: int = Field(default=80, ge=1, le=99)
    enforce: bool = False
    active: bool = True

    @model_validator(mode="after")
    def _check(self) -> "BudgetIn":
        if self.scope_type not in _SCOPES:
            raise ValueError(f"scope_type must be one of {sorted(_SCOPES)}")
        expected_ref = _SCOPES_NEEDING_REF.get(self.scope_type)
        if expected_ref and not self.scope_ref:
            raise ValueError(f"scope_ref ({expected_ref}) is required for {self.scope_type} scope")
        if self.limit_cost is None and self.limit_tokens is None:
            raise ValueError("at least one of limit_cost / limit_tokens must be set")
        return self


class BudgetPatch(BaseModel):
    limit_cost: float | None = Field(default=None, ge=0)
    limit_tokens: int | None = Field(default=None, ge=0)
    warn_pct: int | None = Field(default=None, ge=1, le=99)
    enforce: bool | None = None
    active: bool | None = None


def _serialize(row: Budget) -> dict[str, Any]:
    return {
        "id": str(row.id),
        "scope_type": row.scope_type,
        "scope_ref": row.scope_ref,
        "limit_cost": row.limit_cost,
        "limit_tokens": row.limit_tokens,
        "warn_pct": row.warn_pct,
        "enforce": row.enforce,
        "active": row.active,
    }


@router.get("")
async def list_budgets() -> list[dict[str, Any]]:
    async with get_session_factory()() as session:
        rows = (await session.execute(select(Budget).order_by(Budget.scope_type))).scalars().all()
        configs = {str(row.id): _serialize(row) for row in rows}
    statuses = await budget_service.list_statuses()
    for status in statuses:
        config = configs.get(status.id)
        if config is not None:
            config.update(
                used_cost=status.used_cost,
                used_tokens=status.used_tokens,
                ratio=status.ratio,
                state=status.state,
            )
    return list(configs.values())


@router.post("", status_code=201)
async def create_budget(body: BudgetIn) -> dict[str, Any]:
    async with get_session_factory()() as session:
        row = Budget(
            scope_type=body.scope_type,
            scope_ref=body.scope_ref if body.scope_type in _SCOPES_NEEDING_REF else None,
            limit_cost=body.limit_cost,
            limit_tokens=body.limit_tokens,
            warn_pct=body.warn_pct,
            enforce=body.enforce,
            active=body.active,
        )
        session.add(row)
        await session.flush()
        serialized = _serialize(row)
        await session.commit()
    return serialized


@router.put("/{budget_id}")
async def update_budget(budget_id: uuid.UUID, body: BudgetPatch) -> dict[str, Any]:
    changes = body.model_dump(exclude_unset=True)
    async with get_session_factory()() as session:
        row = await session.get(Budget, budget_id)
        if row is None:
            raise ApiError(404, "BUDGET_NOT_FOUND", f"Budget {budget_id} not found")
        for attr in ("limit_cost", "limit_tokens", "warn_pct", "enforce", "active"):
            if attr in changes:
                setattr(row, attr, changes[attr])
        await session.flush()
        serialized = _serialize(row)
        await session.commit()
    return serialized


@router.delete("/{budget_id}", status_code=204)
async def delete_budget(budget_id: uuid.UUID) -> None:
    async with get_session_factory()() as session:
        row = await session.get(Budget, budget_id)
        if row is None:
            raise ApiError(404, "BUDGET_NOT_FOUND", f"Budget {budget_id} not found")
        await session.delete(row)
        await session.commit()
