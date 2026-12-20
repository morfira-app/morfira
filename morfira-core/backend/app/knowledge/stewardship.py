"""Responsibility and review period per note — the rules (knowledge expansion M5, Core ADR-061).

Without someone responsible, knowledge ages unnoticed: there was one deadline for all
(`stale_days`), and the maintenance report meant nobody. Here it is defined **who** looks after a
note and **how often** it should be reviewed — and how that comes together from note, folder and
general deadline:

1. **The note before the folder, the nearest folder before the further one.** A statement of its
   own wins; otherwise the default of the nearest folder applies (`Projekte/2026` before
   `Projekte` before the whole area `""`), otherwise the general deadline and nobody.
   Responsibility and deadline are resolved **separately**: a folder can set the deadline without
   naming anyone.
2. **A personal note belongs to its author.** He is its responsible person, no one else can be —
   he would not see it at all.
3. **Responsible is an ACL attribute** (`user:<name>` or a group), the same language as
   visibility and approval — no second notion of who someone is. The administration is
   **nobody's** responsible party: otherwise every note would appear under "My review tasks"
   there.

This module only computes and reads defaults; writing happens in `stewardship_actions.py`.
"""

import uuid
from collections.abc import Iterable, Mapping
from dataclasses import dataclass
from datetime import datetime, timedelta

from sqlalchemy import select

from app.core.errors import ApiError
from app.db.database import get_session_factory
from app.db.models import Document, NoteFolderPolicy
from app.db.settings_service import get_settings_service
from app.knowledge.acl import USER_TOKEN_PREFIX, AclScope, enforces, has_token, user_token
from app.knowledge.retriever import as_utc

#: A review period under one day is none, over ten years is forgetting announced in advance.
MIN_INTERVAL_DAYS = 1
MAX_INTERVAL_DAYS = 3650
MAX_STEWARD_CHARS = 200


@dataclass(frozen=True)
class Policy:
    """What a folder sets — each half may be missing."""

    steward: str | None
    interval_days: int | None


@dataclass(frozen=True)
class Stewardship:
    """Responsibility and deadline of a note as they really apply — including origin, so that an
    interface can say *why* someone is responsible."""

    steward: str | None
    #: `note` (own statement) · `owner` (personal note) · `folder` · `none`
    steward_source: str
    steward_folder: str | None
    interval_days: int
    #: `note` · `folder` · `default`
    interval_source: str
    interval_folder: str | None


def default_review_days() -> int:
    """The general deadline: the same setting with which the ranking measures "outdated" — one
    notion of "overdue" in the system. The maintenance report may override it for its run."""
    return get_settings_service().get_int("retriever_confirmation_stale_days", 365)


def normalize_folder(folder: str | None) -> str:
    """The key of a default: path without edge slashes, `""` = the whole area."""
    return (folder or "").strip("/ ")


def folder_chain(folder: str | None) -> list[str]:
    """From the own folder up to the area: `A/B` → `["A/B", "A", ""]` (pure)."""
    parts = [part for part in normalize_folder(folder).split("/") if part.strip()]
    return ["/".join(parts[:end]) for end in range(len(parts), 0, -1)] + [""]


def interval_for(
    folder: str | None, own_days: int | None, policies: Mapping[str, Policy], default_days: int
) -> tuple[int, str, str | None]:
    """The applicable review period including origin (`note`/`folder`/`default`) and folder (pure) —
    separate for the ranking, because it only needs the deadline, not the whole note."""
    if own_days:
        return own_days, "note", None
    for candidate in folder_chain(folder):
        policy = policies.get(candidate)
        if policy is not None and policy.interval_days:
            return policy.interval_days, "folder", candidate
    return default_days, "default", None


def resolve(document: Document, policies: Mapping[str, Policy], default_days: int) -> Stewardship:
    """Resolve responsibility and deadline of a note (pure) — rules 1 and 2 above."""
    steward: str | None
    steward_folder: str | None
    if document.owner and document.acl:
        steward, steward_source, steward_folder = user_token(document.owner), "owner", None
    elif document.steward:
        steward, steward_source, steward_folder = document.steward, "note", None
    else:
        chain = folder_chain(document.folder)
        found = next((f for f in chain if f in policies and policies[f].steward), None)
        steward = policies[found].steward if found is not None else None
        steward_source = "folder" if found is not None else "none"
        steward_folder = found
    interval, interval_source, interval_folder = interval_for(
        document.folder, document.review_interval_days, policies, default_days
    )
    return Stewardship(
        steward=steward,
        steward_source=steward_source,
        steward_folder=steward_folder,
        interval_days=max(interval, 0),
        interval_source=interval_source,
        interval_folder=interval_folder,
    )


