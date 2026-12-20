"""Retrieval: query embedding → vector search → formatted context with
deduplicated sources."""

import uuid
from dataclasses import dataclass, field, replace
from datetime import UTC, datetime, timedelta
from typing import Any

from sqlalchemy import or_, select

from app.core.errors import ApiError
from app.db.database import get_session_factory
from app.db.models import Chunk, Collection, Document, DocumentLink
from app.db.settings_service import get_settings_service
from app.knowledge.acl import AclScope, current_principal, enforces, scope_allows
from app.knowledge.embeddings import get_embedding_service
from app.knowledge.rerank import match_scores, rerank_hits
from app.knowledge.vector_store import SearchHit, get_vector_store
from app.tracing import span


@dataclass
class RetrievalResult:
    context: str = ""
    sources: list[dict[str, Any]] = field(default_factory=list)
    hits: list[SearchHit] = field(default_factory=list)


async def get_collection_by_name(name: str) -> Collection:
    async with get_session_factory()() as session:
        collection = (
            await session.execute(
                select(Collection).where(Collection.name == name, Collection.active)
            )
        ).scalar_one_or_none()
    if collection is None:
        raise ApiError(404, "COLLECTION_NOT_FOUND", f"Unknown collection '{name}'")
    return collection


def _heading_of(hit: SearchHit) -> str:
    """The passage a chunk came from, as authored notes record it (K7). Empty for anything that
    was chunked without structure — ingested PDFs, mails, scraped pages."""
    value = (hit.meta or {}).get("heading")
    return str(value) if value else ""


def _passage_key(hit: SearchHit) -> tuple[str, str, str]:
    """What makes two hits count as the same location: document and section."""
    return (hit.title, hit.uri, _heading_of(hit))


def _passage_numbers(hits: list[SearchHit]) -> dict[tuple[str, str, str], int]:
    """The number of each location, in the order of its first appearance.

    Context and location list thereby count the same way (knowledge expansion M2): before, the
    context numbered per **hit**, the list per **location** — two hits from one section turned
    the "[3]" of the answer into the fourth row of the list, and a click on the citation led to
    the wrong note."""
    numbers: dict[tuple[str, str, str], int] = {}
    for hit in hits:
        numbers.setdefault(_passage_key(hit), len(numbers) + 1)
    return numbers


def format_context(hits: list[SearchHit]) -> str:
    """The context block handed to the model. Where a chunk carries a heading path, it is named —
    that is what lets an answer cite the passage instead of just the document. Two chunks of one
    passage share its number, so a citation `[n]` names the n-th entry of the sources."""
    numbers = _passage_numbers(hits)
    lines = []
    for hit in hits:
        heading = _heading_of(hit)
        label = f"{hit.title} › {heading}" if heading else hit.title
        lines.append(f"[{numbers[_passage_key(hit)]}] {label}:\n{hit.content}")
    return "\n\n".join(lines)


def deduplicate_sources(hits: list[SearchHit]) -> list[dict[str, Any]]:
    """One entry per cited passage — **not** per document.

    Two hits from different sections of the same note are two different places to look something
    up; collapsing them to the note would throw away exactly the precision K7 adds. Documents
    without heading structure keep collapsing to one entry, as before. ``ref`` is the number the
    context gave the passage — the `[n]` an answer cites."""
    numbers = _passage_numbers(hits)
    sources: dict[tuple[str, str, str], dict[str, Any]] = {}
    for hit in hits:
        heading = _heading_of(hit)
        key = _passage_key(hit)
        existing = sources.get(key)
        if existing is None or hit.distance < existing["distance"]:
            source: dict[str, Any] = {
                "ref": numbers[key],
                "title": hit.title,
                "uri": hit.uri,
                "distance": round(hit.distance, 4),
            }
            # So that an interface can jump from the location into the note (ADR-026): the
            # `uri` names the document, but it leads nowhere.
            if hit.document_id:
                source["document_id"] = hit.document_id
            if heading:
                source["heading"] = heading
            sources[key] = source
    return list(sources.values())


async def _filter_by_acl(
    collection_id: uuid.UUID, hits: list[SearchHit], scope: AclScope
) -> list[SearchHit]:
    """Drop hits whose document ACL excludes the principal (public documents always pass)."""
    uris = list({hit.uri for hit in hits})
    if not uris:
        return list(hits)
    async with get_session_factory()() as session:
        rows = (
            await session.execute(
                select(Document.uri, Document.acl).where(
                    Document.collection_id == collection_id, Document.uri.in_(uris)
                )
            )
        ).all()
    acl_by_uri = {uri: acl for uri, acl in rows}
    return [hit for hit in hits if scope_allows(scope, acl_by_uri.get(hit.uri))]


