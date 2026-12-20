"""Vector storage and similarity search (ADR-006).

PostgreSQL: vectors live in runtime-managed per-dimension partition
tables `chunk_vectors_<dim>` (pgvector, HNSW, cosine); chunk content and
metadata stay in the relational `chunks` table.

SQLite (tests): embeddings are stored in `chunks.embedding` (JSON) and
searched brute-force in Python. Both paths share this interface.
"""

import logging
import math
import re
import uuid
from collections.abc import Sequence
from dataclasses import dataclass, field
from typing import Any

from sqlalchemy import delete, select, text, update

from app.db.database import get_engine, get_session_factory
from app.db.models import Chunk, Collection, Document
from app.knowledge.embedder_identity import STALE_SPACE, EmbedderTarget, collection_fingerprint
from app.knowledge.rules import ChunkDraft

logger = logging.getLogger(__name__)

_OVERSAMPLE = 3


@dataclass(frozen=True)
class SearchHit:
    content: str
    distance: float
    weight: float
    title: str
    uri: str
    meta: dict[str, Any] = field(default_factory=dict)
    #: The document the section comes from. Only with it can an interface jump from the
    #: location into the note — the `uri` alone is no way there (ADR-026).
    document_id: str | None = None

    @property
    def score(self) -> float:
        return (1.0 - self.distance) * self.weight


def _cosine_distance(a: list[float], b: list[float]) -> float:
    dot = sum(x * y for x, y in zip(a, b, strict=True))
    norm_a = math.sqrt(sum(x * x for x in a))
    norm_b = math.sqrt(sum(x * x for x in b))
    if norm_a == 0 or norm_b == 0:
        return 1.0
    return 1.0 - dot / (norm_a * norm_b)


def _vector_literal(vector: list[float]) -> str:
    return "[" + ",".join(repr(float(v)) for v in vector) + "]"


@dataclass(frozen=True)
class ChunkSyncPlan:
    """Which chunks of a re-saved document can keep their embedding, and which must be computed.

    ``reuse`` maps an incoming position to the existing chunk that already holds that exact text;
    ``embed`` lists the incoming positions whose text is new; ``drop`` lists existing chunks that
    no longer occur."""

    reuse: dict[int, int]
    embed: list[int]
    drop: list[int]

    @property
    def unchanged(self) -> int:
        return len(self.reuse)


def plan_chunk_sync(
    existing: Sequence[str], incoming: Sequence[str], reusable: Sequence[bool] | None = None
) -> ChunkSyncPlan:
    """Diff two chunk lists by content — pure, deterministic, duplicate-safe.

    Editing a note usually changes one or two chunks out of dozens (measured: 1–5 of 91). Embedding
    all of them again on every save is what makes autosave unaffordable, so unchanged text keeps
    its vector. Identical chunks appearing twice are matched one-to-one rather than collapsed.

    ``reusable`` marks the existing chunks whose vector came from the collection's **current**
    embedder (ADR-022). Any other chunk is re-embedded even if its text is unchanged: its vector
    lives in another space. Reusing it anyway is what left a switched collection with one of 2,555
    chunks in the new space after an edit (Spike Second Brain, V2)."""
    available: dict[str, list[int]] = {}
    stale: list[int] = []
    for index, content in enumerate(existing):
        if reusable is not None and not reusable[index]:
            stale.append(index)
            continue
        available.setdefault(content, []).append(index)

    reuse: dict[int, int] = {}
    embed: list[int] = []
    for position, content in enumerate(incoming):
        pool = available.get(content)
        if pool:
            reuse[position] = pool.pop(0)
        else:
            embed.append(position)
    drop = sorted([index for pool in available.values() for index in pool] + stale)
    return ChunkSyncPlan(reuse=reuse, embed=embed, drop=drop)


def _staging_table(migration_id: uuid.UUID) -> str:
    return f"chunk_vectors_mig_{migration_id.hex}"


def _checked_dim(dim: int) -> int:
    if not isinstance(dim, int) or dim <= 0 or dim > 16000:
        raise ValueError(f"invalid embedding dimension {dim!r}")
    return dim


