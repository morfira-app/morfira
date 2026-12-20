"""Responsibility and review period — write paths and lists (knowledge expansion M5, Core ADR-061).

The rules are in `stewardship.py`; here things are set, taken over, specified, handed over and
listed. Three permission decisions:

- **Setting responsibility** is allowed to anyone with write permission as long as nobody is
  responsible. After that only the responsible person themselves and the approval group — otherwise
  anyone who can read a note could take it out of a colleague's hands. The deadline is changed by
  whoever may write.
- **Folder defaults** are set by the approval group: a default applies to many notes at once.
- **Handing over** is allowed to the person for their own notes and to the approval group for
  everything — with a preview that names every affected note before anything happens.
"""

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import select, update

from app.core.errors import ApiError
from app.db.database import get_session_factory
from app.db.models import Document, NoteFolderPolicy
from app.knowledge.acl import current_end_user, current_principal, scope_allows, user_token
from app.knowledge.notes import _assert_writable, get_note, may_approve
from app.knowledge.retriever import as_utc, get_collection_by_name
from app.knowledge.stewardship import (
    Stewardship,
    check_interval,
    default_review_days,
    due_at,
    folder_policies,
    is_steward,
    normalize_folder,
    resolve,
    steward_label,
    steward_parts,
    steward_token,
)

#: Responsibility is not editing: without this `onupdate` would set the modification time, and
#: after a handover fifty notes would appear under "Recently edited".
_KEEP_UPDATED_AT = {"updated_at": Document.updated_at}

#: How far "My review tasks" looks ahead when the request says nothing.
DEFAULT_LOOKAHEAD_DAYS = 14


def _is_private(document: Document) -> bool:
    return bool(document.owner and document.acl)


def _may_assign(current: Stewardship) -> bool:
    if current.steward is None:
        return True
    return is_steward(current.steward, current_principal.get(), current_end_user.get()) or (
        may_approve()
    )


async def _live_note(document_id: uuid.UUID) -> Document:
    async with get_session_factory()() as session:
        document = await session.get(Document, document_id)
    if (
        document is None
        or document.body_md is None
        or document.deleted_at is not None
        or document.status == "draft"
    ):
        raise ApiError(404, "NOTE_NOT_FOUND", "Note not found")
    await _assert_writable(document)
    return document


async def _assign(
    document_id: uuid.UUID, token: str | None, interval_days: int | None, set_interval: bool
) -> dict[str, Any]:
    document = await _live_note(document_id)
    if _is_private(document) and token not in (None, user_token(document.owner or "")):
        raise ApiError(
            409,
            "NOTE_IS_PRIVATE",
            "A personal note is looked after by its author — share it first, then name someone",
        )
    current = resolve(
        document, await folder_policies(document.collection_id), default_review_days()
    )
    stored = None if _is_private(document) else token
    if stored != document.steward and not _may_assign(current):
        raise ApiError(
            403,
            "STEWARDSHIP_FORBIDDEN",
            f"The steward is {steward_label(current.steward)} — only they themselves and the "
            "approval group can change that",
        )
    values: dict[str, Any] = {"steward": stored, **_KEEP_UPDATED_AT}
    if set_interval:
        values["review_interval_days"] = interval_days
    async with get_session_factory()() as session:
        await session.execute(update(Document).where(Document.id == document_id).values(**values))
        await session.commit()
    return await get_note(document_id)


async def set_stewardship(
    document_id: uuid.UUID,
    steward_user: str | None,
    steward_group: str | None,
    review_interval_days: int | None,
) -> dict[str, Any]:
    """Set responsibility and deadline on the note; empty means "like the folder"."""
    token = steward_token(steward_user, steward_group)
    return await _assign(document_id, token, check_interval(review_interval_days), True)


async def assign_steward(
    document_id: uuid.UUID, steward_user: str | None, steward_group: str | None
) -> dict[str, Any]:
    """Set only the responsibility, the review period stays (bulk action, Core ADR-078) — empty
    means "like the folder"."""
    return await _assign(document_id, steward_token(steward_user, steward_group), None, False)


