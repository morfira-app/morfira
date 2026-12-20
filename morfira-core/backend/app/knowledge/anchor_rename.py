"""Carry anchors along when Apps renames (Knowledge expansion M4, ADR-063).

Apps renames apps, tables and fields (Apps ADR 0235, 0269) and carries along every place
that bears the name. A note attached to ``app:dach/auftraege`` is such a place — it
lives only in Core. Without this path it would be a dead card index entry after the first rename:
The anchor
names a table that no longer exists, and the knowledge no longer keeps up while working.

Like renaming a note title rewrites the incoming links
(``_retarget_incoming_links``), this writes foreign notes — so it applies to **all**
notes, private ones too, and so only the server key of Apps may call it (route). Only
the property ``data_ref`` is touched; every note goes through the normal path (version,
properties, embedding).
"""

from __future__ import annotations

import hashlib
import logging
from dataclasses import dataclass, field
from typing import Any

from sqlalchemy import select

from app.db.database import get_session_factory
from app.db.models import Collection, Document
from app.knowledge.anchors import anchors_of, lies_under, rewrite_anchors
from app.knowledge.notes import (
    _process_note,
    _snapshot_note,
    mark_changed,
    note_tags,
    parse_frontmatter,
    properties_from,
)

logger = logging.getLogger(__name__)


@dataclass
class AnchorRenameResult:
    """What a rename did in Core (or would do in a dry run)."""

    #: Notes whose anchors were rewritten — per knowledge area.
    renamed: dict[str, int] = field(default_factory=dict)
    #: Notes whose anchor could not be rewritten provably (see ``rewrite_anchors``).
    unproven: int = 0

    def as_dict(self) -> dict[str, Any]:
        return {
            "notes": sum(self.renamed.values()),
            "collections": dict(sorted(self.renamed.items())),
            "unproven": self.unproven,
        }


async def _affected(old: str) -> list[tuple[Document, str]]:
    """All notes that carry an anchor under ``old`` — with the name of their area.

    The trash too: A restored note should not come back with the old name."""
    async with get_session_factory()() as session:
        rows = (
            await session.execute(
                select(Document, Collection.name)
                .join(Collection, Collection.id == Document.collection_id)
                .where(Document.body_md.isnot(None))
            )
        ).all()
    return [
        (document, name)
        for document, name in rows
        if any(lies_under(anchor, old) for anchor in anchors_of(document.properties))
    ]


async def rename_anchors(old: str, new: str, *, dry_run: bool = False) -> AnchorRenameResult:
    """Rewrite every anchor under ``old`` to ``new``. The caller checks form and permission."""
    result = AnchorRenameResult()
    for document, collection_name in await _affected(old):
        try:
            changed = rewrite_anchors(document.body_md or "", old, new)
        except ValueError:
            logger.warning("note %s: anchor %s not provably renamable", document.id, old)
            result.unproven += 1
            continue
        if changed is None:
            continue
        result.renamed[collection_name] = result.renamed.get(collection_name, 0) + 1
        if dry_run:
            continue
        await _rewrite(document.id, old, new)
    return result


async def _rewrite(document_id: Any, old: str, new: str) -> None:
    """Rewrite a note under lock — at the currently valid state, not the one of the search."""
    async with get_session_factory()() as session:
        document = (
            await session.execute(
                select(Document).where(Document.id == document_id).with_for_update()
            )
        ).scalar_one_or_none()
        if document is None or document.body_md is None:
            return
        try:
            new_body = rewrite_anchors(document.body_md, old, new)
        except ValueError:
            return
        if new_body is None:
            return
        collection = await session.get(Collection, document.collection_id)
        if collection is None:
            return
        meta = parse_frontmatter(new_body)[0]
        document.body_md = new_body
        document.properties = properties_from(meta)
        document.tags = note_tags(new_body)
        document.content_hash = hashlib.sha256(new_body.encode()).hexdigest()
        title, trashed = document.title, document.deleted_at is not None
        if not trashed:
            mark_changed(document)
        await _snapshot_note(session, document)
        await session.commit()
    # A note in the trash is not embedded — otherwise it would become findable again.
    # Restoring embeds anew anyway (``restore_note``).
    if not trashed:
        await _process_note(collection, document_id, title, new_body, is_new=False)
