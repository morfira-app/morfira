"""Change proposals for notes (knowledge expansion M1, Core ADR-057).

The cycle "use knowledge → improve it" had a gap at the decisive point: whoever wanted to improve
an existing note without changing it directly — an agent, the gardener, a harvest from the
conversation — could only create a **second note**. Here a proposal arises **on** the note
instead: with starting state, rationale and origin, checked in a comparison, accepted through the
normal write path.

Three decisions carry the module:

1. **Accepting is ``update_note``.** No second write path: version, references, embedding and
   mirror come along, and the version carries the human who accepted it. Accepting is at the same
   time a confirmation (``reviewed_at``) — someone has checked the note.
2. **Outdated does not mean lost.** If the note has changed since the proposal, the two are merged
   line by line (``merge.py``, spike V1). If the changes touch each other, nothing is **guessed**:
   the human edits the proposal with both versions in view.
3. **Deciding is a role (decision E2).** Whoever is responsible for the note decides (M5,
   ADR-061), as a fallback the approval group (``notes_approve_group``, as with the draft), for a
   personal note its author. Whoever can read the note may propose.
"""

import hashlib
import uuid
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import select, update

from app.core.errors import ApiError
from app.db.database import get_session_factory
from app.db.models import Collection, Document, NoteProposal
from app.db.versioning import get_snapshot
from app.knowledge.acl import current_end_user, current_principal, scope_allows
from app.knowledge.merge import has_markers, merge3, with_markers
from app.knowledge.notes import (
    NOTE_ENTITY,
    current_version,
    get_note,
    may_approve,
    may_write,
    review_note,
    slugify,
    update_note,
)
from app.knowledge.retriever import get_collection_by_name
from app.knowledge.stewardship import (
    default_review_days,
    folder_policies,
    is_steward,
    resolve,
    steward_label,
)

ORIGINS = ("human", "agent", "harvest", "feedback")
#: Origins with a human behind them — they may improve their own proposal. Feedback on an answer
#: (M2, ADR-058) is a human proposal with a trigger.
HUMAN_ORIGINS = ("human", "feedback")
STATUSES = ("open", "accepted", "rejected")

#: A proposal is a note text, not a book — the same order of magnitude as a large note.
MAX_PROPOSAL_CHARS = 200_000


def _visible(document: Document | None) -> bool:
    return (
        document is not None
        and document.body_md is not None
        and document.deleted_at is None
        and scope_allows(current_principal.get(), document.acl)
    )


def may_decide(document: Document, steward: str | None = None) -> bool:
    """May the caller decide on a proposal on this note? (E2)

    Whoever may not write never decides. Otherwise whoever is responsible for the note decides
    (M5, ADR-061: own statement or the folder's default; a personal note belongs to its author),
    and as a fallback the approval group — also alongside a responsible person, because a proposal
    should not sit there just because someone is on vacation. Accepting is the point at which a
    foreign text becomes knowledge."""
    actor = current_end_user.get()
    scope = current_principal.get()
    if not may_write(document.acl, document.owner, scope, actor):
        return False
    if document.owner and document.acl and actor == document.owner:
        return True
    if is_steward(steward, scope, actor):
        return True
    return may_approve()


async def steward_of(document: Document) -> str | None:
    """Who is responsible for the note, as it applies."""
    rule = resolve(document, await folder_policies(document.collection_id), default_review_days())
    return rule.steward


def body_stamp(body_md: str) -> str:
    """Short fingerprint of a text — the "state" that a tool has read."""
    return hashlib.sha256(body_md.encode()).hexdigest()[:12]


async def published_note_by_title(collection_name: str, title: str) -> Document | None:
    """The published, visible note for a title — the same key as on creation
    (``note://<slug>``). Drafts, recycle bin and invisible things do not count."""
    collection = await get_collection_by_name(collection_name)
    async with get_session_factory()() as session:
        document = (
            await session.execute(
                select(Document).where(
                    Document.collection_id == collection.id,
                    Document.uri == f"note://{slugify(title)}",
                )
            )
        ).scalar_one_or_none()
    if not _visible(document) or document is None or document.status == "draft":
        return None
    return document


