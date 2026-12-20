"""Finding notes (K4): three signals, fetched separately and fused.

Retrieval answers questions; this answers "where did I write that down?". The difference matters,
because the two fail in opposite ways:

* **Vector search alone loses exact tokens.** A file number like "AZ-2026-4711" is semantically
  featureless — the embedding of the query looks like the embedding of every other reference.
* **Full text alone loses German compounds.** PostgreSQL's `german` configuration stems
  ("Rechnungen" → "Rechnung") but does not split compounds, so searching "Rechnung" does not find
  "Rechnungsnummer" (measured in V6). In German that is the everyday case, not an edge case.
* **Trigram similarity covers exactly that gap** (0,47 for the pair above) and tolerates typos,
  but on its own it happily matches noise.

So all three are fetched *independently* and then fused — not filtered through one another. A note
that only one signal knows about still surfaces; a note all three agree on wins.

The fusion is a **weighted sum**, deliberately continuing `rerank.py` rather than introducing a
second ranking scheme next to it: it stays decisive and explainable on the small result sets a
search produces, and every score in a response can be traced back to its signals.

PostgreSQL carries the first two signals in SQL (generated `tsvector` column + `pg_trgm`, migration
0028). SQLite — the test and small-install dialect — has neither; `_lexical_sqlite` is an honest
substitute so the endpoint behaves everywhere, not an equivalent implementation.
"""

import re
import uuid
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from typing import Any, Literal

from sqlalchemy import select, text

from app.core.errors import ApiError
from app.db.database import get_engine, get_session_factory
from app.db.models import Document
from app.db.settings_service import get_settings_service
from app.knowledge.acl import current_principal, scope_allows
from app.knowledge.embeddings import get_embedding_service
from app.knowledge.retriever import get_collection_by_name, property_matches
from app.knowledge.vector_store import get_vector_store

#: How much each signal contributes to the fused score. Full text leads because a stemmed match in
#: a weighted `tsvector` is the most precise evidence we have; the vector follows because it is the
#: only signal that understands meaning; trigram is the smallest because it is also the noisiest —
#: it exists to rescue compounds and typos, not to rank.
SIGNAL_WEIGHTS: dict[str, float] = {"fulltext": 0.45, "vector": 0.35, "trigram": 0.20}

#: Below this, a trigram match is coincidence rather than similarity (V6 measured 0,47 for the
#: compound case this signal exists for).
TRIGRAM_FLOOR = 0.25

#: How strong a signal must be to put a note into the results **on its own**. Weaker scores still
#: count towards ranking — they just may not introduce a candidate.
#:
#: This is where search parts ways with retrieval. Retrieval answers a question and *wants* the
#: semantically adjacent document; search answers "where did I write that down?", and a note that
#: contains none of the typed words but is vaguely related is noise — with a weak embedder it is
#: every note in the collection. So the vector has to be genuinely close to stand alone, while both
#: lexical signals may introduce freely: they already match only on real term evidence (a `tsquery`
#: hit, or a trigram similarity past `TRIGRAM_FLOOR`).
#:
#: The vector entry is only the default: how close is "close" depends entirely on the embedder, so
#: it is a setting (`note_search_vector_floor`, ADR-003). Measured against the shipped
#: `hash_embedder`, two unrelated German notes still score ~0,79 — an installation running a
#: placeholder embedder has to raise it, one with a real model should not need to.
DEFAULT_VECTOR_FLOOR = 0.75
INTRODUCTION_FLOOR: dict[str, float] = {"fulltext": 0.0, "trigram": 0.0, "vector": 0.75}

_WORD_RE = re.compile(r"\w+", re.UNICODE)
_SNIPPET_RADIUS = 90
_SAFE_IDENTIFIER = re.compile(r"[A-Za-z_][A-Za-z0-9_$]*")


