"""Embedder migration of a collection (ADR-022) — the only way to change a filled collection's
embedder.

Changing ``embedder_plugin``, the model-defining options or ``embedding_dim`` in place left every
stored vector in the old space: retrieval then answered 0 of 12 questions without a single error
(Spike Second Brain, V2). A migration instead

1. embeds **every** chunk with the target embedder into a staging area, while retrieval keeps
   using the old vectors — asking again until no chunk is left, so chunks written meanwhile are
   caught;
2. switches vectors, chunk spaces and the collection's embedder in **one** transaction;
3. embeds the few chunks that arrived between the last pass and the switch.

A migration to the collection's own configuration is allowed: it re-embeds everything and is the
repair path for a collection that got mixed up before fingerprints existed.

Runs as an in-process task (single-tenant, one process — ADR-004). A restart ends it; the next
look at the collection marks it ``interrupted`` and drops its staging area. Nothing was switched
then, unless the switch itself had already committed — that case is reported as done.
"""

import asyncio
import logging
import math
import uuid
from collections.abc import Callable
from datetime import UTC, datetime
from typing import Any, cast

from sqlalchemy import func, or_, select

from app.core.errors import ApiError
from app.db.database import get_session_factory
from app.db.models import Chunk, Collection, CollectionMigration, LlmModel
from app.knowledge.embedder_identity import (
    TRANSPORT_OPTION_KEYS,
    EmbedderTarget,
    collection_fingerprint,
    embedder_fingerprint,
)
from app.knowledge.embeddings import get_embedding_service, plugin_options
from app.knowledge.vector_store import get_vector_store
from app.pluginkernel.contracts import EmbedderPlugin
from app.pluginkernel.registry import get_plugin_registry

logger = logging.getLogger(__name__)

#: Texts per embedder call. Small enough to report progress and honour a cancel quickly, large
#: enough that an API embedder is not called once per chunk.
BATCH_SIZE = 64
#: A rough average for European languages; only used for the cost estimate shown before a run.
CHARS_PER_TOKEN = 4
_PROBE_TEXT = "Wie viele Dimensionen hat dieser Vektor?"

_tasks: dict[uuid.UUID, asyncio.Task[None]] = {}
_cancelled: set[uuid.UUID] = set()
_start_lock = asyncio.Lock()


# --- embedder lookup and probe -------------------------------------------------------------------


def _embedder(plugin_name: str) -> EmbedderPlugin:
    plugin = get_plugin_registry().get(EmbedderPlugin.contract_type, plugin_name)
    if plugin is None:
        raise ApiError(
            422,
            "EMBEDDER_NOT_AVAILABLE",
            f"The embedder '{plugin_name}' is not loaded — activate the plugin or check the name.",
        )
    return cast(EmbedderPlugin, plugin)


def assert_embedder_loaded(plugin_name: str) -> None:
    """Raises if the core has not loaded this embedder.

    Cheap (no network call, no probe) and the same refusal as when embedding. Intended for the
    places where a collection POINTS at an embedder: Without this check it accepts the
    name of a plugin that does not work, and the error only surfaces when a note is saved
    — long after the decision (ADR-023)."""
    _embedder(plugin_name)


def is_semantic(plugin_name: str) -> bool | None:
    """Whether an embedder ranks by meaning. ``None`` when the plugin is not loaded."""
    plugin = get_plugin_registry().get(EmbedderPlugin.contract_type, plugin_name)
    return None if plugin is None else bool(getattr(plugin, "semantic", True))


async def probe_embedder(plugin_name: str, options: dict[str, Any]) -> int:
    """Embed one text and report the dimension the embedder really produces.

    The dimension is not something an operator should have to know — asking the embedder is the
    only reliable source, and it doubles as the check that it is reachable at all."""
    plugin = _embedder(plugin_name)
    try:
        vectors = await plugin.embed([_PROBE_TEXT], plugin_options(options))
    except ApiError:
        raise
    except Exception as exc:
        raise ApiError(
            422,
            "EMBEDDER_PROBE_FAILED",
            f"The embedder '{plugin_name}' does not respond: {str(exc)[:300]}",
        ) from exc
    if not vectors or not vectors[0]:
        raise ApiError(
            422, "EMBEDDER_PROBE_FAILED", f"The embedder '{plugin_name}' returned no vector."
        )
    return len(vectors[0])


# --- the guard ------------------------------------------------------------------------------------


async def _chunk_stats(collection_id: uuid.UUID) -> tuple[int, int]:
    async with get_session_factory()() as session:
        count, chars = (
            await session.execute(
                select(
                    func.count(Chunk.id), func.coalesce(func.sum(func.length(Chunk.content)), 0)
                ).where(Chunk.collection_id == collection_id)
            )
        ).one()
    return int(count), int(chars)