def _not_found() -> ApiError:
    # The same answer for "does not exist" and "you may not see it" — as with notes.
    return ApiError(404, "PROPOSAL_NOT_FOUND", "Proposal not found")


async def _verified_sources(collection_id: uuid.UUID, claimed: list[str] | None) -> list[str]:
    """Check evidence against the existing data, as with the harvest (ADR-026): what does not exist
    or what the caller may not see drops out — otherwise an invented piece of evidence could write
    the title of a foreign personal note into the comparison view."""
    unique = [uri for uri in dict.fromkeys(claimed or []) if uri]
    if not unique:
        return []
    async with get_session_factory()() as session:
        rows = (
            (
                await session.execute(
                    select(Document).where(
                        Document.collection_id == collection_id, Document.uri.in_(unique)
                    )
                )
            )
            .scalars()
            .all()
        )
    scope = current_principal.get()
    visible = {row.uri for row in rows if row.deleted_at is None and scope_allows(scope, row.acl)}
    return [uri for uri in unique if uri in visible]


def _check_text(body_md: str) -> None:
    if len(body_md) > MAX_PROPOSAL_CHARS:
        raise ApiError(413, "PROPOSAL_TOO_LARGE", f"Proposal exceeds {MAX_PROPOSAL_CHARS} chars")


async def create_proposal(
    document_id: uuid.UUID,
    body_md: str,
    *,
    reason: str | None = None,
    origin: str = "human",
    author: str | None = None,
    sources: list[str] | None = None,
    base_version: int | None = None,
    base_body_md: str | None = None,
) -> dict[str, Any]:
    """Create a proposal on a note.

    The starting state is what the proposer saw: without a statement the current text, with
    ``base_version`` the text of that version, with ``base_body_md`` (internal only, for tools
    that know the text they read) exactly that text."""
    if origin not in ORIGINS:
        raise ApiError(400, "INVALID_ORIGIN", f"origin must be one of {list(ORIGINS)}")
    _check_text(body_md)
    async with get_session_factory()() as session:
        document = await session.get(Document, document_id)
        if not _visible(document):
            raise ApiError(404, "NOTE_NOT_FOUND", "Note not found")
        assert document is not None
        if document.status == "draft":
            # A draft is itself still a proposal — it is edited, not requested.
            raise ApiError(
                409, "NOTE_IS_DRAFT", "A draft is edited directly, not through a proposal"
            )
        current_body = document.body_md or ""
        collection_id = document.collection_id
    version = await current_version(document_id)
    verified = await _verified_sources(collection_id, sources)
    if base_body_md is None:
        if base_version is None or base_version == version:
            base_body_md = current_body
        else:
            snapshot = await get_snapshot(NOTE_ENTITY, document_id, base_version)
            if snapshot is None:
                raise ApiError(409, "PROPOSAL_BASE_UNKNOWN", f"Note has no version {base_version}")
            base_body_md = str(snapshot.get("body_md") or "")
    if body_md == base_body_md:
        raise ApiError(400, "PROPOSAL_EMPTY", "The proposal does not change the note")
    proposal = NoteProposal(
        document_id=document_id,
        base_version=base_version if base_version is not None else version,
        base_body_md=base_body_md,
        body_md=body_md,
        reason=(reason or "").strip() or None,
        origin=origin,
        author=author if author is not None else current_end_user.get(),
        sources=verified,
        status="open",
    )
    async with get_session_factory()() as session:
        session.add(proposal)
        await session.commit()
        proposal_id = proposal.id
    return await get_proposal(proposal_id)


def _merge_view(proposal: NoteProposal, current_body: str) -> dict[str, Any]:
    """What "accept" would do now — for list, comparison and editing."""
    stale = current_body != proposal.base_body_md
    merged = merge3(proposal.base_body_md, current_body, proposal.body_md)
    markers = has_markers(proposal.body_md)
    result = None if markers else merged.text
    return {
        "stale": stale,
        "conflict": merged.text is None,
        "conflicts": merged.conflicts,
        "has_markers": markers,
        # What would be accepted; `null` as long as a human first has to decide.
        "result_body_md": result,
        # The text for editing: the result, with both versions marked on conflict.
        "edit_body_md": (
            result
            if result is not None
            else with_markers(proposal.base_body_md, current_body, proposal.body_md)
        ),
    }


