"""The memory of a person over the bridge (ADR-097).

Every route here acts **for the person from** ``X-End-User`` — there is no parameter with which
someone else's memory could be read or changed. Two stocks belong to it:

- **their own memory** (``person_memory``) — read, add, change, delete;
- **what specialist agents have remembered about them** (``agent_memory`` with their ``user_key``) —
  read and delete, even for agents that no longer exist. Not change: the entry belongs to the
  agent that works with it.

The two routes for administration (scope, deleting a person) never name a content (E5).
That only an admin calls them is enforced by Morfira — as with every bridge route.
"""

from __future__ import annotations

import uuid
from typing import Any, Literal

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field

from app.agents import person_memory
from app.agents.person_memory import PersonMemoryError
from app.api.auth import require_api_key
from app.api.rate_limit import rate_limit
from app.api.routes.morfira_agents import _guard  # noqa: PLC2701 — dieselbe Schranke
from app.core.errors import ApiError

router = APIRouter(
    prefix="/v1/morfira/memory",
    tags=["morfira"],
    dependencies=[
        Depends(require_api_key),
        Depends(rate_limit("gateway", "rate_limit_gateway_per_minute", 120)),
    ],
)

_STATUS = {
    "MEMORY_NOT_FOUND": 404,
    "MEMORY_FULL": 409,
}


def _owner(request: Request) -> str:
    """The person on whose behalf we act — without them there is nothing here."""
    _guard(request)
    owner = (getattr(request.state, "end_user", None) or "").strip()
    if not owner:
        raise ApiError(400, "OWNER_REQUIRED", "A memory belongs to a person (X-End-User)")
    return owner


def _api_error(error: PersonMemoryError) -> ApiError:
    return ApiError(_STATUS.get(error.code, 400), error.code, error.message)


@router.get("")
async def read(request: Request) -> dict[str, Any]:
    owner = _owner(request)
    return {
        "own": [person_memory.serialize(row) for row in await person_memory.entries(owner)],
        "agents": await person_memory.agent_entries(owner),
        # How much fits in — the view shows the fill level before the store is full.
        "limit": person_memory.limit(),
    }


class EntryIn(BaseModel):
    content: str = Field(min_length=1, max_length=4000)
    kind: str = Field(default="user_pref", max_length=20)


@router.post("", status_code=201)
async def add(body: EntryIn, request: Request) -> dict[str, Any]:
    """The person writes an entry themselves."""
    owner = _owner(request)
    try:
        row = await person_memory.remember(
            owner, body.content, kind=body.kind, source_kind=person_memory.SOURCE_PERSON
        )
    except PersonMemoryError as error:
        raise _api_error(error) from error
    return person_memory.serialize(row)


class ReviseIn(BaseModel):
    content: str = Field(min_length=1, max_length=4000)


@router.put("/{entry_id}")
async def revise(entry_id: uuid.UUID, body: ReviseIn, request: Request) -> dict[str, Any]:
    owner = _owner(request)
    try:
        row = await person_memory.revise(owner, entry_id, body.content)
    except PersonMemoryError as error:
        raise _api_error(error) from error
    return person_memory.serialize(row)


@router.post("/{entry_id}/confirm")
async def confirm(entry_id: uuid.UUID, request: Request) -> dict[str, Any]:
    """The person confirms a proposal of their assistant (ADR-098). Discarding is deleting."""
    owner = _owner(request)
    try:
        row = await person_memory.confirm(owner, entry_id)
    except PersonMemoryError as error:
        raise _api_error(error) from error
    return person_memory.serialize(row)


@router.delete("/{entry_id}", status_code=204)
async def forget(entry_id: uuid.UUID, request: Request) -> None:
    owner = _owner(request)
    try:
        await person_memory.forget(owner, entry_id)
    except PersonMemoryError as error:
        raise _api_error(error) from error


@router.delete("/agents/{entry_id}", status_code=204)
async def forget_agent_entry(entry_id: uuid.UUID, request: Request) -> None:
    """Deletes what a specialist agent has remembered about this person — never an agent-wide entry
    and never one of another person."""
    owner = _owner(request)
    try:
        await person_memory.forget_agent_entry(owner, entry_id)
    except PersonMemoryError as error:
        raise _api_error(error) from error


class ForgetIn(BaseModel):
    #: own = their whole memory · runs = what stems from these runs · agents = everything that
    #: specialist agents have remembered about them · everything = own + agents.
    scope: Literal["own", "runs", "agents", "everything"]
    run_ids: list[str] = Field(default_factory=list, max_length=2000)


async def _forget(owner: str, body: ForgetIn) -> dict[str, int]:
    own = agents = 0
    if body.scope == "runs":
        own = await person_memory.forget_all(owner, source_refs=body.run_ids)
    if body.scope in {"own", "everything"}:
        own = await person_memory.forget_all(owner)
    if body.scope in {"agents", "everything"}:
        agents = await person_memory.forget_agent_entries(owner)
    return {"own": own, "agents": agents}


@router.post("/forget")
async def forget_many(body: ForgetIn, request: Request) -> dict[str, int]:
    return await _forget(_owner(request), body)


# ── For administration: scope and deleting — never the content (E5) ───────────────────────────


@router.get("/sizes")
async def sizes(request: Request) -> list[dict[str, Any]]:
    _guard(request)
    return await person_memory.sizes()


@router.post("/of/{owner}/forget")
async def forget_person(owner: str, request: Request) -> dict[str, int]:
    """Delete everything of a person — for administration and for account deletion (E17)."""
    _guard(request)
    owner = owner.strip()
    if not owner:
        raise ApiError(400, "OWNER_REQUIRED", "owner must name a person")
    return await _forget(owner, ForgetIn(scope="everything"))