def property_matches(properties: dict[str, Any] | None, wanted: dict[str, str]) -> bool:
    """Whether a note carries the desired properties — pure and therefore checkable on its own.

    Compared as a string, because a filter comes from an address and everything there is text.
    `true`/`True` and `1200`/`1200.0` are therefore explicitly treated as equal — otherwise every
    caller would have to guess the YAML type that someone else once wrote.

    Several criteria are ANDed; a list value counts as hit if **one** entry matches
    (`bereiche: [personal, finanzen]` matches `bereiche=personal`)."""
    have = properties or {}
    for key, value in wanted.items():
        if key not in have:
            return False
        if not _value_matches(have[key], value):
            return False
    return True


def _value_matches(actual: Any, wanted: str) -> bool:
    target = wanted.strip().lower()
    if isinstance(actual, list):
        return any(_value_matches(item, wanted) for item in actual)
    if isinstance(actual, bool):
        return str(actual).lower() == target
    if isinstance(actual, (int, float)):
        # `1200` and `1200.0` are the same amount — do not hang on the spelling.
        try:
            return float(actual) == float(target)
        except ValueError:
            return False
    return str(actual).strip().lower() == target


def matches_filter(
    folder: str | None,
    tags: frozenset[str] | None,
    document_folder: str | None,
    document_tags: list[str] | None,
    reviewed_only: bool = False,
    document_reviewed_at: datetime | None = None,
    properties: dict[str, str] | None = None,
    document_properties: dict[str, Any] | None = None,
) -> bool:
    """Whether one document survives a retrieval filter — pure, so the rule is testable alone.

    A folder means its whole subtree: „antworte aus dem Personalwissen" must not stop at the top
    level. Tags are OR-joined (any match), because asking for *both* `urlaub` and `antrag` almost
    always means „irgendetwas davon" — an AND would silently return nothing.

    `reviewed_only` is the safeguard against knowledge decay (K9): agents write into the same store
    they read from, so a setup can be told to answer **only from what a person has confirmed**.
    Deliberately keyed on the confirmation, not on the origin — human-written knowledge nobody ever
    checked is not more trustworthy than agent-written knowledge somebody did check.

    `properties` narrows to typed frontmatter fields (K11) — „antworte nur aus den offenen Punkten".
    Unlike tags these are AND-joined: naming two of them means narrowing down, not widening."""
    if folder is not None:
        cleaned = folder.strip("/ ")
        current = document_folder or ""
        if current != cleaned and not current.startswith(f"{cleaned}/"):
            return False
    if tags:
        if not set(document_tags or []) & set(tags):
            return False
    if reviewed_only and document_reviewed_at is None:
        return False
    if properties and not property_matches(document_properties, properties):
        return False
    return True


async def _filter_by_metadata(
    collection_id: uuid.UUID,
    hits: list[SearchHit],
    folder: str | None,
    tags: frozenset[str] | None,
    reviewed_only: bool = False,
    properties: dict[str, str] | None = None,
) -> list[SearchHit]:
    """Drop hits whose *document* is outside the requested folder, carries none of the tags, was
    never confirmed by a person, or lacks a requested property.

    Filtered after the vector search, like the ACL check, for the same reason: the filter needs
    document attributes the vector index does not carry. The over-fetch in `retrieve` keeps enough
    candidates for this to have something to work with."""
    if folder is None and not tags and not reviewed_only and not properties:
        return list(hits)
    uris = list({hit.uri for hit in hits})
    if not uris:
        return list(hits)
    async with get_session_factory()() as session:
        rows = (
            await session.execute(
                select(
                    Document.uri,
                    Document.folder,
                    Document.tags,
                    Document.reviewed_at,
                    Document.properties,
                ).where(Document.collection_id == collection_id, Document.uri.in_(uris))
            )
        ).all()
    by_uri = {row[0]: row[1:] for row in rows}
    kept = []
    for hit in hits:
        doc_folder, doc_tags, reviewed_at, doc_properties = by_uri.get(
            hit.uri, (None, None, None, None)
        )
        if matches_filter(
            folder,
            tags,
            doc_folder,
            doc_tags,
            reviewed_only,
            reviewed_at,
            properties,
            doc_properties,
        ):
            kept.append(hit)
    return kept


def as_utc(value: datetime | None) -> datetime | None:
    """Make a timestamp from the database comparable.

    Not cosmetics, but a dialect difference with a crash as consequence: PostgreSQL returns
    `timestamptz` **with** a time zone, SQLite returns the same value **without** — and a
    comparison between the two raises `TypeError`. A naive value is read as UTC, because that is
    exactly how it was written (`datetime.now(UTC)`)."""
    if value is None or value.tzinfo is not None:
        return value
    return value.replace(tzinfo=UTC)


