"""Attachments to notes (K8): images, PDFs and notes next to them — not as documents of their own.

Until now an uploaded sketch landed through ingestion as a **document of its own** in the
knowledge base: a retrieval hit next to the note, not a part of it. An attachment belongs to
its note.

**The access decision is made at the note, not at the attachment.** Whoever may not see a note
may not see its images either — every access therefore goes through the same visibility check
as reading the note (ADR-018). That is the difference to audit finding S-03 in Apps, where bytes
hung on an address and not on a permission.
"""

import uuid
from typing import Any

from sqlalchemy import select

from app.core.errors import ApiError
from app.db.database import get_session_factory
from app.db.models import Collection, Document, NoteAttachment
from app.knowledge.acl import current_end_user
from app.knowledge.attachment_store import (
    MAX_ATTACHMENT_BYTES,
    get_attachment_store,
    is_allowed_mime,
    stored_name_for,
)
from app.knowledge.notes import read_note


def _as_dict(row: NoteAttachment) -> dict[str, Any]:
    return {
        "id": str(row.id),
        "filename": row.filename,
        "mime_type": row.mime_type,
        "size_bytes": row.size_bytes,
        "created_by": row.created_by,
        "created_at": row.created_at.isoformat() if row.created_at else None,
    }


async def _collection_of(document_id: uuid.UUID) -> tuple[Document, str]:
    """The note and the name of its collection — after the visibility check.

    `read_note` is deliberately the entry point here and not a query of its own: It raises 404 for
    everything the caller may not see, and so no attachment path can
    skip the check by accident."""
    await read_note(document_id)  # 404 for invisible or deleted notes
    async with get_session_factory()() as session:
        document = await session.get(Document, document_id)
        if document is None:
            raise ApiError(404, "NOTE_NOT_FOUND", "Note not found")
        collection = await session.get(Collection, document.collection_id)
    return document, collection.name if collection else "default"


async def add_attachment(
    document_id: uuid.UUID, filename: str, mime_type: str, data: bytes
) -> dict[str, Any]:
    """Attach a file to a note.

    Checked before writing, not after: type, size and visibility. A rejected
    upload must not leave any bytes in the storage."""
    name = (filename or "").strip()
    if not name:
        raise ApiError(400, "FILENAME_REQUIRED", "An attachment needs a filename")
    if not is_allowed_mime(mime_type):
        raise ApiError(415, "UNSUPPORTED_MEDIA_TYPE", f"Attachments do not accept '{mime_type}'")
    if not data:
        raise ApiError(400, "EMPTY_ATTACHMENT", "Attachment has no content")
    if len(data) > MAX_ATTACHMENT_BYTES:
        raise ApiError(413, "ATTACHMENT_TOO_LARGE", "Attachment exceeds the size limit")

    _, collection_name = await _collection_of(document_id)
    stored_name = stored_name_for(mime_type)

    async with get_session_factory()() as session:
        existing = (
            await session.execute(
                select(NoteAttachment).where(
                    NoteAttachment.document_id == document_id, NoteAttachment.filename == name
                )
            )
        ).scalar_one_or_none()
        if existing is not None:
            # Same name = same embedding `![[name]]`. Replace instead of creating a second file
            # that nobody could address — the old bytes go away.
            old_stored = existing.stored_name
            existing.stored_name = stored_name
            existing.mime_type = mime_type
            existing.size_bytes = len(data)
            existing.created_by = current_end_user.get()
            attachment_id = existing.id
            await session.commit()
            get_attachment_store().put(collection_name, stored_name, data)
            get_attachment_store().delete(collection_name, old_stored)
        else:
            attachment = NoteAttachment(
                document_id=document_id,
                filename=name,
                stored_name=stored_name,
                mime_type=mime_type,
                size_bytes=len(data),
                created_by=current_end_user.get(),
            )
            session.add(attachment)
            await session.flush()
            attachment_id = attachment.id
            await session.commit()
            # Only after the commit: A byte without a metadata record would be an orphan that nobody
            # finds and nobody cleans up. Conversely, a record without bytes is a clean 404.
            get_attachment_store().put(collection_name, stored_name, data)

    await _mirror(document_id)
    return await get_attachment(attachment_id)


async def _mirror(document_id: uuid.UUID) -> None:
    """Bring the mirror up to date (K12) — it contains the note **with** its attachments.

    Imported lazily: The mirror reads attachments through this module, an import at module level
    would be
    a cycle."""
    from app.knowledge.mirror import mirror_note
    from app.knowledge.notes import get_note

    await mirror_note(await get_note(document_id))


async def list_attachments(document_id: uuid.UUID) -> list[dict[str, Any]]:
    """The attachments of a note — only if the note is visible."""
    await _collection_of(document_id)
    async with get_session_factory()() as session:
        rows = (
            (
                await session.execute(
                    select(NoteAttachment)
                    .where(NoteAttachment.document_id == document_id)
                    .order_by(NoteAttachment.filename)
                )
            )
            .scalars()
            .all()
        )
    return [_as_dict(row) for row in rows]


async def get_attachment(attachment_id: uuid.UUID) -> dict[str, Any]:
    """Metadata of an attachment — via the visibility of its note."""
    async with get_session_factory()() as session:
        row = await session.get(NoteAttachment, attachment_id)
    if row is None:
        raise ApiError(404, "ATTACHMENT_NOT_FOUND", "Attachment not found")
    await _collection_of(row.document_id)  # 404 if the note is not visible
    return {**_as_dict(row), "note_id": str(row.document_id)}


async def read_attachment(attachment_id: uuid.UUID) -> tuple[bytes, str, str]:
    """The bytes of an attachment together with MIME type and file name.

    First visibility, then bytes — in this order, so that an attachment is never reachable through
    knowing
    its ID, but only through the right to its note."""
    async with get_session_factory()() as session:
        row = await session.get(NoteAttachment, attachment_id)
    if row is None:
        raise ApiError(404, "ATTACHMENT_NOT_FOUND", "Attachment not found")
    _, collection_name = await _collection_of(row.document_id)
    data = get_attachment_store().get(collection_name, row.stored_name)
    return data, row.mime_type, row.filename


async def delete_attachment(attachment_id: uuid.UUID) -> None:
    """Remove an attachment — metadata and bytes."""
    async with get_session_factory()() as session:
        row = await session.get(NoteAttachment, attachment_id)
        if row is None:
            raise ApiError(404, "ATTACHMENT_NOT_FOUND", "Attachment not found")
        document_id, stored_name = row.document_id, row.stored_name
    _, collection_name = await _collection_of(document_id)
    async with get_session_factory()() as session:
        target = await session.get(NoteAttachment, attachment_id)
        if target is not None:
            await session.delete(target)
            await session.commit()
    get_attachment_store().delete(collection_name, stored_name)
    await _mirror(document_id)