def _row(
    proposal: NoteProposal, document: Document, collection_name: str, steward: str | None
) -> dict[str, Any]:
    return {
        "id": str(proposal.id),
        "document_id": str(proposal.document_id),
        "collection": collection_name,
        "note_title": document.title,
        "note_folder": document.folder,
        "base_version": proposal.base_version,
        "reason": proposal.reason,
        "origin": proposal.origin,
        "author": proposal.author,
        "sources": proposal.sources or [],
        "status": proposal.status,
        "decided_by": proposal.decided_by,
        "decided_at": proposal.decided_at.isoformat() if proposal.decided_at else None,
        "decision_note": proposal.decision_note,
        "accepted_version": proposal.accepted_version,
        "created_at": proposal.created_at.isoformat() if proposal.created_at else None,
        "updated_at": proposal.updated_at.isoformat() if proposal.updated_at else None,
        "may_decide": may_decide(document, steward),
        "steward_label": steward_label(steward),
    }


async def _load(proposal_id: uuid.UUID) -> tuple[NoteProposal, Document, str]:
    async with get_session_factory()() as session:
        proposal = await session.get(NoteProposal, proposal_id)
        if proposal is None:
            raise _not_found()
        document = await session.get(Document, proposal.document_id)
        if not _visible(document):
            raise _not_found()
        assert document is not None
        collection = await session.get(Collection, document.collection_id)
        return proposal, document, collection.name if collection else ""


async def get_proposal(proposal_id: uuid.UUID) -> dict[str, Any]:
    """A proposal with all three texts — an answer for the comparison view."""
    proposal, document, collection_name = await _load(proposal_id)
    current_body = document.body_md or ""
    return {
        **_row(proposal, document, collection_name, await steward_of(document)),
        **_merge_view(proposal, current_body),
        "body_md": proposal.body_md,
        "base_body_md": proposal.base_body_md,
        "current_body_md": current_body,
        "current_version": await current_version(document.id),
    }


async def list_proposals(
    collection_name: str,
    status: str | None = "open",
    document_id: uuid.UUID | None = None,
) -> list[dict[str, Any]]:
    """Proposals of a collection, newest first — only on notes the caller sees."""
    if status is not None and status not in STATUSES:
        raise ApiError(400, "INVALID_STATUS", f"status must be one of {list(STATUSES)}")
    collection = await get_collection_by_name(collection_name)
    async with get_session_factory()() as session:
        query = (
            select(NoteProposal, Document)
            .join(Document, Document.id == NoteProposal.document_id)
            .where(
                Document.collection_id == collection.id,
                Document.deleted_at.is_(None),
                Document.body_md.isnot(None),
            )
            .order_by(NoteProposal.created_at.desc())
        )
        if status is not None:
            query = query.where(NoteProposal.status == status)
        if document_id is not None:
            query = query.where(NoteProposal.document_id == document_id)
        rows = (await session.execute(query)).all()
    scope = current_principal.get()
    policies = await folder_policies(collection.id)
    default_days = default_review_days()
    out: list[dict[str, Any]] = []
    for proposal, document in rows:
        if not scope_allows(scope, document.acl):
            continue
        view = _merge_view(proposal, document.body_md or "")
        steward = resolve(document, policies, default_days).steward
        out.append(
            {
                **_row(proposal, document, collection.name, steward),
                "stale": view["stale"],
                "conflict": view["conflict"],
            }
        )
    return out


def _assert_open(proposal: NoteProposal) -> None:
    if proposal.status != "open":
        raise ApiError(409, "PROPOSAL_DECIDED", f"Proposal is already {proposal.status}")


async def _assert_may_decide(document: Document) -> None:
    if not may_decide(document, await steward_of(document)):
        raise ApiError(
            403,
            "PROPOSAL_DECISION_NOT_ALLOWED",
            "Proposals on this note are decided by whoever is responsible for it, "
            "the approval group or its author",
        )