@dataclass(frozen=True)
class NoteMatch:
    """One found note, with the evidence that found it."""

    document_id: uuid.UUID
    score: float
    signals: dict[str, float] = field(default_factory=dict)


def fuse(
    signals: Mapping[str, Mapping[uuid.UUID, float]],
    floors: Mapping[str, float] | None = None,
) -> list[NoteMatch]:
    """Merge per-signal scores (each in [0, 1]) into one ranking — pure and deterministic.

    A missing signal counts as 0 rather than being renormalised away: a note that only full text
    knows about should rank below one that full text *and* the vector agree on, which is exactly
    what the plain weighted sum expresses. Ties break on the document id so the order is stable
    across calls.

    A note survives only if **some** signal reached its introduction floor; weaker scores are kept
    as ranking evidence for notes that another signal already found. Without that rule a weak
    embedder floods every search with the whole collection. `floors` overrides
    `INTRODUCTION_FLOOR` (the caller reads the vector floor from the settings)."""
    limits = floors if floors is not None else INTRODUCTION_FLOOR
    scores: dict[uuid.UUID, dict[str, float]] = {}
    introduced: set[uuid.UUID] = set()
    for name, per_document in signals.items():
        weight = SIGNAL_WEIGHTS.get(name, 0.0)
        if not weight:
            continue
        for document_id, raw in per_document.items():
            clamped = min(max(raw, 0.0), 1.0)
            if clamped > 0.0:
                scores.setdefault(document_id, {})[name] = clamped
                if clamped >= limits.get(name, 0.0):
                    introduced.add(document_id)

    matches = [
        NoteMatch(
            document_id=document_id,
            score=sum(SIGNAL_WEIGHTS[name] * value for name, value in found.items()),
            signals=dict(found),
        )
        for document_id, found in scores.items()
        if document_id in introduced
    ]
    matches.sort(key=lambda match: (-match.score, str(match.document_id)))
    return matches


_MD_PATTERNS: list[tuple[re.Pattern[str], str]] = [
    (re.compile(r"!\[\[[^\]]*\]\]"), ""),  # embedded attachments
    (re.compile(r"\[\[([^\]|#]+)(?:#[^\]|]*)?\|([^\]]+)\]\]"), r"\2"),  # [[target|text]]
    (re.compile(r"\[\[([^\]|#]+)(?:#[^\]]*)?\]\]"), r"\1"),  # [[target]]
    (re.compile(r"!?\[([^\]]*)\]\([^)]*\)"), r"\1"),  # [text](address), images
    (re.compile(r"^\s{0,3}(?:#{1,6}|>|[-*+]|\d+\.)\s+", re.MULTILINE), ""),  # heading, quote, list
    (re.compile(r"`{1,3}|\*{1,3}|_{2,3}|~~"), ""),  # emphasis and code characters
    (re.compile(r"\s+"), " "),
]


def plain_text(body_md: str) -> str:
    """Markdown → readable running text for a match (pure). The search list showed `**` and
    `[[…]]` literally — a match should be read, not deciphered (ADR-044)."""
    text = body_md or ""
    for pattern, replacement in _MD_PATTERNS:
        text = pattern.sub(replacement, text)
    return text.strip()


def query_terms(query: str) -> list[str]:
    """The terms of a query, as an interface marks them in the match (pure)."""
    return list(dict.fromkeys(term.lower() for term in _WORD_RE.findall(query) if len(term) > 1))


#: Signals that **explain** a hit — in the order in which a human reads them.
MATCH_ORDER = ("fulltext", "trigram", "vector")


def matched_by(signals: dict[str, float], vector_floor: float) -> list[str]:
    """Which signals carry the hit (pure): wording and word parts as soon as they are there, the
    meaning only from the threshold at which it could introduce on its own — below that it is noise
    with a
    weak embedder and would call every hit “also by meaning”."""
    out = [name for name in ("fulltext", "trigram") if signals.get(name, 0.0) > 0.0]
    if signals.get("vector", 0.0) >= vector_floor:
        out.append("vector")
    return [name for name in MATCH_ORDER if name in out]


