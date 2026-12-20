"""Comments on text passages of notes (Core ADR-088).

Whoever wanted to discuss a passage of a note had two ways, and both change the note: edit
the text itself or submit a change proposal (ADR-057). A question, a hint,
an “is this still right?” is neither of the two. Comments therefore live **next to** the
text — ``documents.body_md`` stays untouched, there is no version and no re-embedding — and
attach to their place through a quote (``quote``).

Four rules carry the module:

1. **The note decides the access** (ADR-018), not the ID of the comment: Every path
   begins with the visibility of the note, and a comment is only found under *its* note.
   Invisible and unknown answer the same (404).
2. **Commenting is reading, not writing.** Whoever may read the note may read and create.
   Only the author changes the text. The author and whoever may write the note
   (``may_write``) may delete and resolve — whoever may change the text may also tidy up the
   conversation about it.
3. **A conversation has one level.** A reply attaches to a comment, never to a reply;
   the conversation is resolved, that is, the comment without ``parent_id``. Whoever deletes it
   deletes its
   replies.
4. **The trash freezes.** Comments of a note in the trash stay readable (like the
   note) and deletable, but nothing is added and nothing is changed — restoring
   brings back what was there. Permanently deleting the note takes them along
   (``notes.delete_note(permanent=True)``, the same transaction as the versions).
"""

import uuid
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import delete, func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.errors import ApiError
from app.db.database import get_session_factory
from app.db.models import Document, NoteComment
from app.knowledge.acl import current_end_user, current_principal, scope_allows
from app.knowledge.notes import may_write
from app.knowledge.retriever import as_utc

#: A comment is a remark, not a document — the same limit as quick capture.
MAX_COMMENT_CHARS = 4000
#: The quote names a place, it does not replace it.
MAX_QUOTE_CHARS = 500


def _note_not_found() -> ApiError:
    return ApiError(404, "NOTE_NOT_FOUND", "Note not found")


def _comment_not_found() -> ApiError:
    # The same answer for “does not exist”, “belongs to another note” and “you may not
    # see it” — as with notes and proposals.
    return ApiError(404, "COMMENT_NOT_FOUND", "Comment not found")


async def _visible_note(session: AsyncSession, document_id: uuid.UUID) -> Document:
    """The note, if the caller may read it — otherwise 404. The start of every path here.

    The trash counts: A note there is readable for the same circle as before."""
    document = await session.get(Document, document_id)
    if (
        document is None
        or document.body_md is None  # only authored notes, no ingested documents
        or not scope_allows(current_principal.get(), document.acl)
    ):
        raise _note_not_found()
    return document


def _may_write_note(document: Document) -> bool:
    return may_write(document.acl, document.owner, current_principal.get(), current_end_user.get())


def _is_author(comment: NoteComment) -> bool:
    actor = current_end_user.get()
    return actor is not None and actor == comment.author


def _may_moderate(comment: NoteComment, document: Document) -> bool:
    """Delete and resolve: the author, or whoever may write the note."""
    return _is_author(comment) or _may_write_note(document)


def _assert_not_in_trash(document: Document) -> None:
    if document.deleted_at is not None:
        raise ApiError(
            409, "NOTE_IN_TRASH", "The note is in the trash — restore it before commenting"
        )


def _iso(value: datetime | None) -> str | None:
    # Always with time zone: SQLite returns naive values, PostgreSQL does not (see `as_utc`).
    stamped = as_utc(value)
    return stamped.isoformat() if stamped else None


def _row(comment: NoteComment, document: Document) -> dict[str, Any]:
    return {
        "id": str(comment.id),
        "document_id": str(comment.document_id),
        "author": comment.author,
        "body": comment.body,
        "quote": comment.quote,
        "parent_id": str(comment.parent_id) if comment.parent_id else None,
        "created_at": _iso(comment.created_at),
        "updated_at": _iso(comment.updated_at),
        "resolved_at": _iso(comment.resolved_at),
        "resolved_by": comment.resolved_by,
        # What the caller may do with this comment — the interface does not ask, it reads.
        "can_edit": _is_author(comment),
        # Applies equally to deleting: the same rule, hence one field.
        "can_resolve": _may_moderate(comment, document),
    }


def _clean_body(body: str) -> str:
    text = body.strip()
    if not text:
        raise ApiError(400, "COMMENT_EMPTY", "A comment needs a text")
    if len(text) > MAX_COMMENT_CHARS:
        raise ApiError(413, "COMMENT_TOO_LARGE", f"Comment exceeds {MAX_COMMENT_CHARS} chars")
    return text


def _clean_quote(quote: str | None) -> str | None:
    text = (quote or "").strip()
    if not text:
        return None
    if len(text) > MAX_QUOTE_CHARS:
        raise ApiError(413, "COMMENT_QUOTE_TOO_LARGE", f"Quote exceeds {MAX_QUOTE_CHARS} chars")
    return text


async def list_comments(document_id: uuid.UUID) -> list[dict[str, Any]]:
    """All comments of a note, oldest first — the caller assembles conversations via
    ``parent_id``."""
    async with get_session_factory()() as session:
        document = await _visible_note(session, document_id)
        rows = (
            (
                await session.execute(
                    select(NoteComment)
                    .where(NoteComment.document_id == document_id)
                    .order_by(NoteComment.created_at, NoteComment.id)
                )
            )
            .scalars()
            .all()
        )
        return [_row(row, document) for row in rows]