def due_at(reviewed_at: datetime | None, interval_days: int) -> datetime | None:
    """When the next confirmation is due; `None` = never confirmed, so now."""
    confirmed = as_utc(reviewed_at)
    return None if confirmed is None else confirmed + timedelta(days=interval_days)


def is_steward(steward: str | None, scope: AclScope, end_user: str | None) -> bool:
    """Is the caller responsible? Rule 3: the person themselves or a member of the group —
    not the administration, it carries every attribute and would otherwise be responsible for
    everything."""
    if not steward:
        return False
    if end_user and steward == user_token(end_user):
        return True
    return enforces(scope) and has_token(scope, steward)


def steward_token(user: str | None, group: str | None) -> str | None:
    """Turn person **or** group into the stored attribute; both empty = nobody."""
    user, group = (user or "").strip(), (group or "").strip()
    if user and group:
        raise ApiError(400, "STEWARD_AMBIGUOUS", "The steward is a person or a group, not both")
    token = user_token(user) if user else group
    if not token:
        return None
    # `${…}` is a template that nobody resolved — stored as a group, a handover would go to a
    # group that will never exist (happened like this in the walkthrough: empty field).
    if len(token) > MAX_STEWARD_CHARS or "," in token or "${" in token:
        raise ApiError(400, "INVALID_STEWARD", "Invalid steward value")
    if group and group.startswith(USER_TOKEN_PREFIX):
        # A "group" with a person prefix would be a person in disguise.
        raise ApiError(400, "INVALID_STEWARD", "A person is given as a person")
    return token


def check_interval(days: int | None) -> int | None:
    if days is None or days == 0:
        return None
    if not MIN_INTERVAL_DAYS <= days <= MAX_INTERVAL_DAYS:
        raise ApiError(
            400,
            "INVALID_REVIEW_INTERVAL",
            f"Review interval between {MIN_INTERVAL_DAYS} and {MAX_INTERVAL_DAYS} days",
        )
    return days


def steward_parts(token: str | None) -> tuple[str | None, str | None]:
    """`user:anna` → (`anna`, None), `technik` → (None, `technik`) — the fields of a form."""
    if not token:
        return None, None
    if token.startswith(USER_TOKEN_PREFIX):
        return token[len(USER_TOKEN_PREFIX) :], None
    return None, token


def steward_label(token: str | None) -> str | None:
    user, group = steward_parts(token)
    return user or (f"Gruppe {group}" if group else None)


def stewardship_fields(document: Document, rule: Stewardship, now: datetime) -> dict[str, object]:
    """What every reading of a note delivers about its maintenance — list and single view alike."""
    user, group = steward_parts(rule.steward)
    due = due_at(document.reviewed_at, rule.interval_days)
    label = steward_label(rule.steward)
    if due is None:
        when = "noch nie bestätigt"
    elif due < now:
        when = f"Prüfung fällig seit {due:%d.%m.%Y}"
    else:
        when = f"prüfen bis {due:%d.%m.%Y}"
    return {
        "steward": rule.steward,
        "steward_user": user,
        "steward_group": group,
        "steward_source": rule.steward_source,
        "steward_folder": rule.steward_folder,
        # The **own** statements, separate from the applicable ones — a form shows what is on the
        # note, not what it inherits from the folder.
        "own_steward_user": steward_parts(document.steward)[0],
        "own_steward_group": steward_parts(document.steward)[1],
        "own_review_interval_days": document.review_interval_days,
        "review_interval_days": rule.interval_days,
        "review_interval_source": rule.interval_source,
        "review_due_at": due.isoformat() if due else None,
        "review_overdue": due is None or due < now,
        "stewardship_label": (f"Zuständig: {label} · {when}" if label else None),
    }


async def folder_policies(collection_id: uuid.UUID) -> dict[str, Policy]:
    """All defaults of an area, by folder — one query for a whole list."""
    async with get_session_factory()() as session:
        rows = (
            (
                await session.execute(
                    select(NoteFolderPolicy).where(NoteFolderPolicy.collection_id == collection_id)
                )
            )
            .scalars()
            .all()
        )
    return {row.folder: Policy(row.steward, row.review_interval_days) for row in rows}


def resolve_all(
    documents: Iterable[Document], policies: Mapping[str, Policy], default_days: int
) -> dict[uuid.UUID, Stewardship]:
    return {doc.id: resolve(doc, policies, default_days) for doc in documents}
