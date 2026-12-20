"""Knowledge for foreign MCP clients: hits with sources instead of finished answers (ADR-053).

A foreign project docks on because
it wants to use the knowledge base — and for that it needs **hits with section-exact sources**
that it processes itself, not the answer of a setup.

**The rights of the data continue to apply** (ADR-018): Search goes through `retrieve()`
—
the same pipeline as the house agent, with ACL filter, reranking and sources —, and under the
principal that the login set for this access. An MCP key carries the groups that the
operator gave it (`api_keys.principal_groups`); without groups it sees only public
documents, never everything. The principal travels here as a **parameter**, so that nobody replaces
it
by accident with another one.

Drafts, deleted and other people's private notes stay out — `retrieve()` and
the ACL of the note decide that, not this service. Read only; writing notes stays closed (E4).
"""

from __future__ import annotations

import logging
from typing import Any

from sqlalchemy import select

from app.core.errors import ApiError
from app.db.database import get_session_factory
from app.db.models import Collection, Document
from app.knowledge.acl import AclScope, scope_allows
from app.knowledge.retriever import retrieve

logger = logging.getLogger(__name__)

#: Maximum number of hits per search — a client that needs more refines the question.
MAX_TOP_K = 20
STANDARD_TOP_K = 5
#: Length of a section in the response. Sections are mostly shorter (`chunk_size`); the limit
#: prevents an undivided document from blowing up the response — truncation is marked, never silent.
MAX_ZEICHEN = 2000


async def sichtbare_collections(scope: AclScope) -> list[dict[str, Any]]:
    """The catalog: active knowledge areas and how many documents **this access** sees in them.

    Only what is visible is counted — a number over everything would reveal how much is hidden from
    the access. Drafts and deleted items do not count (they are no existing data)."""
    async with get_session_factory()() as session:
        collections = (
            (
                await session.execute(
                    select(Collection).where(Collection.active).order_by(Collection.name)
                )
            )
            .scalars()
            .all()
        )
        zeilen = (
            await session.execute(
                select(Document.collection_id, Document.acl).where(
                    Document.deleted_at.is_(None), Document.status != "draft"
                )
            )
        ).all()
    anzahl: dict[Any, int] = {}
    for collection_id, acl in zeilen:
        if scope_allows(scope, acl):
            anzahl[collection_id] = anzahl.get(collection_id, 0) + 1
    return [{"name": c.name, "documents": anzahl.get(c.id, 0)} for c in collections]


def _treffer(collection: str, hit: Any) -> dict[str, Any]:
    text = hit.content or ""
    eintrag: dict[str, Any] = {
        "collection": collection,
        "title": hit.title,
        "uri": hit.uri,
        "score": round(hit.score, 4),
        "text": text[:MAX_ZEICHEN],
    }
    heading = (hit.meta or {}).get("heading")
    if heading:
        eintrag["heading"] = heading
    if hit.document_id:
        eintrag["document_id"] = hit.document_id
    if len(text) > MAX_ZEICHEN:
        eintrag["truncated"] = True
    return eintrag


async def wissen_suchen(
    scope: AclScope,
    query: str,
    collection: str | None = None,
    folder: str | None = None,
    tags: frozenset[str] | None = None,
    top_k: int | None = None,
) -> dict[str, Any]:
    """Hits for `query` — in one area or, without a specification, across all active ones.

    Across several areas each area is searched separately (own embedder, own dimension) and merged
    by value, as the note search does (K13). An area that cannot be searched
    (embedder not loaded) is listed with a reason under `skipped` instead of tipping the search
    over."""
    if not query.strip():
        raise ApiError(422, "VALIDATION_ERROR", "query must not be empty")
    k = min(max(int(top_k or STANDARD_TOP_K), 1), MAX_TOP_K)
    if collection:
        namen = [collection]
    else:
        namen = [c["name"] for c in await sichtbare_collections(scope)]
    treffer: list[dict[str, Any]] = []
    uebersprungen: list[dict[str, str]] = []
    for name in namen:
        try:
            ergebnis = await retrieve(
                name,
                query,
                top_k=k,
                # An unrestricted principal (admin key) is no token set; then
                # the one of the request applies, that is, the same one.
                principal_tokens=scope if isinstance(scope, frozenset) else None,
                folder=folder,
                tags=tags,
            )
        except ApiError as exc:
            if collection:
                raise
            uebersprungen.append({"collection": name, "reason": exc.code})
            continue
        except Exception as exc:  # a broken area does not tip the search over all of them
            logger.warning("mcp knowledge search: %s skipped (%s)", name, type(exc).__name__)
            uebersprungen.append({"collection": name, "reason": type(exc).__name__})
            continue
        treffer += [_treffer(name, h) for h in ergebnis.hits]
    treffer.sort(key=lambda t: t["score"], reverse=True)
    antwort: dict[str, Any] = {"results": treffer[:k]}
    if uebersprungen:
        antwort["skipped"] = uebersprungen
    return antwort
