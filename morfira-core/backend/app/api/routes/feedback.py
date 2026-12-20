"""Public feedback submission (end users rate gateway/agent answers).

Reading/aggregating feedback is admin-only and lives in admin_monitoring."""

from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from app.api.auth import require_api_key
from app.api.rate_limit import rate_limit
from app.core.errors import ApiError
from app.db import monitoring_service

router = APIRouter(
    prefix="/api/v1/feedback",
    tags=["feedback"],
    dependencies=[
        Depends(require_api_key),
        Depends(rate_limit("gateway", "rate_limit_gateway_per_minute", 120)),
    ],
)


class FeedbackIn(BaseModel):
    message_id: str = Field(min_length=1, max_length=100)
    rating: int = Field(ge=-1, le=5)
    session_id: str | None = Field(default=None, max_length=100)
    setup_slug: str | None = Field(default=None, max_length=100)
    category: str | None = Field(default=None, max_length=50)
    comment: str | None = None


@router.post("", status_code=201)
async def submit_feedback(payload: FeedbackIn) -> dict[str, str]:
    if payload.rating == 0:
        raise ApiError(422, "invalid_rating", "Rating must not be zero.")
    feedback_id = await monitoring_service.record_feedback(
        message_id=payload.message_id,
        rating=payload.rating,
        session_id=payload.session_id,
        setup_slug=payload.setup_slug,
        category=payload.category,
        comment=payload.comment,
    )
    return {"id": str(feedback_id)}
