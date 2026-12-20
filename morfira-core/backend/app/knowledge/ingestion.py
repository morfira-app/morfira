"""Ingestion pipeline: parse → chunk → rules → embed → vector store.

Duplicate detection via content_hash: unchanged documents are skipped,
changed ones re-ingested (old chunks removed)."""

import hashlib
import logging
import uuid
from typing import Any

from sqlalchemy import select

from app.db.database import get_session_factory
from app.db.models import Collection, Document
from app.knowledge.chunker import chunk_text
from app.knowledge.embeddings import get_embedding_service
from app.knowledge.rules import ChunkDraft, RuleContext, apply_rules, load_active_rules
from app.knowledge.vector_store import get_vector_store
from app.pluginkernel.contracts import ParserPlugin
from app.pluginkernel.registry import get_plugin_registry

logger = logging.getLogger(__name__)


def _find_parser(mime_type: str | None, filename: str) -> ParserPlugin | None:
    for parser in get_plugin_registry().parsers():
        if parser.supports(mime_type, filename):
            return parser
    return None


async def _upsert_document(
    collection: Collection,
    uri: str,
    content_hash: str,
    source_id: uuid.UUID | None,
    acl: list[str] | None,
) -> tuple[uuid.UUID, bool, bool]:
    """Returns (document_id, is_new, unchanged)."""
    async with get_session_factory()() as session:
        existing = (
            await session.execute(
                select(Document).where(Document.collection_id == collection.id, Document.uri == uri)
            )
        ).scalar_one_or_none()
        if existing is not None:
            # Refresh the mirrored ACL on every sync, even when the content is unchanged.
            existing.acl = acl
            if existing.content_hash == content_hash and existing.status == "processed":
                await session.commit()
                return existing.id, False, True
            existing.content_hash = content_hash
            existing.status = "pending"
            existing.error = None
            await session.commit()
            return existing.id, False, False
        document = Document(
            collection_id=collection.id,
            source_id=source_id,
            title=uri.rsplit("/", 1)[-1],
            uri=uri,
            content_hash=content_hash,
            status="pending",
            acl=acl,
        )
        session.add(document)
        await session.commit()
        return document.id, True, False


async def _finalize(document_id: uuid.UUID, status: str, error: str | None, chunks: int) -> None:
    async with get_session_factory()() as session:
        document = await session.get(Document, document_id)
        if document is None:
            return
        document.status = status
        document.error = error
        document.chunk_count = chunks
        await session.commit()


async def ingest_file(
    collection: Collection,
    filename: str,
    content: bytes,
    mime_type: str | None = None,
    source_id: uuid.UUID | None = None,
    acl: list[str] | None = None,
) -> dict[str, Any]:
    content_hash = hashlib.sha256(content).hexdigest()
    document_id, is_new, unchanged = await _upsert_document(
        collection, filename, content_hash, source_id, acl
    )
    if unchanged:
        return {"document_id": str(document_id), "status": "unchanged", "chunks": 0}

    try:
        parser = _find_parser(mime_type, filename)
        if parser is None:
            raise ValueError(f"no parser supports '{filename}' (mime: {mime_type})")
        parsed = await parser.parse(content, filename, mime_type)
        if not parsed.text.strip():
            # Better to fail loudly than to ingest silently empty (ADR-027, spike V5): A scanned PDF
            # without a
            # text layer used to pass in 1 ms as “processed” — nothing was embedded,
            # nothing was ever found, and nobody learned why. The status `failed` with this
            # message appears in the administration and answers the question immediately.
            hinweis = ""
            if (mime_type == "application/pdf") or filename.lower().endswith(".pdf"):
                hinweis = (
                    " — probably a scan without a text layer. With active text recognition "
                    "(plugin 'ocr_parser') it becomes readable."
                )
            raise ValueError(f"'{filename}' contains no text{hinweis}")

        drafts = [
            ChunkDraft(content=piece, meta=dict(parsed.metadata))
            for piece in chunk_text(parsed.text, collection.chunk_size, collection.chunk_overlap)
        ]
        async with get_session_factory()() as session:
            rules = await load_active_rules(session)
        drafts = apply_rules(
            drafts, rules, RuleContext(filename=filename, collection=collection.name)
        )

        vectors = await get_embedding_service().embed_texts(
            collection, [draft.content for draft in drafts]
        )
        store = get_vector_store()
        if not is_new:
            await store.delete_document_chunks(document_id)
        count = await store.add_chunks(collection, document_id, drafts, vectors)
        await _finalize(document_id, "processed", None, count)
        return {
            "document_id": str(document_id),
            "status": "updated" if not is_new else "added",
            "chunks": count,
        }
    except Exception as exc:
        logger.warning("ingestion failed for %r: %s", filename, exc)
        await _finalize(document_id, "failed", str(exc)[:500], 0)
        return {"document_id": str(document_id), "status": "failed", "error": str(exc)[:500]}
