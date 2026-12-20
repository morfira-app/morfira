"""Incremental source sync: new/changed documents are ingested, vanished
ones deleted. Scheduled via a background loop; manual trigger via API."""

import asyncio
import logging
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any, cast

from sqlalchemy import select

from app.core import scheduler_state
from app.core.errors import ApiError
from app.core.secret_config import effective_config as merge_secret_config
from app.db.database import get_session_factory
from app.db.models import Collection, DataSource, Document
from app.db.settings_service import get_settings_service
from app.knowledge.ingestion import ingest_file
from app.knowledge.vector_store import get_vector_store
from app.pluginkernel.contracts import DataSourcePlugin
from app.pluginkernel.registry import get_plugin_registry

logger = logging.getLogger(__name__)


def effective_config(source: DataSource) -> dict[str, Any]:
    """Plugin-visible config: the plaintext config with the decrypted secret merged in.

    Keeps credentials out of plaintext config — the data_source plugin only ever sees a plain
    dict (it has no crypto access). Die Zusammenführung liegt seit K7 in `core/secret_config`:
    Dieselbe Trennung tragen auch MCP-Server, Kanäle und Plugins, und vier Kopien derselben
    zehn Zeilen wären vier Stellen, an denen sie auseinanderlaufen können."""
    return merge_secret_config(source.config, source.secret_encrypted)


async def sync_source(source_id: uuid.UUID) -> dict[str, Any]:
    async with get_session_factory()() as session:
        source = await session.get(DataSource, source_id)
        if source is None:
            raise ApiError(404, "SOURCE_NOT_FOUND", f"Data source {source_id} not found")
        collection = await session.get(Collection, source.collection_id)
    if collection is None:
        raise ApiError(409, "COLLECTION_MISSING", "Source has no collection")
    plugin = get_plugin_registry().get(DataSourcePlugin.contract_type, source.plugin)
    if plugin is None:
        raise ApiError(
            503, "SOURCE_PLUGIN_NOT_AVAILABLE", f"Plugin '{source.plugin}' is not loaded"
        )
    plugin = cast(DataSourcePlugin, plugin)

    config = effective_config(source)
    # Source-level ACL: applied to every document of this source unless the plugin provides a
    # per-item ACL (mirrored source permissions). NULL/empty = public.
    source_acl = config.get("acl")
    source_acl = source_acl if isinstance(source_acl, list) else None
    summary = {"added": 0, "updated": 0, "unchanged": 0, "failed": 0, "deleted": 0}
    items = await plugin.discover(config)
    seen_uris: set[str] = set()
    for item in items:
        seen_uris.add(item.uri)
        try:
            raw = await plugin.fetch(item, config)
            acl = raw.acl if raw.acl is not None else source_acl
            result = await ingest_file(
                collection, item.uri, raw.content, raw.mime_type, source_id=source.id, acl=acl
            )
            summary[result["status"]] = summary.get(result["status"], 0) + 1
        except Exception:
            logger.warning("sync: failed to ingest %r", item.uri, exc_info=True)
            summary["failed"] += 1

    # Remove documents whose source file vanished.
    store = get_vector_store()
    async with get_session_factory()() as session:
        rows = (
            (await session.execute(select(Document).where(Document.source_id == source.id)))
            .scalars()
            .all()
        )
        vanished = [doc for doc in rows if doc.uri not in seen_uris]
        for doc in vanished:
            await store.delete_document_chunks(doc.id)
            await session.delete(doc)
            summary["deleted"] += 1
        db_source = await session.get(DataSource, source_id)
        if db_source is not None:
            db_source.last_sync = datetime.now(UTC)
        await session.commit()
    return summary


async def run_due_syncs() -> None:
    now = datetime.now(UTC)
    async with get_session_factory()() as session:
        sources = (
            (
                await session.execute(
                    select(DataSource).where(
                        DataSource.active, DataSource.sync_interval_minutes.is_not(None)
                    )
                )
            )
            .scalars()
            .all()
        )
    for source in sources:
        last = source.last_sync
        if last is not None and last.tzinfo is None:
            last = last.replace(tzinfo=UTC)
        interval = timedelta(minutes=source.sync_interval_minutes or 0)
        if last is not None and now - last < interval:
            continue
        try:
            summary = await sync_source(source.id)
        except Exception as exc:
            logger.warning("scheduled sync failed for source %r", source.name, exc_info=True)
            await _melde_sync_fehler(source.id, source.name, str(exc)[:500])
            continue
        await _melde_sync_erfolg(source.id, source.name, summary)


async def _melde_sync_fehler(source_id: uuid.UUID, name: str, fehler: str) -> None:
    """`sync.failed` — but only if the error has changed.

    A permanently broken source runs again every few minutes. Without debouncing it sends the
    same message every time, and a channel that reports too often gets switched off — and then
    the message that matters is gone too. The last error is stored at the source for this; it is
    at the same time the display that did not exist at all so far.
    """
    neu = True
    async with get_session_factory()() as session:
        row = await session.get(DataSource, source_id)
        if row is not None:
            neu = row.last_error != fehler
            row.last_error = fehler
            await session.commit()
    if not neu:
        return
    # After the commit (binding convention, `autonomy/events.py`).
    from app.autonomy.events import EVENT_SYNC_FAILED, emit_event

    await emit_event(
        EVENT_SYNC_FAILED, {"source": name, "source_id": str(source_id), "error": fehler}
    )


async def _melde_sync_erfolg(source_id: uuid.UUID, name: str, summary: dict[str, Any]) -> None:
    """`sync.completed` — envisaged since ADR-009 and until here without a trigger.

    The number of individually failed documents travels **in** this event
    (`summary["failed"]`), instead of firing one per document: a batch import with 200
    unreadable files would otherwise be an avalanche. The individual failure stays visible on the
    document (`documents.status = 'failed'`).
    """
    async with get_session_factory()() as session:
        row = await session.get(DataSource, source_id)
        if row is not None and row.last_error is not None:
            row.last_error = None
            await session.commit()

    from app.autonomy.events import EVENT_SYNC_COMPLETED, emit_event

    await emit_event(EVENT_SYNC_COMPLETED, {"source": name, "source_id": str(source_id), **summary})


async def sync_scheduler_loop() -> None:
    while True:
        scheduler_state.tick("sync")
        interval = get_settings_service().get_int("sync_scheduler_interval_s", 300)
        await asyncio.sleep(max(interval, 30))
        try:
            await run_due_syncs()
        except Exception:
            logger.warning("sync scheduler tick failed", exc_info=True)
        # Catch up, in the same cycle, notes whose embedding failed on saving (ADR-046).
        try:
            from app.knowledge.notes import reprocess_failed_notes

            repaired = await reprocess_failed_notes()
            if repaired:
                logger.info("re-embedded %d note(s) that failed while saving", repaired)
        except Exception:
            logger.warning("re-embedding failed notes failed", exc_info=True)
