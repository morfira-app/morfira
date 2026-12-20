"""Autonomy API: messages, tasks and the approval workflow.

**Everything here is administration (ADR-036).** Before, the plain `api` scope was enough to send
messages and tasks to any agent — with a freely chosen `sender` — and the heartbeat ran them in the
system context, that is, unrestricted: a way for every key to have an agent work with full sight of
the knowledge. On top of that, all keys could read results and approval payloads (recipients,
texts). The only callers — Core Console and the Core UI — talk with the admin key; an end-user path
to autonomy is not planned.

Who decided or wrote is stored with the person in the record (`admin:alice`, `urheber`), and every
modifying request here lands in the audit trail (`AuditTrailMiddleware`)."""

import uuid
from typing import Any

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel

from app.api.auth import require_admin_key
from app.api.rate_limit import rate_limit
from app.autonomy import approvals, messages, tasks
from app.core.errors import ApiError
from app.db.audit_service import urheber

router = APIRouter(
    prefix="/api/v1",
    tags=["autonomy"],
    dependencies=[
        Depends(require_admin_key),
        Depends(rate_limit("gateway", "rate_limit_gateway_per_minute", 120)),
    ],
)


def _person(request: Request) -> str:
    """Who acts — the role together with the human behind it (`admin:alice`, K5/ADR-030)."""
    return (
        urheber(getattr(request.state, "principal", None), getattr(request.state, "end_user", None))
        or "admin"
    )


class MessageIn(BaseModel):
    recipient: str
    subject: str = ""
    body: str
    sender: str | None = None  # default: human:<person>


class TaskIn(BaseModel):
    title: str
    body: str = ""
    assigned_to: str | None = None


class TaskPatch(BaseModel):
    """Partial update: every field optional, at least one set (ADR-084, B5)."""

    status: str | None = None
    result: str | None = None
    body: str | None = None
    assigned_to: str | None = None


@router.get("/messages")
async def get_messages(recipient: str | None = None, unread: bool = False) -> list[dict[str, Any]]:
    return await messages.list_messages(recipient, unread)


@router.post("/messages", status_code=201)
async def post_message(body: MessageIn, request: Request) -> dict[str, str]:
    sender = body.sender or f"human:{_person(request)}"
    message_id = await messages.send_message(sender, body.recipient, body.subject, body.body)
    return {"id": message_id}


@router.get("/tasks")
async def get_tasks(
    assigned_to: str | None = None, status: str | None = None
) -> list[dict[str, Any]]:
    return await tasks.list_tasks(assigned_to, status, limit=100)


@router.post("/tasks", status_code=201)
async def post_task(body: TaskIn, request: Request) -> dict[str, str]:
    task_id = await tasks.create_task(
        f"human:{_person(request)}", body.title, body.body, body.assigned_to
    )
    return {"id": task_id}


@router.put("/tasks/{task_id}")
async def patch_task(task_id: uuid.UUID, body: TaskPatch) -> dict[str, Any]:
    changes = body.model_dump(exclude_none=True)
    if not changes:
        raise ApiError(400, "EMPTY_PATCH", "Give at least one field")
    try:
        updated = await tasks.update_task(task_id, **changes)
    except ValueError as exc:
        raise ApiError(400, "INVALID_TASK", str(exc)) from None
    if updated is None:
        raise ApiError(404, "TASK_NOT_FOUND", f"Task {task_id} not found")
    return updated


@router.get("/approvals")
async def get_approvals(status: str | None = None) -> list[dict[str, Any]]:
    return await approvals.list_approvals(status)


@router.post("/approvals/{approval_id}/approve")
async def approve(approval_id: uuid.UUID, request: Request) -> dict[str, Any]:
    return await approvals.decide(approval_id, True, _person(request))


@router.post("/approvals/{approval_id}/reject")
async def reject(approval_id: uuid.UUID, request: Request) -> dict[str, Any]:
    return await approvals.decide(approval_id, False, _person(request))


class _ResolveIn(BaseModel):
    happened: bool


@router.post("/approvals/{approval_id}/resolve")
async def resolve(approval_id: uuid.UUID, body: _ResolveIn, request: Request) -> dict[str, Any]:
    """ADR-106: record the outcome of an uncertain approval — only whoever granted it."""
    return await approvals.resolve_uncertain(approval_id, body.happened, _person(request))


@router.post("/approvals/dispatch")
async def dispatch(requester: str | None = None) -> dict[str, int]:
    return await approvals.dispatch_approved(requester)