async def assert_embedder_change_allowed(collection: Collection, changes: dict[str, Any]) -> None:
    """Refuse an update that would move a filled collection into another vector space.

    Called by the collection update before anything is written. Transport options (key, endpoint)
    may change freely — they do not change the vectors."""
    after = embedder_fingerprint(
        changes.get("embedder_plugin") or collection.embedder_plugin,
        changes["embedder_options"]
        if changes.get("embedder_options") is not None
        else collection.embedder_options,
        changes.get("embedding_dim") or collection.embedding_dim,
    )
    if after == collection_fingerprint(collection):
        return
    await _settle_orphans(collection.id)
    if await _running(collection.id) is not None:
        raise ApiError(
            409,
            "MIGRATION_RUNNING",
            f"A migration is running for '{collection.name}' — "
            "the embedder changes when it is done.",
        )
    chunks, _ = await _chunk_stats(collection.id)
    if chunks:
        raise ApiError(
            409,
            "EMBEDDER_CHANGE_NEEDS_MIGRATION",
            f"'{collection.name}' contains {chunks} chunks. Embedder, model or dimension "
            "change only through the migration (POST /api/v1/admin/collections/"
            f"{collection.id}/migrations): it re-embeds everything and only then switches over. "
            "A direct change would leave the stored vectors in the old space — the search "
            "would find nothing, without reporting an error.",
        )


async def assert_no_running_migration(collection_id: uuid.UUID) -> None:
    await _settle_orphans(collection_id)
    if await _running(collection_id) is not None:
        raise ApiError(
            409, "MIGRATION_RUNNING", "A migration is running for this collection right now."
        )


# --- preview, start, cancel, list -----------------------------------------------------------------


async def _collection(collection_id: uuid.UUID) -> Collection:
    async with get_session_factory()() as session:
        collection = await session.get(Collection, collection_id)
    if collection is None:
        raise ApiError(404, "COLLECTION_NOT_FOUND", f"Collection {collection_id} not found")
    return collection


async def _price_per_1k(options: dict[str, Any]) -> float | None:
    model = options.get("model")
    if not isinstance(model, str) or not model:
        return None
    async with get_session_factory()() as session:
        row = (
            await session.execute(
                select(LlmModel.cost_per_1k_in)
                .where(or_(LlmModel.litellm_model == model, LlmModel.name == model))
                .limit(1)
            )
        ).scalar_one_or_none()
    return float(row) if row is not None else None


async def preview_migration(collection_id: uuid.UUID, target: EmbedderTarget) -> dict[str, Any]:
    """What a migration would cost — before anything is embedded. Also verifies the target: it
    must be loaded, reachable and really produce the requested dimension."""
    collection = await _collection(collection_id)
    dim = await probe_embedder(target.plugin, target.options)
    if dim != target.dim:
        raise ApiError(
            422,
            "EMBEDDER_DIMENSION_MISMATCH",
            f"The embedder returns {dim} dimensions, {target.dim} were given.",
        )
    chunks, chars = await _chunk_stats(collection.id)
    tokens = math.ceil(chars / CHARS_PER_TOKEN)
    price = await _price_per_1k(target.options)
    return {
        "collection": collection.name,
        "chunks": chunks,
        "characters": chars,
        "estimated_tokens": tokens,
        # Only when the target model is in the model registry with a price — never a guess.
        "estimated_cost": round(tokens / 1000 * price, 4) if price is not None else None,
        "semantic": is_semantic(target.plugin),
        "same_configuration": target.fingerprint == collection_fingerprint(collection),
        "embedding_dim": dim,
    }


async def start_migration(collection_id: uuid.UUID, target: EmbedderTarget) -> dict[str, Any]:
    preview = await preview_migration(collection_id, target)
    async with _start_lock:
        await _settle_orphans(collection_id)
        if await _running(collection_id) is not None:
            raise ApiError(
                409, "MIGRATION_RUNNING", "A migration is already running for this collection."
            )
        async with get_session_factory()() as session:
            row = CollectionMigration(
                collection_id=collection_id,
                target_embedder_plugin=target.plugin,
                target_embedder_options=dict(target.options),
                target_embedding_dim=target.dim,
                status="running",
                total=preview["chunks"],
            )
            session.add(row)
            await session.commit()
            migration_id = row.id
        await get_vector_store().create_staging(migration_id, target.dim)
        task = asyncio.create_task(_run(migration_id), name=f"embedder-migration-{migration_id}")
        _tasks[migration_id] = task
        task.add_done_callback(_forget(migration_id))
    result = await _get(migration_id)
    result["preview"] = preview
    return result


def _forget(migration_id: uuid.UUID) -> Callable[[asyncio.Task[None]], None]:
    """Drop the task reference once it ends — the dict only keeps running tasks alive."""

    def done(_task: asyncio.Task[None]) -> None:
        _tasks.pop(migration_id, None)

    return done