def snippet_for(body_md: str, query: str) -> str:
    """A few words around the first query term — so a result list shows *why* it matched.

    Deliberately plain Python instead of `ts_headline`: it works on both dialects, needs no second
    round trip, and a snippet is presentation, not evidence. Markdown is turned into running text
    beforehand."""
    terms = set(query_terms(query))
    body = plain_text(body_md)
    if not body:
        return ""
    lowered = body.lower()
    position = min(
        (lowered.find(term) for term in terms if lowered.find(term) >= 0),
        default=-1,
    )
    if position < 0:
        return body[: _SNIPPET_RADIUS * 2].strip()
    start = max(position - _SNIPPET_RADIUS, 0)
    end = min(position + _SNIPPET_RADIUS, len(body))
    return ("…" if start > 0 else "") + body[start:end].strip() + ("…" if end < len(body) else "")


def _lexical_sqlite(query: str, documents: Sequence[Document]) -> dict[uuid.UUID, float]:
    """Substitute for full text + trigram where the database has neither.

    Substring containment over title and body: it finds compounds (that is the point) but has no
    stemming, no weighting and no index. Good enough for tests and a handful of notes, and named so
    that nobody mistakes it for the real thing."""
    terms = [term.lower() for term in _WORD_RE.findall(query) if len(term) > 1]
    if not terms:
        return {}
    found: dict[uuid.UUID, float] = {}
    for document in documents:
        title = (document.title or "").lower()
        body = (document.body_md or "").lower()
        hits = sum(1 for term in terms if term in title or term in body)
        if hits:
            in_title = any(term in title for term in terms)
            found[document.id] = min(hits / len(terms) * (1.0 if in_title else 0.8), 1.0)
    return found


async def _fulltext_postgres(collection_id: uuid.UUID, query: str) -> dict[uuid.UUID, float]:
    """`ts_rank_cd` over the generated, weighted `tsvector` (migration 0028).

    `websearch_to_tsquery` parses what people actually type (quoted phrases, `or`, `-word`) instead
    of failing on syntax. The rank is unbounded, so it is squashed into [0, 1] monotonically —
    only the order matters, and the fusion needs comparable magnitudes."""
    async with get_session_factory()() as session:
        rows = await session.execute(
            text(
                "SELECT d.id, ts_rank_cd(d.search_tsv, q) AS rank "
                "FROM documents d, websearch_to_tsquery('german'::regconfig, :query) AS q "
                "WHERE d.collection_id = :collection_id AND d.search_tsv @@ q "
                "ORDER BY rank DESC LIMIT 200"
            ),
            {"query": query, "collection_id": collection_id},
        )
        return {row.id: float(row.rank) / (float(row.rank) + 1.0) for row in rows}


_trgm_schema: str | None | Literal[False] = False  # False = not looked up yet


async def trigram_schema() -> str | None:
    """Schema in which `pg_trgm` lives — or `None` if the extension is missing.

    Not cosmetic: The application pins its `search_path` to the table schema (`core`),
    while `pg_trgm` lives in `public` in grown installations. Unqualified, neither
    `similarity()` nor the operator `%>` would be visible there. Looked up once per process — an
    extension does not move during operation."""
    global _trgm_schema
    if _trgm_schema is False:
        async with get_session_factory()() as session:
            row = await session.execute(
                text(
                    "SELECT n.nspname FROM pg_extension e "
                    "JOIN pg_namespace n ON n.oid = e.extnamespace WHERE e.extname = 'pg_trgm'"
                )
            )
            found = row.scalar_one_or_none()
        # The name is inserted into SQL. It comes from the system catalog, not from a
        # caller — but an identifier that needed quotes would silently produce
        # wrong SQL here. Better without trigram than with a hacked-together identifier.
        _trgm_schema = str(found) if found and _SAFE_IDENTIFIER.fullmatch(str(found)) else None
    return _trgm_schema