def confirmation_weight(
    reviewed_at: datetime | None,
    now: datetime,
    stale_days: int,
    unconfirmed_weight: float,
) -> float:
    """How much a document counts in the ranking, measured by its maintenance state (K9, §8
    point 4).

    "Confirmed knowledge beats outdated." No exclusion, only a weight: an unconfirmed note that
    answers exactly the question must still be found — it should only give way to an equivalent
    confirmed note.

    Deliberately **one** threshold instead of a decay curve: for a curve there are no justifiable
    numbers, only plausible-sounding ones. The threshold is the same one the gardener works with
    (`stale_days`) — one notion of "overdue" in the whole system, not two."""
    confirmed = as_utc(reviewed_at)
    if confirmed is None:
        return unconfirmed_weight
    if confirmed < now - timedelta(days=max(stale_days, 0)):
        return unconfirmed_weight
    return 1.0


async def _apply_confirmation_weight(
    collection_id: uuid.UUID, hits: list[SearchHit]
) -> list[SearchHit]:
    """Feed the maintenance state into the hit scoring as a factor.

    Attaches at the same `weight` spot that the ingestion rules already use (`rerank.py`
    multiplies with it) — no second ranking mechanism alongside. One query over the candidate
    URIs, regardless of whether a filter is active."""
    settings = get_settings_service()
    unconfirmed = settings.get_float("retriever_unconfirmed_weight", 0.9)
    if unconfirmed >= 1.0 or not hits:
        return hits  # switched off: no query, no difference in behavior
    # Only loaded here: `stewardship` needs `as_utc` from this module.
    from app.knowledge.stewardship import folder_policies, interval_for

    stale_days = settings.get_int("retriever_confirmation_stale_days", 365)
    uris = list({hit.uri for hit in hits})
    async with get_session_factory()() as session:
        rows = (
            await session.execute(
                select(
                    Document.uri,
                    Document.reviewed_at,
                    Document.folder,
                    Document.review_interval_days,
                ).where(Document.collection_id == collection_id, Document.uri.in_(uris))
            )
        ).all()
    # The note's deadline instead of the general one (M5, ADR-061): a price list with a 30-day
    # review period is outdated after 40 days, even if the house otherwise lets things stand a year.
    policies = await folder_policies(collection_id) if rows else {}
    state = {
        uri: (reviewed, interval_for(folder, own, policies, stale_days)[0])
        for uri, reviewed, folder, own in rows
    }
    now = datetime.now(UTC)
    return [
        replace(
            hit,
            weight=hit.weight
            * confirmation_weight(
                state.get(hit.uri, (None, stale_days))[0],
                now,
                state.get(hit.uri, (None, stale_days))[1],
                unconfirmed,
            ),
        )
        for hit in hits
    ]


async def _graph_expand(
    collection_id: uuid.UUID,
    hits: list[SearchHit],
    scope: AclScope,
    max_neighbors: int,
) -> list[SearchHit]:
    """Curated GraphRAG: pull in the 1-hop linked neighbours of the hit notes (their first chunk),
    so human-curated [[links]] become retrieval signals. ACL is enforced on neighbours too."""
    if not hits or max_neighbors <= 0:
        return []
    hit_uris = [hit.uri for hit in hits]
    async with get_session_factory()() as session:
        hit_ids = set(
            (
                await session.execute(
                    select(Document.id).where(
                        Document.collection_id == collection_id, Document.uri.in_(hit_uris)
                    )
                )
            )
            .scalars()
            .all()
        )
        if not hit_ids:
            return []
        links = (
            (
                await session.execute(
                    select(DocumentLink).where(
                        DocumentLink.collection_id == collection_id,
                        DocumentLink.to_document_id.isnot(None),
                        or_(
                            DocumentLink.from_document_id.in_(hit_ids),
                            DocumentLink.to_document_id.in_(hit_ids),
                        ),
                    )
                )
            )
            .scalars()
            .all()
        )
        neighbour_ids: list[uuid.UUID] = []
        for link in links:
            for doc_id in (link.from_document_id, link.to_document_id):
                if doc_id is not None and doc_id not in hit_ids and doc_id not in neighbour_ids:
                    neighbour_ids.append(doc_id)
        neighbour_ids = neighbour_ids[:max_neighbors]
        if not neighbour_ids:
            return []
        docs = (
            (await session.execute(select(Document).where(Document.id.in_(neighbour_ids))))
            .scalars()
            .all()
        )
        extra: list[SearchHit] = []
        for doc in docs:
            if not scope_allows(scope, doc.acl):
                continue
            chunk = (
                await session.execute(
                    select(Chunk)
                    .where(Chunk.document_id == doc.id)
                    # Explicit text order (K7a): incremental re-embedding keeps unchanged rows, so
                    # creation time no longer tells us which chunk comes first.
                    .order_by(Chunk.position, Chunk.created_at)
                    .limit(1)
                )
            ).scalar_one_or_none()
            if chunk is not None:
                extra.append(
                    SearchHit(
                        content=chunk.content,
                        distance=1.0,
                        weight=1.0,
                        title=doc.title,
                        uri=doc.uri,
                    )
                )
    return extra