async def claim_stewardship(document_id: uuid.UUID) -> dict[str, Any]:
    """“I'll take care of it” — take over the responsibility, the deadline stays."""
    actor = current_end_user.get()
    if not actor:
        raise ApiError(400, "IDENTITY_REQUIRED", "Only a person can become the steward")
    return await _assign(document_id, user_token(actor), None, False)


def _folder_label(folder: str) -> str:
    return folder or "Ganzer Bereich"


async def list_folder_policies(collection_name: str) -> list[dict[str, Any]]:
    collection = await get_collection_by_name(collection_name)
    async with get_session_factory()() as session:
        rows = (
            (
                await session.execute(
                    select(NoteFolderPolicy)
                    .where(NoteFolderPolicy.collection_id == collection.id)
                    .order_by(NoteFolderPolicy.folder)
                )
            )
            .scalars()
            .all()
        )
    result = []
    for row in rows:
        user, group = steward_parts(row.steward)
        result.append(
            {
                "folder": row.folder,
                "folder_label": _folder_label(row.folder),
                "steward_user": user,
                "steward_group": group,
                "steward_label": steward_label(row.steward),
                "review_interval_days": row.review_interval_days,
                "updated_by": row.updated_by,
                "updated_at": row.updated_at.isoformat() if row.updated_at else None,
            }
        )
    return result


async def set_folder_policy(
    collection_name: str,
    folder: str | None,
    steward_user: str | None,
    steward_group: str | None,
    review_interval_days: int | None,
) -> list[dict[str, Any]]:
    """Set a folder's default; both halves empty = remove the default."""
    if not may_approve():
        raise ApiError(
            403, "FOLDER_POLICY_FORBIDDEN", "Only the approval group sets defaults for folders"
        )
    token = steward_token(steward_user, steward_group)
    days = check_interval(review_interval_days)
    key = normalize_folder(folder)
    collection = await get_collection_by_name(collection_name)
    async with get_session_factory()() as session:
        row = (
            await session.execute(
                select(NoteFolderPolicy).where(
                    NoteFolderPolicy.collection_id == collection.id,
                    NoteFolderPolicy.folder == key,
                )
            )
        ).scalar_one_or_none()
        if token is None and days is None:
            if row is not None:
                await session.delete(row)
        else:
            if row is None:
                row = NoteFolderPolicy(collection_id=collection.id, folder=key)
                session.add(row)
            row.steward = token
            row.review_interval_days = days
            row.updated_by = current_end_user.get()
            row.updated_at = datetime.now(UTC)
        await session.commit()
    return await list_folder_policies(collection_name)


async def _visible_live_notes(collection_id: uuid.UUID) -> list[Document]:
    async with get_session_factory()() as session:
        rows = (
            (
                await session.execute(
                    select(Document).where(
                        Document.collection_id == collection_id,
                        Document.body_md.isnot(None),
                        Document.deleted_at.is_(None),
                        Document.status != "draft",
                    )
                )
            )
            .scalars()
            .all()
        )
    scope = current_principal.get()
    return [row for row in rows if scope_allows(scope, row.acl)]


def _task_explanation(rule: Stewardship, due: datetime | None, now: datetime) -> str:
    frist = f"Prüffrist {rule.interval_days} Tage"
    if rule.interval_source == "folder":
        frist += f" (Ordner {_folder_label(rule.interval_folder or '')})"
    if due is None:
        return f"Noch nie bestätigt. {frist}."
    days = (due - now).days
    if due < now:
        return f"Seit {(now - due).days} Tagen fällig. {frist}."
    return f"Fällig in {days} Tagen, am {due:%d.%m.%Y}. {frist}."


