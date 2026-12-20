"""The generic document API: list and delete (ADR-035).

The routes under `/api/v1/documents` date from the time before the document ACL (migration 0018) and
before
notes. They knew no principal: Every key with `api` listed **all** documents,
including the titles of ACL-protected sources and foreign private notes, and deleted any of them
permanently. Here the two rules that close this stand in one place:

- **The list shows what the caller may see** — the same decision as retrieval
  (`scope_allows`), because a title is content: “Kündigung Müller” already reveals what it is about.
- **A note is not deleted via this path**, not even by administration. The
  note path knows trash, history and attachments (`delete_note`); generic deletion takes
  only the row and sections along and left the full text of every earlier version in
  `config_versions`
  and the attachment bytes on disk behind — exactly the gap that the seam “permanent deletion
  includes the history” closes.
"""

import uuid
from typing import Any

from sqlalchemy import select

from app.core.errors import ApiError
from app.db.database import get_session_factory
from app.db.models import Document
from app.knowledge.acl import current_principal, scope_allows
from app.knowledge.retriever import get_collection_by_name
from app.knowledge.vector_store import get_vector_store


def document_out(row: Document) -> dict[str, Any]:
    return {
        "id": str(row.id),
        "collection_id": str(row.collection_id),
        "source_id": str(row.source_id) if row.source_id else None,
        "title": row.title,
        "uri": row.uri,
        "status": row.status,
        "error": row.error,
        "chunk_count": row.chunk_count,
        "content_hash": row.content_hash,
    }


def is_note(row: Document) -> bool:
    """A note is a document with authored text — as in `list_notes`."""
    return row.body_md is not None


async def list_documents(collection: str | None = None) -> list[dict[str, Any]]:
    """Documents the caller may see (administration and system context: all)."""
    query = select(Document).order_by(Document.uri)
    if collection is not None:
        target = await get_collection_by_name(collection)
        query = query.where(Document.collection_id == target.id)
    async with get_session_factory()() as session:
        rows = (await session.execute(query)).scalars().all()
    # Filtering is done in Python, not via SQL: `acl` is a JSON list, and the decision
    # belongs in **one** place (`scope_allows`), not in a second, dialect-dependent query.
    scope = current_principal.get()
    return [document_out(row) for row in rows if scope_allows(scope, row.acl)]


async def delete_document(document_id: uuid.UUID) -> None:
    """Deletes an ingested document together with its sections — a note never (see above)."""
    async with get_session_factory()() as session:
        row = await session.get(Document, document_id)
        if row is None:
            raise ApiError(404, "DOCUMENT_NOT_FOUND", f"Document {document_id} not found")
        if is_note(row):
            raise ApiError(
                409,
                "DOCUMENT_IS_NOTE",
                "Notes are deleted via DELETE /api/v1/notes/{id} (trash; ?permanent=true "
                "erases history and attachments too)",
            )
    await get_vector_store().delete_document_chunks(document_id)
    async with get_session_factory()() as session:
        row = await session.get(Document, document_id)
        if row is not None:
            await session.delete(row)
            await session.commit()
