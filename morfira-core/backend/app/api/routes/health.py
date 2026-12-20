"""Health endpoint (unauthenticated, used by Docker healthchecks)."""

import logging

from fastapi import APIRouter
from fastapi.responses import JSONResponse
from sqlalchemy import text

from app.db.database import get_session_factory

logger = logging.getLogger(__name__)

router = APIRouter(tags=["system"])


@router.get("/health")
async def health() -> JSONResponse:
    try:
        async with get_session_factory()() as session:
            await session.execute(text("SELECT 1"))
        return JSONResponse({"status": "ok", "database": True})
    except Exception:
        logger.warning("health check: database unreachable", exc_info=True)
        return JSONResponse(status_code=503, content={"status": "degraded", "database": False})