async def edit_proposal(
    proposal_id: uuid.UUID, body_md: str, reason: str | None = None
) -> dict[str, Any]:
    """Edit the proposal — "edit and accept", first step.

    Editing happens against the **current** state of the note (the editor shows the merged
    result), so the proposal is rebased onto it in the process. Whoever may decide may edit, and
    the originator themselves."""
    _check_text(body_md)
    proposal, document, _ = await _load(proposal_id)
    _assert_open(proposal)
    actor = current_end_user.get()
    is_author = proposal.origin in HUMAN_ORIGINS and actor is not None and actor == proposal.author
    if not is_author:
        await _assert_may_decide(document)
    async with get_session_factory()() as session:
        row = await session.get(NoteProposal, proposal_id)
        assert row is not None
        row.body_md = body_md
        row.base_body_md = document.body_md or ""
        row.base_version = await current_version(document.id)
        if reason is not None:
            row.reason = reason.strip() or None
        await session.commit()
    return await get_proposal(proposal_id)


async def _claim(proposal_id: uuid.UUID, status: str, note: str | None) -> bool:
    """Atomically move from "open" to a decision — two simultaneous clicks decide only once (the
    condition is in the ``UPDATE``, not in a query before it)."""
    async with get_session_factory()() as session:
        result = await session.execute(
            update(NoteProposal)
            .where(NoteProposal.id == proposal_id, NoteProposal.status == "open")
            .values(
                status=status,
                decided_by=current_end_user.get(),
                decided_at=datetime.now(UTC),
                decision_note=note,
            )
        )
        await session.commit()
        return bool(getattr(result, "rowcount", 0))


async def _release(proposal_id: uuid.UUID) -> None:
    async with get_session_factory()() as session:
        await session.execute(
            update(NoteProposal)
            .where(NoteProposal.id == proposal_id)
            .values(status="open", decided_by=None, decided_at=None, decision_note=None)
        )
        await session.commit()


async def accept_proposal(proposal_id: uuid.UUID) -> dict[str, Any]:
    """Accept: write the (merged) proposal into the note through ``update_note``."""
    proposal, document, _ = await _load(proposal_id)
    _assert_open(proposal)
    await _assert_may_decide(document)
    if has_markers(proposal.body_md):
        raise ApiError(
            409,
            "PROPOSAL_HAS_MARKERS",
            "The proposal still contains conflict markers — resolve them first, then accept",
        )
    current_body = document.body_md or ""
    merged = merge3(proposal.base_body_md, current_body, proposal.body_md)
    if merged.text is None:
        raise ApiError(
            409,
            "PROPOSAL_CONFLICT",
            f"The note has meanwhile been changed at the same place ({merged.conflicts}×) — "
            "edit the proposal, then accept it",
        )
    if not await _claim(proposal_id, "accepted", None):
        raise ApiError(409, "PROPOSAL_DECIDED", "Proposal was decided meanwhile")
    try:
        # With `base_version`: if someone saves between the check and the write, there is a 409
        # instead of a silently overwritten state.
        # Text of an agent or of the harvest goes into a human's note: `origin` stays theirs, the
        # mark says a model wrote along (ADR-124).
        await update_note(
            document.id,
            merged.text,
            base_version=await current_version(document.id),
            ai_assisted=proposal.origin not in HUMAN_ORIGINS,
        )
        await review_note(document.id)
    except Exception:
        await _release(proposal_id)
        raise
    version = await current_version(document.id)
    async with get_session_factory()() as session:
        await session.execute(
            update(NoteProposal)
            .where(NoteProposal.id == proposal_id)
            .values(accepted_version=version)
        )
        await session.commit()
    return {**await get_proposal(proposal_id), "note": await get_note(document.id)}


async def reject_proposal(proposal_id: uuid.UUID, reason: str | None = None) -> dict[str, Any]:
    """Reject — with a reason, because the originator (and the next agent) should learn from it."""
    proposal, document, _ = await _load(proposal_id)
    _assert_open(proposal)
    await _assert_may_decide(document)
    if not await _claim(proposal_id, "rejected", (reason or "").strip() or None):
        raise ApiError(409, "PROPOSAL_DECIDED", "Proposal was decided meanwhile")
    return await get_proposal(proposal_id)