def reset_trigram_schema_cache() -> None:
    """For tests that switch the database under the process."""
    global _trgm_schema
    _trgm_schema = False


async def _trigram_postgres(collection_id: uuid.UUID, query: str) -> dict[uuid.UUID, float]:
    """Similarity of the query to the title, and of the query *inside* the body.

    `word_similarity` compares the query against the closest word in the text — that is what finds
    "Rechnungsnummer" for "Rechnung"; plain `similarity` over a long body would drown in length.
    The `%>` operator (not a plain comparison) is what lets the trigram index do the work."""
    schema = await trigram_schema()
    if schema is None:
        return {}  # without pg_trgm it stays with full text + vector
    async with get_session_factory()() as session:
        rows = await session.execute(
            text(
                "SELECT d.id, GREATEST("
                f"  {schema}.similarity(d.title, :query),"
                f"  {schema}.word_similarity(:query, coalesce(d.body_md, ''))"
                ") AS sim "
                "FROM documents d WHERE d.collection_id = :collection_id "
                f"AND (d.title OPERATOR({schema}.%>) :query "
                f"     OR coalesce(d.body_md, '') OPERATOR({schema}.%>) :query) "
                "ORDER BY sim DESC LIMIT 200"
            ),
            {"query": query, "collection_id": collection_id},
        )
        return {row.id: float(row.sim) for row in rows if float(row.sim) >= TRIGRAM_FLOOR}


async def _vector_signal(collection: Any, query: str, limit: int) -> dict[str, float]:
    """Best chunk similarity per note, keyed by document URI (what a hit carries).

    The distance ceiling is not decoration: without it every note in the collection comes back with
    some residual similarity, and a search that returns everything for every query is worse than
    none. It reuses `retriever_max_distance` — the operator has already decided there what counts
    as "related" in this installation, and search should not disagree with retrieval about it.

    Failures are swallowed on purpose: no embedder configured, no API key, an empty collection —
    none of that should turn a search into an error page. The other two signals still answer."""
    max_distance = get_settings_service().get_float("retriever_max_distance", 0.8)
    try:
        query_vector = await get_embedding_service().embed_query(collection, query)
        hits = await get_vector_store().search(collection, query_vector, limit, max_distance)
    except Exception:  # noqa: BLE001 — a missing embedder must not break lexical search
        return {}
    best: dict[str, float] = {}
    for hit in hits:
        similarity = 1.0 - min(max(hit.distance, 0.0), 2.0) / 2.0
        if similarity > best.get(hit.uri, 0.0):
            best[hit.uri] = similarity
    return best


async def search_notes(
    collection_name: str | Sequence[str],
    query: str,
    folder: str | None = None,
    tag: str | None = None,
    limit: int = 20,
    properties: dict[str, str] | None = None,
) -> list[dict[str, Any]]:
    """Like `_search_notes`, plus: A search without a single hit goes onto the gap list
    (Knowledge expansion M3b, ADR-059) — per named area, only without a folder, tag or
    property filter (a narrowed empty search says nothing about the data)."""
    results = await _search_notes(collection_name, query, folder, tag, limit, properties)
    if not results and folder is None and tag is None and not properties and query.strip():
        from app.knowledge.signals import record_empty_search

        names = [collection_name] if isinstance(collection_name, str) else list(collection_name)
        for name in [n for n in names if n]:
            collection = await get_collection_by_name(name)
            await record_empty_search(collection.id, query)
    return results


