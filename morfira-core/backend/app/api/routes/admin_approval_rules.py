"""Manage approval rules (ADR-087) — administration with the admin key."""

import uuid
from typing import Any

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field

from app.api.auth import require_admin_key
from app.api.rate_limit import rate_limit
from app.autonomy import approval_rules
from app.db.audit_service import urheber

router = APIRouter(
    prefix="/approval-rules",
    tags=["admin"],
    dependencies=[
        Depends(require_admin_key),
        Depends(rate_limit("admin", "rate_limit_admin_per_minute", 120)),
    ],
)


class ApprovalRuleIn(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    agent: str = Field(min_length=1, max_length=100)
    tool: str = Field(min_length=1, max_length=200)
    conditions: dict[str, Any] = Field(default_factory=dict)
    max_per_day: int = 10


class ApprovalRulePatch(BaseModel):
    conditions: dict[str, Any] | None = None
    max_per_day: int | None = None
    active: bool | None = None


@router.get("")
async def list_rules(agent: str | None = None) -> list[dict[str, Any]]:
    return await approval_rules.list_rules(agent)


@router.post("", status_code=201)
async def create_rule(body: ApprovalRuleIn, request: Request) -> dict[str, Any]:
    wer = urheber(
        getattr(request.state, "principal", None), getattr(request.state, "end_user", None)
    )
    return await approval_rules.create_rule(
        body.name, body.agent, body.tool, body.conditions, body.max_per_day, wer
    )


@router.put("/{rule_id}")
async def update_rule(rule_id: uuid.UUID, body: ApprovalRulePatch) -> dict[str, Any]:
    return await approval_rules.update_rule(rule_id, body.model_dump(exclude_none=True))


@router.delete("/{rule_id}", status_code=204)
async def delete_rule(rule_id: uuid.UUID) -> None:
    await approval_rules.delete_rule(rule_id)