def merge_hits(first: list[SearchHit], second: list[SearchHit]) -> list[SearchHit]:
    """Merges two candidate lists without duplicate sections; the first keeps its precedence."""
    seen = {(hit.document_id, hit.content) for hit in first}
    return first + [hit for hit in second if (hit.document_id, hit.content) not in seen]


async def retrieve(
    collection_name: str,
    query: str,
    top_k: int | None = None,
    max_distance: float | None = None,
    principal_tokens: frozenset[str] | None = None,
    folder: str | None = None,
    tags: frozenset[str] | None = None,
    reviewed_only: bool = False,
    properties: dict[str, str] | None = None,
    record_usage: bool = True,
) -> RetrievalResult:
    """Retrieve context for a query.

    `folder`/`tags`/`properties` narrow the answer to part of the knowledge base (K7/K11) —
    "answer only from the approved HR knowledge", "only from the open items". All are
    optional and additive: no filter behaves exactly as before.

    `record_usage` counts the locations as evidence and a question without a usable hit as a
    gap (knowledge expansion M3, ADR-059) — on by default, because every answer path passes
    through here. Whoever does not back an answer (reference suggestions, the retrieval test)
    switches it off explicitly."""
    collection = await get_collection_by_name(collection_name)
    settings = get_settings_service()
    top_k = top_k if top_k is not None else settings.get_int("retriever_top_k", 5)
    if max_distance is None:
        max_distance = settings.get_float("retriever_max_distance", 0.8)
    # Explicit tokens win over the request-scoped principal (admin retrieval tester).
    scope: AclScope = principal_tokens if principal_tokens is not None else current_principal.get()
    filtering = enforces(scope)
    rerank = settings.get_bool("retriever_rerank", True)
    narrowing = folder is not None or bool(tags) or reviewed_only or bool(properties)
    # Over-fetch a wider candidate set when reranking, ACL- or metadata-filtering, then narrow back
    # to top_k. Without the wider set a filter would mostly return an empty answer.
    multiplier = max(settings.get_int("retriever_rerank_multiplier", 3), 1)
    fetch_k = top_k * multiplier if (rerank or filtering or narrowing) else top_k
    async with span("retrieval", kind="retrieval", collection=collection_name, rerank=rerank) as sp:
        query_vector = await get_embedding_service().embed_query(collection, query)
        store = get_vector_store()
        hits = await store.search(collection, query_vector, fetch_k, max_distance)
        if settings.get_bool("retriever_hybrid", True):
            # Second channel (ADR-043): sections with the words of the question — also beyond
            # `max_distance`. Whether they make it into the answer is decided by the reranking.
            hits = merge_hits(
                hits, await store.lexical_search(collection, query, query_vector, fetch_k)
            )
        if filtering:
            hits = await _filter_by_acl(collection.id, hits, scope)
        if narrowing:
            hits = await _filter_by_metadata(
                collection.id, hits, folder, tags, reviewed_only, properties
            )
        # Before the reranking: `rerank_hits` multiplies with `hit.weight` — afterwards ineffective.
        hits = await _apply_confirmation_weight(collection.id, hits)
        if rerank:
            hits = rerank_hits(query, hits, top_k)
        else:
            hits = hits[:top_k]
        if settings.get_bool("retriever_graph_expand", False):
            hits = hits + await _graph_expand(
                collection.id, hits, scope, settings.get_int("retriever_graph_max_neighbors", 3)
            )
        sp.set("hits", len(hits))
    result = RetrievalResult(
        context=format_context(hits), sources=deduplicate_sources(hits), hits=hits
    )
    if record_usage:
        from app.knowledge.signals import record_retrieval

        scored = [
            (hit.document_id, _heading_of(hit), score)
            for hit, score in zip(hits, match_scores(query, hits), strict=True)
        ]
        await record_retrieval(collection.id, query, scored)
    return result