class VectorStore:
    def __init__(self) -> None:
        self._partitions_ensured: set[int] = set()
        # SQLite (tests) has no vector tables; a migration stages its vectors here instead.
        self._sqlite_staging: dict[uuid.UUID, dict[uuid.UUID, list[float]]] = {}

    @property
    def _is_postgres(self) -> bool:
        return get_engine().dialect.name == "postgresql"

    async def _ensure_partition(self, dim: int) -> None:
        """Make sure ``chunk_vectors_<dim>`` and its indexes exist.

        The runtime role owns no structure (ADR-045): a plain ``CREATE TABLE IF NOT EXISTS`` fails
        even for an existing table, because PostgreSQL checks the schema's ``CREATE`` right first.
        So the common case — the table is there — is answered by a catalogue lookup, and only a
        genuinely new dimension goes through ``vektor_partition_sichern``, which runs as the
        schema owner (migration 0045, ADR-046)."""
        if dim in self._partitions_ensured:
            return
        table = f"chunk_vectors_{_checked_dim(dim)}"
        async with get_session_factory()() as session:
            present = (
                await session.execute(
                    text(
                        "SELECT to_regclass(:t) IS NOT NULL AND to_regclass(:hnsw) IS NOT NULL "
                        "AND to_regclass(:coll) IS NOT NULL"
                    ),
                    {"t": table, "hnsw": f"ix_{table}_hnsw", "coll": f"ix_{table}_collection"},
                )
            ).scalar()
            if not present:
                from app.db.settings_service import get_settings_service

                settings = get_settings_service()
                await session.execute(
                    text("SELECT vektor_partition_sichern(:dim, :m, :ef)"),
                    {
                        "dim": dim,
                        "m": settings.get_int("hnsw_m", 16),
                        "ef": settings.get_int("hnsw_ef_construction", 64),
                    },
                )
                await session.commit()
        self._partitions_ensured.add(dim)

    async def _insert_vectors(
        self,
        session: Any,
        collection: Collection,
        rows: Sequence[Chunk],
        vectors: Sequence[list[float]],
    ) -> None:
        """Write the vectors of freshly added chunk rows **in the caller's transaction**.

        Chunk rows and their vectors used to be committed separately. When the second step failed,
        the rows stayed without a vector — and the next save took them for unchanged text and never
        embedded them again. One transaction makes that state impossible."""
        await session.flush()  # the vector rows reference the chunk rows
        table = f"chunk_vectors_{collection.embedding_dim}"
        await session.execute(
            text(
                f"INSERT INTO {table} (chunk_id, collection_id, embedding) "
                "VALUES (:chunk_id, :collection_id, CAST(:embedding AS vector))"
            ),
            [
                {
                    "chunk_id": row.id,
                    "collection_id": collection.id,
                    "embedding": _vector_literal(vector),
                }
                for row, vector in zip(rows, vectors, strict=True)
            ],
        )

    async def chunk_ids_without_vector(
        self, collection: Collection, document_id: uuid.UUID
    ) -> set[uuid.UUID]:
        """Chunks of a document that have no vector — left behind by a failed save before the
        write became one transaction. Such a chunk must be embedded again even if its text is
        unchanged, or it stays invisible to retrieval for good."""
        async with get_session_factory()() as session:
            if not self._is_postgres:
                # Filtered in Python: the JSON column knows SQL NULL and JSON null.
                rows = await session.execute(
                    select(Chunk.id, Chunk.embedding).where(Chunk.document_id == document_id)
                )
                return {row[0] for row in rows.all() if row[1] is None}
        await self._ensure_partition(collection.embedding_dim)
        table = f"chunk_vectors_{collection.embedding_dim}"
        async with get_session_factory()() as session:
            rows = await session.execute(
                text(
                    f"SELECT c.id FROM chunks c LEFT JOIN {table} v ON v.chunk_id = c.id "
                    "WHERE c.document_id = :document_id AND v.chunk_id IS NULL"
                ),
                {"document_id": document_id},
            )
            return {row[0] for row in rows.all()}

    async def add_chunks(
        self,
        collection: Collection,
        document_id: uuid.UUID,
        drafts: list[ChunkDraft],
        vectors: list[list[float]],
    ) -> int:
        if len(drafts) != len(vectors):
            raise ValueError("drafts and vectors must have the same length")
        if not drafts:
            return 0
        postgres = self._is_postgres
        space = collection_fingerprint(collection)
        rows = [
            Chunk(
                id=uuid.uuid4(),
                document_id=document_id,
                collection_id=collection.id,
                content=draft.content,
                meta=draft.meta,
                weight=draft.weight,
                embedding=None if postgres else vector,
                embedding_space=space,
            )
            for draft, vector in zip(drafts, vectors, strict=True)
        ]
        if postgres:
            await self._ensure_partition(collection.embedding_dim)
        async with get_session_factory()() as session:
            session.add_all(rows)
            if postgres:
                await self._insert_vectors(session, collection, rows, vectors)
            await session.commit()
        return len(rows)

    async def document_chunks_ordered(
        self, document_id: uuid.UUID
    ) -> list[tuple[uuid.UUID, str, str | None]]:
        """(id, content, embedding space) of a document's chunks in text order — the input for a
        sync diff. The space decides whether a chunk's vector may be reused (ADR-022)."""
        async with get_session_factory()() as session:
            rows = (
                await session.execute(
                    select(Chunk.id, Chunk.content, Chunk.embedding_space)
                    .where(Chunk.document_id == document_id)
                    .order_by(Chunk.position, Chunk.created_at)
                )
            ).all()
        return [(row[0], row[1], row[2]) for row in rows]

    async def apply_chunk_sync(
        self,
        collection: Collection,
        document_id: uuid.UUID,
        drafts: list[ChunkDraft],
        plan: ChunkSyncPlan,
        existing_ids: list[uuid.UUID],
        vectors: list[list[float]],
    ) -> int:
        """Carry out a :func:`plan_chunk_sync` result: keep reused rows (only their position and
        metadata may move), insert the newly embedded ones, delete what vanished.

        ``vectors`` holds one vector per entry of ``plan.embed``, in that order."""
        if len(plan.embed) != len(vectors):
            raise ValueError("embed positions and vectors must have the same length")
        postgres = self._is_postgres
        space = collection_fingerprint(collection)
        if postgres and plan.embed:
            await self._ensure_partition(collection.embedding_dim)

        async with get_session_factory()() as session:
            if plan.drop:
                doomed = [existing_ids[index] for index in plan.drop]
                await session.execute(delete(Chunk).where(Chunk.id.in_(doomed)))
            for position, existing_index in plan.reuse.items():
                draft = drafts[position]
                chunk = await session.get(Chunk, existing_ids[existing_index])
                if chunk is not None:
                    chunk.position = position
                    chunk.meta = draft.meta
                    chunk.weight = draft.weight
            new_rows = [
                Chunk(
                    id=uuid.uuid4(),
                    document_id=document_id,
                    collection_id=collection.id,
                    content=drafts[position].content,
                    meta=drafts[position].meta,
                    weight=drafts[position].weight,
                    position=position,
                    embedding=None if postgres else vector,
                    embedding_space=space,
                )
                for position, vector in zip(plan.embed, vectors, strict=True)
            ]
            session.add_all(new_rows)
            if postgres and new_rows:
                await self._insert_vectors(session, collection, new_rows, vectors)
            await session.commit()
        return len(drafts)

    # --- Embedder migration (ADR-022): build the new vectors aside, then switch at once ---------

    async def create_staging(self, migration_id: uuid.UUID, dim: int) -> None:
        """A place for a migration's new vectors, apart from the ones retrieval is using."""
        if not self._is_postgres:
            self._sqlite_staging[migration_id] = {}
            return
        # Structure is only created by the owner role (ADR-046) — the runtime calls its function.
        async with get_session_factory()() as session:
            await session.execute(
                text("SELECT vektor_ablage_anlegen(:name, :dim)"),
                {"name": _staging_table(migration_id), "dim": _checked_dim(dim)},
            )
            await session.commit()

    async def stage(
        self, migration_id: uuid.UUID, rows: list[tuple[uuid.UUID, list[float]]]
    ) -> None:
        if not rows:
            return
        if not self._is_postgres:
            self._sqlite_staging.setdefault(migration_id, {}).update(dict(rows))
            return
        table = _staging_table(migration_id)
        async with get_session_factory()() as session:
            await session.execute(
                text(
                    f"INSERT INTO {table} (chunk_id, embedding) "
                    "VALUES (:chunk_id, CAST(:embedding AS vector)) "
                    "ON CONFLICT (chunk_id) DO UPDATE SET embedding = EXCLUDED.embedding"
                ),
                [
                    {"chunk_id": chunk_id, "embedding": _vector_literal(vector)}
                    for chunk_id, vector in rows
                ],
            )
            await session.commit()

    async def unstaged_chunks(
        self, migration_id: uuid.UUID, collection_id: uuid.UUID, limit: int
    ) -> list[tuple[uuid.UUID, str]]:
        """Chunks of the collection that have no staged vector yet — including those written while
        the migration runs. Asking again until this is empty is what makes the run catch them."""
        if not self._is_postgres:
            staged = self._sqlite_staging.get(migration_id, {})
            async with get_session_factory()() as session:
                rows = (
                    await session.execute(
                        select(Chunk.id, Chunk.content)
                        .where(Chunk.collection_id == collection_id)
                        .order_by(Chunk.id)
                    )
                ).all()
            return [(row[0], row[1]) for row in rows if row[0] not in staged][:limit]
        table = _staging_table(migration_id)
        async with get_session_factory()() as session:
            result = await session.execute(
                text(
                    "SELECT c.id, c.content FROM chunks c WHERE c.collection_id = :collection_id "
                    f"AND NOT EXISTS (SELECT 1 FROM {table} s WHERE s.chunk_id = c.id) "
                    "ORDER BY c.id LIMIT :limit"
                ),
                {"collection_id": collection_id, "limit": limit},
            )
            return [(row[0], row[1]) for row in result.all()]

    async def switch_to_staging(
        self, migration_id: uuid.UUID, collection_id: uuid.UUID, target: EmbedderTarget
    ) -> int:
        """Swap the collection onto the staged vectors — vectors, chunk spaces and the collection's
        embedder in **one** transaction, so retrieval never sees a mixture of two spaces.

        A chunk written after the last staging pass has no staged vector. It loses its old one and
        is marked stale; the caller embeds it right after (``chunks_needing_vectors``). Returns how
        many were marked."""
        postgres = self._is_postgres
        if postgres:
            await self._ensure_partition(target.dim)
        fingerprint = target.fingerprint
        async with get_session_factory()() as session:
            collection = await session.get(Collection, collection_id)
            if collection is None:
                raise ValueError(f"collection {collection_id} vanished during the migration")
            if postgres:
                staging = _staging_table(migration_id)
                params = {"collection_id": collection_id}
                old_table = f"chunk_vectors_{collection.embedding_dim}"
                new_table = f"chunk_vectors_{target.dim}"
                # The old space goes entirely: in its own table when the dimension changes, in the
                # shared one when it does not — those rows are exactly the ones being replaced.
                for table in {old_table, new_table}:
                    await session.execute(
                        text(f"DELETE FROM {table} WHERE collection_id = :collection_id"), params
                    )
                await session.execute(
                    text(
                        f"INSERT INTO {new_table} (chunk_id, collection_id, embedding) "
                        f"SELECT s.chunk_id, :collection_id, s.embedding FROM {staging} s "
                        "JOIN chunks c ON c.id = s.chunk_id WHERE c.collection_id = :collection_id"
                    ),
                    params,
                )
                await session.execute(
                    text(
                        "UPDATE chunks SET embedding_space = CASE WHEN id IN "
                        f"(SELECT chunk_id FROM {staging}) THEN :fingerprint ELSE :stale END "
                        "WHERE collection_id = :collection_id"
                    ),
                    {**params, "fingerprint": fingerprint, "stale": STALE_SPACE},
                )
                stale = (
                    await session.execute(
                        text(
                            "SELECT count(*) FROM chunks WHERE collection_id = :collection_id "
                            "AND embedding_space = :stale"
                        ),
                        {**params, "stale": STALE_SPACE},
                    )
                ).scalar_one()
            else:
                staged = self._sqlite_staging.get(migration_id, {})
                query = select(Chunk).where(Chunk.collection_id == collection_id)
                chunks = (await session.execute(query)).scalars().all()
                stale = 0
                for chunk in chunks:
                    vector = staged.get(chunk.id)
                    if vector is None:
                        chunk.embedding = None
                        chunk.embedding_space = STALE_SPACE
                        stale += 1
                    else:
                        chunk.embedding = vector
                        chunk.embedding_space = fingerprint
            collection.embedder_plugin = target.plugin
            collection.embedder_options = dict(target.options)
            collection.embedding_dim = target.dim
            await session.commit()
        return int(stale)

    async def drop_staging(self, migration_id: uuid.UUID) -> None:
        if not self._is_postgres:
            self._sqlite_staging.pop(migration_id, None)
            return
        async with get_session_factory()() as session:
            await session.execute(
                text("SELECT vektor_ablage_entfernen(:name)"),
                {"name": _staging_table(migration_id)},
            )
            await session.commit()

    async def chunks_needing_vectors(
        self, collection: Collection, limit: int
    ) -> list[tuple[uuid.UUID, str]]:
        """Chunks whose vector is known to come from another embedder (or is missing after a
        switch). Legacy chunks (no space recorded) count as current — see ``reusable_positions``."""
        fingerprint = collection_fingerprint(collection)
        async with get_session_factory()() as session:
            rows = (
                await session.execute(
                    select(Chunk.id, Chunk.content)
                    .where(
                        Chunk.collection_id == collection.id,
                        Chunk.embedding_space.is_not(None),
                        Chunk.embedding_space != fingerprint,
                    )
                    .order_by(Chunk.id)
                    .limit(limit)
                )
            ).all()
        return [(row[0], row[1]) for row in rows]

    async def upsert_vectors(
        self, collection: Collection, rows: list[tuple[uuid.UUID, list[float]]]
    ) -> None:
        """Give existing chunks a vector from the collection's current embedder."""
        if not rows:
            return
        fingerprint = collection_fingerprint(collection)
        ids = [chunk_id for chunk_id, _ in rows]
        if not self._is_postgres:
            async with get_session_factory()() as session:
                for chunk_id, vector in rows:
                    chunk = await session.get(Chunk, chunk_id)
                    if chunk is not None:
                        chunk.embedding = vector
                        chunk.embedding_space = fingerprint
                await session.commit()
            return
        await self._ensure_partition(collection.embedding_dim)
        table = f"chunk_vectors_{collection.embedding_dim}"
        async with get_session_factory()() as session:
            await session.execute(
                text(
                    f"INSERT INTO {table} (chunk_id, collection_id, embedding) "
                    "VALUES (:chunk_id, :collection_id, CAST(:embedding AS vector)) "
                    "ON CONFLICT (chunk_id) DO UPDATE SET embedding = EXCLUDED.embedding, "
                    "collection_id = EXCLUDED.collection_id"
                ),
                [
                    {
                        "chunk_id": chunk_id,
                        "collection_id": collection.id,
                        "embedding": _vector_literal(vector),
                    }
                    for chunk_id, vector in rows
                ],
            )
            await session.execute(
                update(Chunk).where(Chunk.id.in_(ids)).values(embedding_space=fingerprint)
            )
            await session.commit()

    async def delete_document_chunks(self, document_id: uuid.UUID) -> None:
        # Partition rows cascade via the chunk_id foreign key on PostgreSQL.
        async with get_session_factory()() as session:
            await session.execute(delete(Chunk).where(Chunk.document_id == document_id))
            await session.commit()

    async def search(
        self,
        collection: Collection,
        query_vector: list[float],
        top_k: int,
        max_distance: float,
    ) -> list[SearchHit]:
        if self._is_postgres:
            hits = await self._search_postgres(collection, query_vector, top_k * _OVERSAMPLE)
        else:
            hits = await self._search_sqlite(collection, query_vector, top_k * _OVERSAMPLE)
        hits = [hit for hit in hits if hit.distance <= max_distance]
        hits.sort(key=lambda hit: hit.score, reverse=True)
        return hits[:top_k]

    async def _search_postgres(
        self, collection: Collection, query_vector: list[float], limit: int
    ) -> list[SearchHit]:
        await self._ensure_partition(collection.embedding_dim)
        table = f"chunk_vectors_{collection.embedding_dim}"
        async with get_session_factory()() as session:
            rows = await session.execute(
                text(
                    "SELECT c.content, c.meta, c.weight, d.title, d.uri, d.id AS document_id, "
                    f"(v.embedding <=> CAST(:query AS vector)) AS distance FROM {table} v "
                    "JOIN chunks c ON c.id = v.chunk_id "
                    "JOIN documents d ON d.id = c.document_id "
                    "WHERE v.collection_id = :collection_id "
                    "ORDER BY v.embedding <=> CAST(:query AS vector) LIMIT :limit"
                ),
                {
                    "query": _vector_literal(query_vector),
                    "collection_id": collection.id,
                    "limit": limit,
                },
            )
            return [
                SearchHit(
                    content=row.content,
                    meta=row.meta or {},
                    weight=row.weight,
                    title=row.title,
                    uri=row.uri,
                    distance=float(row.distance),
                    document_id=str(row.document_id),
                )
                for row in rows
            ]

    async def similar_pairs(
        self, collection: Collection, chunk_ids: list[uuid.UUID], min_similarity: float
    ) -> list[tuple[uuid.UUID, uuid.UUID, float]]:
        """All pairs under `chunk_ids` whose cosine similarity is at least `min_similarity`
        — the prefilter of the content gardener (ADR-062).

        Pairwise and complete, not via a neighbor search: an HNSW index delivers the nearest
        k, and a real contradiction at position k+1 would be silently lost. The set is reduced
        beforehand to sections with comparable values (in spike V2 every fourth). On SQLite a
        **fallback path** in Python computes over the JSON column — same result, intended only for
        the tests."""
        if len(chunk_ids) < 2:
            return []
        max_distance = 1.0 - min_similarity
        if self._is_postgres:
            await self._ensure_partition(collection.embedding_dim)
            table = f"chunk_vectors_{collection.embedding_dim}"
            async with get_session_factory()() as session:
                rows = await session.execute(
                    text(
                        "SELECT a.chunk_id AS a, b.chunk_id AS b, "
                        "(a.embedding <=> b.embedding) AS distance "
                        f"FROM {table} a JOIN {table} b ON a.chunk_id < b.chunk_id "
                        "WHERE a.collection_id = :collection_id "
                        "AND b.collection_id = :collection_id "
                        "AND a.chunk_id = ANY(:ids) AND b.chunk_id = ANY(:ids) "
                        "AND (a.embedding <=> b.embedding) <= :max_distance"
                    ),
                    {
                        "collection_id": collection.id,
                        "ids": list(chunk_ids),
                        "max_distance": max_distance,
                    },
                )
                return [(row.a, row.b, 1.0 - float(row.distance)) for row in rows]
        async with get_session_factory()() as session:
            chunks = (
                (
                    await session.execute(
                        select(Chunk).where(
                            Chunk.collection_id == collection.id, Chunk.id.in_(chunk_ids)
                        )
                    )
                )
                .scalars()
                .all()
            )
        vectors = sorted(
            ((chunk.id, chunk.embedding) for chunk in chunks if chunk.embedding is not None),
            key=lambda item: str(item[0]),
        )
        pairs: list[tuple[uuid.UUID, uuid.UUID, float]] = []
        for i, (id_a, vec_a) in enumerate(vectors):
            for id_b, vec_b in vectors[i + 1 :]:
                distance = _cosine_distance(vec_a, vec_b)
                if distance <= max_distance:
                    pairs.append((id_a, id_b, 1.0 - distance))
        return pairs

    async def lexical_search(
        self, collection: Collection, query: str, query_vector: list[float], limit: int
    ) -> list[SearchHit]:
        """Sections that carry the **words** of the question — the second candidate channel of
        retrieval (ADR-043). Vector search alone did not find the note that was asked about on the
        instance: with a weakly separating embedder every section lies close to every other.

        Each hit nevertheless carries its real vector distance — the reranking combines both
        signals as with any other candidate."""
        terms = lexical_terms(query)
        if not terms or limit <= 0:
            return []
        if self._is_postgres:
            return await self._lexical_postgres(collection, terms, query_vector, limit)
        return await self._lexical_sqlite(collection, terms, query_vector, limit)

    async def _lexical_postgres(
        self, collection: Collection, terms: list[str], query_vector: list[float], limit: int
    ) -> list[SearchHit]:
        await self._ensure_partition(collection.embedding_dim)
        table = f"chunk_vectors_{collection.embedding_dim}"
        # OR instead of AND: a question in full sentences almost never carries all words in one
        # section.
        # The document's title counts too, and more heavily — it says what it is about.
        document = (
            "(setweight(to_tsvector('german', coalesce(d.title, '')), 'A') || "
            "to_tsvector('german', c.content))"
        )
        async with get_session_factory()() as session:
            rows = await session.execute(
                text(
                    "SELECT c.content, c.meta, c.weight, d.title, d.uri, d.id AS document_id, "
                    f"(v.embedding <=> CAST(:query AS vector)) AS distance, "
                    f"ts_rank_cd({document}, q) AS rank "
                    "FROM chunks c "
                    "JOIN documents d ON d.id = c.document_id "
                    f"JOIN {table} v ON v.chunk_id = c.id, "
                    "websearch_to_tsquery('german', :terms) q "
                    f"WHERE c.collection_id = :collection_id AND {document} @@ q "
                    "ORDER BY rank DESC LIMIT :limit"
                ),
                {
                    "query": _vector_literal(query_vector),
                    "terms": " or ".join(terms),
                    "collection_id": collection.id,
                    "limit": limit,
                },
            )
            return [
                SearchHit(
                    content=row.content,
                    meta=row.meta or {},
                    weight=row.weight,
                    title=row.title,
                    uri=row.uri,
                    distance=float(row.distance),
                    document_id=str(row.document_id),
                )
                for row in rows
            ]

    async def _lexical_sqlite(
        self, collection: Collection, terms: list[str], query_vector: list[float], limit: int
    ) -> list[SearchHit]:
        async with get_session_factory()() as session:
            rows = await session.execute(
                select(Chunk, Document)
                .join(Document, Document.id == Chunk.document_id)
                .where(Chunk.collection_id == collection.id)
            )
            scored = [
                (
                    lexical_overlap(terms, f"{document.title} {chunk.content}"),
                    SearchHit(
                        content=chunk.content,
                        meta=chunk.meta or {},
                        weight=chunk.weight,
                        title=document.title,
                        uri=document.uri,
                        distance=_cosine_distance(chunk.embedding, query_vector),
                        document_id=str(document.id),
                    ),
                )
                for chunk, document in rows.all()
                if chunk.embedding is not None
            ]
        scored = [pair for pair in scored if pair[0] > 0]
        scored.sort(key=lambda pair: -pair[0])
        return [hit for _, hit in scored[:limit]]

    async def _search_sqlite(
        self, collection: Collection, query_vector: list[float], limit: int
    ) -> list[SearchHit]:
        async with get_session_factory()() as session:
            rows = await session.execute(
                select(Chunk, Document)
                .join(Document, Document.id == Chunk.document_id)
                .where(Chunk.collection_id == collection.id)
            )
            hits = [
                SearchHit(
                    content=chunk.content,
                    meta=chunk.meta or {},
                    weight=chunk.weight,
                    title=document.title,
                    uri=document.uri,
                    distance=_cosine_distance(chunk.embedding, query_vector),
                    document_id=str(document.id),
                )
                for chunk, document in rows.all()
                if chunk.embedding is not None
            ]
        hits.sort(key=lambda hit: hit.distance)
        return hits[:limit]