async def _search_notes(
    collection_name: str | Sequence[str],
    query: str,
    folder: str | None = None,
    tag: str | None = None,
    limit: int = 20,
    properties: dict[str, str] | None = None,
) -> list[dict[str, Any]]:
    """Notes matching `query`, best first — full text + trigram + vector, fused.

    `properties` narrows to notes with these properties (K11) — so the
    user assistant first finds the knowledge attached to its app (Knowledge expansion M4, ADR-063).

    **Several areas are allowed** (K13): Knowledge does not end at the collection boundary, only the
    signals do. Every collection brings its own embedder and its own vector dimension
    with it, so each area is searched and afterwards merged via the **common** value —
    the fusion weights are the same, which makes the values comparable. Every hit names
    its area; without that, a cross-area list would not be readable.

    Visibility is enforced here like everywhere else (ADR-018): a result list must not reveal that
    someone else's private note exists, and a snippet would leak its content outright."""
    if not isinstance(collection_name, str):
        names = [name for name in collection_name if name]
        if not names:
            raise ApiError(400, "COLLECTION_REQUIRED", "At least one collection is required")
        if len(names) > 1:
            merged: list[dict[str, Any]] = []
            for name in names:
                merged.extend(await _search_notes(name, query, folder, tag, limit, properties))
            merged.sort(key=lambda hit: hit["score"], reverse=True)
            return merged[:limit]
        collection_name = names[0]
    collection = await get_collection_by_name(collection_name)
    if not query.strip():
        return []

    async with get_session_factory()() as session:
        rows = (
            (
                await session.execute(
                    select(Document).where(
                        Document.collection_id == collection.id,
                        Document.body_md.isnot(None),  # notes, not ingested documents
                        Document.deleted_at.is_(None),  # the trash is not searchable
                    )
                )
            )
            .scalars()
            .all()
        )

    scope = current_principal.get()
    candidates = [row for row in rows if scope_allows(scope, row.acl)]
    if folder is not None:
        cleaned = folder.strip("/ ")
        # A folder filter means "this folder and everything below it" — that is what a tree implies.
        candidates = [
            row
            for row in candidates
            if (row.folder or "") == cleaned or (row.folder or "").startswith(f"{cleaned}/")
        ]
    if tag:
        candidates = [row for row in candidates if tag in (row.tags or [])]
    if properties:
        candidates = [row for row in candidates if property_matches(row.properties, properties)]
    if not candidates:
        return []

    visible = {row.id: row for row in candidates}
    by_uri = {row.uri: row.id for row in candidates}

    if get_engine().dialect.name == "postgresql":
        signals = {
            "fulltext": await _fulltext_postgres(collection.id, query),
            "trigram": await _trigram_postgres(collection.id, query),
        }
    else:
        signals = {"fulltext": _lexical_sqlite(query, candidates)}

    vector_by_uri = await _vector_signal(collection, query, limit * 4)
    signals["vector"] = {
        by_uri[uri]: score for uri, score in vector_by_uri.items() if uri in by_uri
    }
    # Signals are collected over the whole collection; only what the caller may see survives.
    signals = {
        name: {doc_id: score for doc_id, score in found.items() if doc_id in visible}
        for name, found in signals.items()
    }

    vector_floor = get_settings_service().get_float(
        "note_search_vector_floor", DEFAULT_VECTOR_FLOOR
    )
    floors = {**INTRODUCTION_FLOOR, "vector": vector_floor}
    terms = query_terms(query)
    results = []
    for match in fuse(signals, floors)[:limit]:
        document = visible[match.document_id]
        results.append(
            {
                "id": str(document.id),
                "title": document.title,
                "collection": collection.name,
                "folder": document.folder,
                "tags": document.tags or [],
                "owner": document.owner,
                "visibility": "private" if document.acl else "shared",
                "score": round(match.score, 4),
                "signals": {name: round(value, 4) for name, value in match.signals.items()},
                # For humans: which signals carry the hit, and which terms the
                # interface can mark in the match (ADR-044).
                "matched_by": matched_by(match.signals, vector_floor),
                "snippet": snippet_for(document.body_md or "", query),
                "terms": terms,
            }
        )
    return results
