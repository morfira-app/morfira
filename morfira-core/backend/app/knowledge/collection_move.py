"""Move a note to another area (collection) (Core ADR-080).

After a move, some things end up in the wrong area: the
staff handbook in the general knowledge, a customer project among the templates. Moving used to
mean:
create anew, upload attachments anew, delete the old one — with a new ID, without versions, and
every
link to it broke silently.

**The note moves, it is not copied.** ID, versions, proposals, evidence and author
stay; sections are embedded anew in the target area (it may have a different embedder,
ADR-022), attachments move to its storage, aliases and links are resolved anew there.

**Links end at the area boundary — nothing is broken silently**. A link
is resolved per area via the title. What then points nowhere is named, **before**
(``preview``) and after:

- ``outgoing_unresolved`` — links of the note that nobody in the target area carries;
- ``incoming_left`` — notes in the old area that linked to it. Their edges become
  open; the maintenance report of the old area shows them as a gap.

A title that is already taken in the target area (also in the trash) is not overwritten:
``409 NOTE_TITLE_TAKEN`` — rename first. With the area the note also leaves its
import run (ADR-077): “Undo import” in the old area no longer affects it.
"""

import uuid
from typing import Any

from sqlalchemy import delete, select, update

from app.core.errors import ApiError
from app.db.database import get_session_factory
from app.db.models import (
    Collection,
    Document,
    DocumentLink,
    NoteAlias,
    NoteAttachment,
    NoteFindingDismissal,
)
from app.knowledge.acl import current_principal, scope_allows
from app.knowledge.attachment_store import get_attachment_store
from app.knowledge.note_structure import clean_path
from app.knowledge.notes import (
    _assert_writable,
    _link_target,
    _process_note,
    note_aliases,
    parse_wikilinks,
    read_note,
)
from app.knowledge.retriever import get_collection_by_name
from app.knowledge.vector_store import get_vector_store


async def _incoming(session: Any, document: Document) -> tuple[list[dict[str, str]], int]:
    """Live notes in the own area that link to this one — which stay behind open
    after the move. Only those the caller sees are named; the others are only counted — otherwise
    the preview would reveal titles of foreign private notes."""
    rows = (
        await session.execute(
            select(Document.id, Document.title, Document.acl)
            .join(DocumentLink, DocumentLink.from_document_id == Document.id)
            .where(
                DocumentLink.to_document_id == document.id,
                Document.id != document.id,
                Document.collection_id == document.collection_id,
                Document.deleted_at.is_(None),
            )
            .distinct()
            .order_by(Document.title)
        )
    ).all()
    scope = current_principal.get()
    visible = [{"id": str(r.id), "title": r.title} for r in rows if scope_allows(scope, r.acl)]
    return visible, len(rows) - len(visible)


async def _unresolved_in(session: Any, collection_id: uuid.UUID, body_md: str) -> list[str]:
    """The links of the text that nobody in the area ``collection_id`` carries."""
    return [
        title
        for title in parse_wikilinks(body_md)
        if await _link_target(session, collection_id, title) is None
    ]


async def move_to_collection(
    document_id: uuid.UUID,
    collection_name: str,
    *,
    folder: str | None = None,
    version: int | None = None,
    preview: bool = False,
) -> dict[str, Any]:
    """Move the note to the area ``collection_name`` — or, with ``preview``, only say
    what would point nowhere as a result. ``folder`` is the folder in the target area; without it
    the previous path stays."""
    target = await get_collection_by_name(collection_name)
    async with get_session_factory()() as session:
        document = await session.get(Document, document_id)
        if document is None or document.body_md is None or document.deleted_at is not None:
            raise ApiError(404, "NOTE_NOT_FOUND", "Note not found")
        await _assert_writable(document)
        if document.status == "draft":
            raise ApiError(409, "NOTE_IS_DRAFT", "A draft is approved first, then moved")
        if document.collection_id == target.id:
            raise ApiError(400, "SAME_COLLECTION", "The note already lives in this collection")
        taken = (
            await session.execute(
                select(Document.id).where(
                    Document.collection_id == target.id, Document.uri == document.uri
                )
            )
        ).first()
        if taken is not None:
            raise ApiError(
                409,
                "NOTE_TITLE_TAKEN",
                f"'{document.title}' already exists in '{collection_name}' — rename one first",
            )
        source = await session.get(Collection, document.collection_id)
        assert source is not None
        body = document.body_md or ""
        new_folder = document.folder if folder is None else (clean_path(folder) or None)
        incoming, hidden = await _incoming(session, document)
        report: dict[str, Any] = {
            "from": source.name,
            "to": target.name,
            "folder": new_folder,
            "incoming_left": incoming,
            "incoming_hidden": hidden,
            "outgoing_unresolved": await _unresolved_in(session, target.id, body),
        }
    if preview:
        return report

    note = await read_note(document_id)
    if version is not None and note["version"] != version:
        raise ApiError(409, "NOTE_CHANGED", "The note was changed meanwhile — look again first")
    store = get_attachment_store()
    async with get_session_factory()() as session:
        files = list(
            (
                await session.execute(
                    select(NoteAttachment.stored_name).where(
                        NoteAttachment.document_id == document_id
                    )
                )
            )
            .scalars()
            .all()
        )
    # First the bytes into the storage of the target area, then the move in the database, last the
    # cleanup of the old storage: If something fails in between, bytes are never missing for an
    # attachment.
    for stored in files:
        store.put(target.name, stored, store.get(source.name, stored))

    previous = {"title": note["title"], "folder": note["folder"]}
    async with get_session_factory()() as session:
        document = await session.get(Document, document_id)
        assert document is not None
        document.collection_id = target.id
        document.folder = new_folder
        document.status = "pending"
        document.chunk_count = 0
        document.import_id = None
        # Incoming edges from the old area stay as open links — visible
        # in the maintenance report, not silently pointed at a note in another area.
        await session.execute(
            update(DocumentLink)
            .where(
                DocumentLink.to_document_id == document_id,
                DocumentLink.collection_id == source.id,
            )
            .values(to_document_id=None)
        )
        await session.execute(delete(NoteAlias).where(NoteAlias.document_id == document_id))
        await session.execute(
            delete(NoteFindingDismissal).where(NoteFindingDismissal.note_id == document_id)
        )
        await session.commit()
    await get_vector_store().delete_document_chunks(document_id)
    await _process_note(target, document_id, note["title"], body, is_new=True, previous=previous)
    for stored in files:
        store.delete(source.name, stored)

    # Aliases that carried links of others in the old area: The edges have become open above.
    report["aliases"] = note_aliases(body, note["title"])
    report["attachments_moved"] = len(files)
    report["note"] = await read_note(document_id)
    return report