_LEX_WORD = re.compile(r"\w+", re.UNICODE)
_UMLAUTE = str.maketrans({"ä": "ae", "ö": "oe", "ü": "ue", "ß": "ss"})


#: Maximum number of terms in the lexical channel. A question rarely carries more than twenty
#: words; whoever hands in a whole document (the reference suggestions did it with every note,
#: the gateway does it with every inserted file) otherwise gets an OR query over a thousand
#: terms that Postgres re-checks for every section — measured 22 s at 1021 terms, 0.2 s
#: at 178 (ADR-066).
LEXICAL_MAX_TERMS = 64


def lexical_terms(query: str) -> list[str]:
    """The words of a question that can carry a lexical search: from three characters, without
    duplicates,
    in the order of the question, at most `LEXICAL_MAX_TERMS` (pure). Stop words are removed on
    PostgreSQL by the `german` configuration itself; on SQLite they only cost a little accuracy."""
    seen: dict[str, None] = {}
    for word in _LEX_WORD.findall(query.lower()):
        if len(word) >= 3 and not word.isdigit():
            seen.setdefault(word, None)
            if len(seen) >= LEXICAL_MAX_TERMS:
                break
    return list(seen)


def lexical_overlap(terms: list[str], text: str) -> float:
    """Share of the terms that occur in the text — umlauts normalized, from five characters also as
    a word start ("Zielgruppe" matches "Zielgruppen"). Pure; fallback path for SQLite."""
    if not terms:
        return 0.0
    words = {w.translate(_UMLAUTE) for w in _LEX_WORD.findall(text.lower())}
    hits = 0
    for term in terms:
        t = term.translate(_UMLAUTE)
        if t in words or (len(t) >= 5 and any(w.startswith(t) for w in words)):
            hits += 1
    return hits / len(terms)


_store: VectorStore | None = None


def get_vector_store() -> VectorStore:
    global _store
    if _store is None:
        _store = VectorStore()
    return _store


def reset_vector_store() -> None:
    global _store
    _store = None
