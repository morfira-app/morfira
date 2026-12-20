"""Controlling agents (ADR-085): start an agent directly, see running runs and cancel them,
kill switch for all.

Before, an agent could only be called through a setup, its heartbeat or an eval run, and a
running run could neither be seen nor stopped. The start here runs like the heartbeat directly
through the executor (no setup, so no setup guardrail either); the PII protection of the model
(ADR-050)
takes effect at the factory and thus here too.
"""

import logging
import uuid
from typing import Any, Literal

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field

from app.agents import runs
from app.agents.registry import get_agent_registry
from app.api.agent_run_response import respond
from app.api.auth import require_admin_key
from app.api.rate_limit import rate_limit
from app.core.errors import ApiError
from app.db.audit_service import urheber
from app.db.settings_service import get_settings_service

logger = logging.getLogger(__name__)

_deps = [
    Depends(require_admin_key),
    Depends(rate_limit("admin", "rate_limit_admin_per_minute", 120)),
]
router = APIRouter(prefix="/agents", tags=["admin"], dependencies=_deps)
runs_router = APIRouter(prefix="/runs", tags=["admin"], dependencies=_deps)

#: Trigger of a manually started run (`agent_runs.trigger`).
TRIGGER_MANUAL = "manual"


class RunIn(BaseModel):
    question: str = Field(min_length=1, max_length=20000)
    #: wait = wait for the answer · stream = events as SSE · background = the identifier immediately
    mode: Literal["wait", "stream", "background"] = "wait"
    #: ADR-114: a dry run — what the agent would change is recorded, not done.
    dry_run: bool = False


def _person(request: Request) -> str:
    """Who acts — the role together with the human behind it (`admin:alice`, K5/ADR-030)."""
    return (
        urheber(getattr(request.state, "principal", None), getattr(request.state, "end_user", None))
        or "admin"
    )


@router.post("/{agent_id}/run")
async def run_agent(agent_id: uuid.UUID, body: RunIn, request: Request) -> Any:
    agent = await get_agent_registry().get_by_id(agent_id)
    if agent is None:
        raise ApiError(404, "AGENT_NOT_FOUND", f"Agent {agent_id} not found or inactive")
    return await respond(
        agent,
        body.question,
        body.mode,
        trigger=TRIGGER_MANUAL,
        person=_person(request),
        dry_run=body.dry_run,
    )


@router.post("/emergency-stop")
async def emergency_stop(request: Request) -> dict[str, Any]:
    """Kill switch: no new run (``agents_enabled=false``) and cancel all running ones."""
    await get_settings_service().set("agents_enabled", "false")
    cancelled = await runs.cancel_all(f"{_person(request)}:not-aus")
    return {"agents_enabled": False, "cancelled": cancelled}


@router.post("/resume")
async def resume() -> dict[str, Any]:
    await get_settings_service().set("agents_enabled", "true")
    return {"agents_enabled": True}


@runs_router.get("/active")
async def active_runs() -> dict[str, Any]:
    return {
        "agents_enabled": get_settings_service().get_bool("agents_enabled", True),
        "runs": runs.list_active(),
    }


@runs_router.post("/{run_id}/cancel", status_code=202)
async def cancel_run(run_id: uuid.UUID, request: Request) -> dict[str, Any]:
    if not await runs.cancel(run_id, _person(request)):
        raise ApiError(404, "RUN_NOT_ACTIVE", f"Run {run_id} is not running")
    return {"run_id": str(run_id), "cancelling": True}
