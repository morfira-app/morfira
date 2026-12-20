"""Session management for the gateway chat history.

Own histories only (ADR-035): whoever knows a `session_id` does not yet own the conversation behind
it. The ownership check lives in `app/gateway/history.py`, administration sees everything."""

from typing import Any

from fastapi import APIRouter, Depends

from app.api.auth import require_api_key
from app.api.rate_limit import rate_limit
from app.gateway.history import erase_session, session_history

router = APIRouter(
    prefix="/api/v1/sessions",
    tags=["sessions"],
    dependencies=[
        Depends(require_api_key),
        Depends(rate_limit("gateway", "rate_limit_gateway_per_minute", 120)),
    ],
)


@router.get("/{session_id}")
async def get_session_history(session_id: str) -> list[dict[str, Any]]:
    return await session_history(session_id)


@router.delete("/{session_id}", status_code=204)
async def delete_session_history(session_id: str) -> None:
    await erase_session(session_id)