async def cancel_migration(collection_id: uuid.UUID, migration_id: uuid.UUID) -> dict[str, Any]:
    """Ask a running migration to stop. It stops before the switch; a migration that already
    switched finishes its catch-up instead — undoing a switch would be a second migration."""
    row = await _get(migration_id)
    if row["collection_id"] != str(collection_id):
        raise ApiError(404, "MIGRATION_NOT_FOUND", f"Migration {migration_id} not found")
    if row["status"] == "running":
        _cancelled.add(migration_id)
        row["status"] = "cancelling"
    return row


async def list_migrations(collection_id: uuid.UUID) -> list[dict[str, Any]]:
    await _collection(collection_id)
    await _settle_orphans(collection_id)
    async with get_session_factory()() as session:
        rows = (
            (
                await session.execute(
                    select(CollectionMigration)
                    .where(CollectionMigration.collection_id == collection_id)
                    .order_by(CollectionMigration.created_at.desc())
                )
            )
            .scalars()
            .all()
        )
    return [_out(row) for row in rows]


async def embedder_overview() -> list[dict[str, Any]]:
    """One line per collection: which embedder, whether it ranks by meaning, how much is in it —
    what the setup status in Morfira needs to warn about a demo embedder (E5)."""
    async with get_session_factory()() as session:
        collections = (
            (await session.execute(select(Collection).order_by(Collection.name))).scalars().all()
        )
        counts: dict[uuid.UUID, int] = {
            row[0]: int(row[1])
            for row in (
                await session.execute(
                    select(Chunk.collection_id, func.count(Chunk.id)).group_by(Chunk.collection_id)
                )
            ).all()
        }
        running = set(
            (
                await session.execute(
                    select(CollectionMigration.collection_id).where(
                        CollectionMigration.status == "running"
                    )
                )
            )
            .scalars()
            .all()
        )
    return [
        {
            "name": c.name,
            "embedder_plugin": c.embedder_plugin,
            "embedding_dim": c.embedding_dim,
            "semantic": is_semantic(c.embedder_plugin),
            "chunks": int(counts.get(c.id, 0)),
            "migration_running": c.id in running,
        }
        for c in collections
    ]


# --- the run --------------------------------------------------------------------------------------


async def _run(migration_id: uuid.UUID) -> None:
    store = get_vector_store()
    switched = False
    try:
        row = await _get(migration_id)
        collection_id = uuid.UUID(row["collection_id"])
        target = EmbedderTarget(
            plugin=row["target"]["embedder_plugin"],
            options=await _raw_target_options(migration_id),
            dim=row["target"]["embedding_dim"],
        )
        stand_in = target.as_collection(await _collection(collection_id))
        embedding = get_embedding_service()
        done = 0
        while True:
            if migration_id in _cancelled:
                await _finish(migration_id, "cancelled", None)
                return
            batch = await store.unstaged_chunks(migration_id, collection_id, BATCH_SIZE)
            if not batch:
                break
            ids = [chunk_id for chunk_id, _ in batch]
            vectors = await embedding.embed_texts(stand_in, [content for _, content in batch])
            await store.stage(migration_id, list(zip(ids, vectors, strict=True)))
            done += len(batch)
            await _progress(migration_id, done)

        await store.switch_to_staging(migration_id, collection_id, target)
        switched = True
        caught_up = await _catch_up(await _collection(collection_id))
        await _finish(migration_id, "done", None, caught_up=caught_up)
    except Exception as exc:
        logger.warning("embedder migration %s failed", migration_id, exc_info=True)
        # After the switch the collection already uses the target; what failed was only the
        # catch-up of late chunks. Reporting "failed" would suggest nothing changed.
        await _finish(
            migration_id,
            "done" if switched else "failed",
            (f"Nachbetten nach dem Umschalten: {exc}" if switched else str(exc))[:500],
        )
    finally:
        _cancelled.discard(migration_id)
        try:
            await store.drop_staging(migration_id)
        except Exception:
            logger.warning("could not drop staging of migration %s", migration_id, exc_info=True)


async def _catch_up(collection: Collection) -> int:
    """Embed the chunks that lost their vector in the switch (written after the last pass)."""
    store = get_vector_store()
    embedding = get_embedding_service()
    total = 0
    while True:
        batch = await store.chunks_needing_vectors(collection, BATCH_SIZE)
        if not batch:
            return total
        ids = [chunk_id for chunk_id, _ in batch]
        vectors = await embedding.embed_texts(collection, [content for _, content in batch])
        await store.upsert_vectors(collection, list(zip(ids, vectors, strict=True)))
        total += len(batch)


# --- persistence helpers --------------------------------------------------------------------------