async def create_comment(
    document_id: uuid.UUID,
    body: str,
    *,
    quote: str | None = None,
    parent_id: uuid.UUID | None = None,
) -> dict[str, Any]:
    """Create a comment (or a reply) — whoever may read the note may do that."""
    author = current_end_user.get()
    if not author:
        # Also for administration and system: A comment without an author would be a voice that
        # belongs to nobody — and nobody could change it later.
        raise ApiError(400, "IDENTITY_REQUIRED", "A comment requires an identified end user")
    text, cited = _clean_body(body), _clean_quote(quote)
    async with get_session_factory()() as session:
        document = await _visible_note(session, document_id)
        _assert_not_in_trash(document)
        if parent_id is not None:
            parent = await session.get(NoteComment, parent_id)
            if parent is None or parent.document_id != document_id:
                raise ApiError(400, "COMMENT_PARENT_INVALID", "The comment to answer was not found")
            if parent.parent_id is not None:
                raise ApiError(
                    400,
                    "COMMENT_PARENT_INVALID",
                    "An answer hangs on a comment, not on another answer",
                )
        comment = NoteComment(
            document_id=document_id,
            parent_id=parent_id,
            author=author,
            body=text,
            quote=cited,
            # From the application, not from the database: SQLite stamps to the second, and two
            # comments of the same second would have no order.
            created_at=datetime.now(UTC),
        )
        session.add(comment)
        await session.commit()
        await session.refresh(comment)
        return _row(comment, document)


async def _load(
    session: AsyncSession, document_id: uuid.UUID, comment_id: uuid.UUID
) -> tuple[NoteComment, Document]:
    document = await _visible_note(session, document_id)
    comment = await session.get(NoteComment, comment_id)
    # A comment is only found under its note: Whoever knows the ID of a foreign comment
    # does not reach it through a note they may see.
    if comment is None or comment.document_id != document_id:
        raise _comment_not_found()
    return comment, document


async def update_comment(
    document_id: uuid.UUID,
    comment_id: uuid.UUID,
    *,
    body: str | None = None,
    resolved: bool | None = None,
) -> dict[str, Any]:
    """Change the text (author only) and/or resolve or reopen the conversation
    (author or whoever may write the note). Both are checked before anything is
    written — a half-applied change does not exist."""
    if body is None and resolved is None:
        raise ApiError(400, "COMMENT_NOTHING_TO_CHANGE", "Nothing to change")
    text = _clean_body(body) if body is not None else None
    async with get_session_factory()() as session:
        comment, document = await _load(session, document_id, comment_id)
        _assert_not_in_trash(document)
        if text is not None and not _is_author(comment):
            raise ApiError(
                403, "COMMENT_EDIT_NOT_ALLOWED", "Only its author may change a comment's text"
            )
        if resolved is not None:
            if comment.parent_id is not None:
                raise ApiError(
                    400,
                    "COMMENT_IS_ANSWER",
                    "A conversation is resolved at its first comment, not at an answer",
                )
            if not _may_moderate(comment, document):
                raise ApiError(
                    403,
                    "COMMENT_RESOLVE_NOT_ALLOWED",
                    "Only its author or someone who may write the note may resolve a comment",
                )
        if text is not None and text != comment.body:
            comment.body = text
            comment.updated_at = datetime.now(UTC)
        if resolved is True and comment.resolved_at is None:
            comment.resolved_at = datetime.now(UTC)
            comment.resolved_by = current_end_user.get()
        elif resolved is False:
            comment.resolved_at = None
            comment.resolved_by = None
        await session.commit()
        await session.refresh(comment)
        return _row(comment, document)


async def delete_comment(document_id: uuid.UUID, comment_id: uuid.UUID) -> None:
    """Delete a comment — together with its replies, if it opened a conversation.

    Also allowed in the trash: Whoever wants to withdraw their comment should not first have to
    restore a
    deleted note for that."""
    async with get_session_factory()() as session:
        comment, document = await _load(session, document_id, comment_id)
        if not _may_moderate(comment, document):
            raise ApiError(
                403,
                "COMMENT_DELETE_NOT_ALLOWED",
                "Only its author or someone who may write the note may delete a comment",
            )
        # Explicitly, not only via the foreign-key cascade: The guarantee should not depend on
        # whether the database enforces foreign keys (SQLite does not out of the box).
        await session.execute(delete(NoteComment).where(NoteComment.parent_id == comment_id))
        await session.delete(comment)
        await session.commit()


async def open_comment_count(session: AsyncSession, document_id: uuid.UUID) -> int:
    """Open conversations of a note: comments without ``parent_id`` that are not resolved.

    Replies do not count — otherwise a conversation with three replies would show as “4 open” and
    stay at “3” after resolving."""
    count = (
        await session.execute(
            select(func.count())
            .select_from(NoteComment)
            .where(
                NoteComment.document_id == document_id,
                NoteComment.parent_id.is_(None),
                NoteComment.resolved_at.is_(None),
            )
        )
    ).scalar()
    return int(count or 0)


async def purge_comments(session: AsyncSession, document_id: uuid.UUID) -> None:
    """Delete all comments of a note in the caller's transaction — the counterpart to
    ``purge_snapshots`` for permanent deletion (seam “permanent deletion includes the
    history”). A comment quotes the note (``quote``) and discusses it; if it stayed behind,
    a piece of its content would survive in the database and backup."""
    await session.execute(delete(NoteComment).where(NoteComment.document_id == document_id))


async def move_comments(session: AsyncSession, source_id: uuid.UUID, target_id: uuid.UUID) -> int:
    """Attach the comments of a note to another (merging, ADR-079) — in the
    caller's transaction. Conversations stay whole: Replies move along with their comment."""
    result = await session.execute(
        update(NoteComment)
        .where(NoteComment.document_id == source_id)
        .values(document_id=target_id)
    )
    return int(getattr(result, "rowcount", 0) or 0)
