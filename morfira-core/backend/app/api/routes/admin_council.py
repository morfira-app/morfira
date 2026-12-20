"""Admin API: view council runs (ADR-020).

Why there is **no** execution endpoint here: a council runs through the same entry as
any other setup (``POST /api/v1/x/{slug}``, streaming with ``stream: true``) and returns its
full result in the field ``council``. A second execution path would be exactly the parallel
structure
that ADR-011 stands against — and it would have to rebuild budget check, guardrails and logging.

What was missing is the look **back**: a council is expensive and multi-voiced, so afterwards
the question arises what it cost and how the answer came about.
"""

import uuid
from typing import Any

from fastapi import APIRouter, Depends

from app.api.auth import require_admin_key
from app.api.rate_limit import rate_limit
from app.core.errors import ApiError
from app.db import council_service

router = APIRouter(
    prefix="/council/runs",
    tags=["admin"],
    dependencies=[
        Depends(require_admin_key),
        Depends(rate_limit("admin", "rate_limit_admin_per_minute", 120)),
    ],
)


@router.get("")
async def list_runs(setup: str | None = None, limit: int = 50) -> list[dict[str, Any]]:
    """Most recent runs (newest first), optionally narrowed to one setup."""
    return await council_service.list_runs(setup, limit)


@router.get("/{run_id}")
async def get_run(run_id: uuid.UUID) -> dict[str, Any]:
    """A run with the full transcript: every voice, every round, consensus and failures."""
    run = await council_service.get_run(run_id)
    if run is None:
        raise ApiError(404, "COUNCIL_RUN_NOT_FOUND", f"Unknown council run '{run_id}'")
    return run