async def review_tasks(
    collection_name: str, within_days: int = DEFAULT_LOOKAHEAD_DAYS
) -> list[dict[str, Any]]:
    """“My review tasks”: the notes for which the caller is responsible and which are due
    or become due within `within_days` — never confirmed first, then by due date."""
    collection = await get_collection_by_name(collection_name)
    notes = await _visible_live_notes(collection.id)
    policies = await folder_policies(collection.id)
    default_days = default_review_days()
    scope, actor = current_principal.get(), current_end_user.get()
    now = datetime.now(UTC)
    horizon = now + timedelta(days=max(within_days, 0))
    tasks: list[tuple[datetime, dict[str, Any]]] = []
    for note in notes:
        rule = resolve(note, policies, default_days)
        if not is_steward(rule.steward, scope, actor):
            continue
        due = due_at(note.reviewed_at, rule.interval_days)
        if due is not None and due > horizon:
            continue
        reviewed = as_utc(note.reviewed_at)
        tasks.append(
            (
                due or datetime.min.replace(tzinfo=UTC),
                {
                    "id": str(note.id),
                    "title": note.title,
                    "folder": note.folder,
                    "reviewed_at": reviewed.isoformat() if reviewed else None,
                    "review_due_at": due.isoformat() if due else None,
                    # Readable for a list: "immediately" says more than an empty date field.
                    "due_label": (
                        "sofort"
                        if due is None
                        else f"seit {due:%d.%m.%Y}"
                        if due < now
                        else f"{due:%d.%m.%Y}"
                    ),
                    "overdue": due is None or due < now,
                    "review_interval_days": rule.interval_days,
                    "steward_label": steward_label(rule.steward),
                    "explanation": _task_explanation(rule, due, now),
                },
            )
        )
    tasks.sort(key=lambda item: (item[0], item[1]["title"]))
    return [row for _, row in tasks]


async def handover(
    collection_name: str,
    from_user: str | None,
    from_group: str | None,
    to_user: str | None,
    to_group: str | None,
    apply: bool = False,
) -> dict[str, Any]:
    """Handover: what one person (or group) looks after goes to another — notes with their own
    statement **and** folder defaults. Without `apply` only the list; with `apply` the same list,
    handed over in one transaction. A personal note never goes along: it carries no
    responsibility, it belongs to its author."""
    source = steward_token(from_user, from_group)
    target = steward_token(to_user, to_group)
    if source is None or target is None or source == target:
        if not apply:
            # A preview that a page loads while typing is empty with a half-filled form —
            # not an error that would show red there before anyone is done.
            return _handover_result(source, target, False, [], [])
        if source == target:
            raise ApiError(400, "HANDOVER_SAME", "From and to are the same")
        raise ApiError(400, "HANDOVER_INCOMPLETE", "A handover needs a from and a to")
    actor = current_end_user.get()
    own = bool(actor) and source == user_token(actor or "")
    if not own and not may_approve():
        raise ApiError(
            403,
            "HANDOVER_FORBIDDEN",
            "You can hand over your own notes; the approval group hands over other people's",
        )
    collection = await get_collection_by_name(collection_name)
    notes = [
        note
        for note in await _visible_live_notes(collection.id)
        if note.steward == source and not _is_private(note)
    ]
    notes.sort(key=lambda note: note.title.casefold())
    async with get_session_factory()() as session:
        policies = (
            (
                await session.execute(
                    select(NoteFolderPolicy)
                    .where(
                        NoteFolderPolicy.collection_id == collection.id,
                        NoteFolderPolicy.steward == source,
                    )
                    .order_by(NoteFolderPolicy.folder)
                )
            )
            .scalars()
            .all()
        )
        folders = [policy.folder for policy in policies]
        if apply and (notes or folders):
            if notes:
                await session.execute(
                    update(Document)
                    .where(Document.id.in_([note.id for note in notes]))
                    .values(steward=target, **_KEEP_UPDATED_AT)
                )
            for policy in policies:
                policy.steward = target
                policy.updated_by = actor
                policy.updated_at = datetime.now(UTC)
            await session.commit()
    return _handover_result(source, target, apply, notes, folders)


def _handover_result(
    source: str | None,
    target: str | None,
    apply: bool,
    notes: list[Document],
    folders: list[str],
) -> dict[str, Any]:
    note_rows = [{"id": str(n.id), "title": n.title, "folder": n.folder} for n in notes]
    folder_rows = [{"folder": f, "folder_label": _folder_label(f)} for f in folders]
    return {
        "from_label": steward_label(source),
        "to_label": steward_label(target),
        "applied": apply,
        "count": len(notes) + len(folders),
        "notes": note_rows,
        "folders": folder_rows,
        # Both in one list — a page's preview is a table.
        "items": [{"kind": "note", "label": n["title"], **n} for n in note_rows]
        + [{"kind": "folder", "label": f["folder_label"], **f} for f in folder_rows],
    }