def _masked(options: dict[str, Any]) -> dict[str, Any]:
    return {k: ("***" if k == "api_key" else v) for k, v in (options or {}).items()}


def _out(row: CollectionMigration) -> dict[str, Any]:
    return {
        "id": str(row.id),
        "collection_id": str(row.collection_id),
        "target": {
            "embedder_plugin": row.target_embedder_plugin,
            "embedder_options": _masked(row.target_embedder_options),
            "embedding_dim": row.target_embedding_dim,
        },
        "status": row.status,
        "total": row.total,
        "done": row.done,
        "caught_up": row.caught_up,
        "error": row.error,
        "created_at": row.created_at.isoformat() if row.created_at else None,
        "finished_at": row.finished_at.isoformat() if row.finished_at else None,
    }


async def _get(migration_id: uuid.UUID) -> dict[str, Any]:
    async with get_session_factory()() as session:
        row = await session.get(CollectionMigration, migration_id)
    if row is None:
        raise ApiError(404, "MIGRATION_NOT_FOUND", f"Migration {migration_id} not found")
    return _out(row)


async def _raw_target_options(migration_id: uuid.UUID) -> dict[str, Any]:
    async with get_session_factory()() as session:
        row = await session.get(CollectionMigration, migration_id)
    return dict(row.target_embedder_options or {}) if row is not None else {}


async def _running(collection_id: uuid.UUID) -> uuid.UUID | None:
    async with get_session_factory()() as session:
        return (
            await session.execute(
                select(CollectionMigration.id)
                .where(
                    CollectionMigration.collection_id == collection_id,
                    CollectionMigration.status == "running",
                )
                .limit(1)
            )
        ).scalar_one_or_none()


async def _progress(migration_id: uuid.UUID, done: int) -> None:
    async with get_session_factory()() as session:
        row = await session.get(CollectionMigration, migration_id)
        if row is not None:
            row.done = done
            row.total = max(row.total, done)
            await session.commit()


async def _finish(
    migration_id: uuid.UUID, status: str, error: str | None, caught_up: int = 0
) -> None:
    collection_name: str | None = None
    async with get_session_factory()() as session:
        row = await session.get(CollectionMigration, migration_id)
        if row is not None:
            row.status = status
            row.error = error
            row.caught_up = caught_up
            row.finished_at = datetime.now(UTC)
            collection = await session.get(Collection, row.collection_id)
            collection_name = collection.name if collection else None
            await session.commit()

    if status != "failed":
        return
    # `migration.failed` (K4). All exits go through this one place, so the alarm sits
    # here and not in the individual `except` branches. A failed migration is a
    # state nobody notices by themselves: The collection keeps searching with the **old**
    # embedder and returns hits — just not those the new one would have found.
    try:
        from app.autonomy.events import EVENT_MIGRATION_FAILED, emit_event

        await emit_event(
            EVENT_MIGRATION_FAILED,
            {
                "collection": collection_name,
                "migration_id": str(migration_id),
                "error": (error or "")[:500],
            },
        )
    except Exception:  # pragma: no cover - an alert must not fail the completion
        logger.warning("failed to emit migration.failed", exc_info=True)


async def _settle_orphans(collection_id: uuid.UUID) -> None:
    """A ``running`` row without a task belongs to a process that ended. Settle it honestly:
    switched already ⇒ done (only the catch-up is missing); otherwise interrupted."""
    async with get_session_factory()() as session:
        orphans = (
            (
                await session.execute(
                    select(CollectionMigration).where(
                        CollectionMigration.collection_id == collection_id,
                        CollectionMigration.status == "running",
                    )
                )
            )
            .scalars()
            .all()
        )
        orphans = [row for row in orphans if row.id not in _tasks]
        if not orphans:
            return
        collection = await session.get(Collection, collection_id)
        current = collection_fingerprint(collection) if collection is not None else None
        for row in orphans:
            target = embedder_fingerprint(
                row.target_embedder_plugin, row.target_embedder_options, row.target_embedding_dim
            )
            if target == current:
                row.status = "done"
                row.error = (
                    "Der Core wurde nach dem Umschalten beendet — Abschnitte, die währenddessen "
                    "entstanden, bettet ein Umzug auf dieselbe Konfiguration nach."
                )
            else:
                row.status = "interrupted"
                row.error = "Der Core wurde während des Umzugs beendet — umgeschaltet wurde nichts."
            row.finished_at = datetime.now(UTC)
        await session.commit()
    for row in orphans:
        await get_vector_store().drop_staging(row.id)


__all__ = [
    "TRANSPORT_OPTION_KEYS",
    "assert_embedder_change_allowed",
    "assert_no_running_migration",
    "cancel_migration",
    "embedder_overview",
    "is_semantic",
    "list_migrations",
    "preview_migration",
    "probe_embedder",
    "start_migration",
]
