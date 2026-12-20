"""The content gardener (Knowledge expansion M7, ADR-062): contradictions and outdated statements.

The gardener stays what it was: It finds, it does not change, and it reports the same on every run.
What is new is that a finding needs a **verdict** that no rule set can give — whether
“Gesellenstunde
54 €” and “Stundensatz Geselle 58 €” mean the same thing. Hence three separate steps:

1. **Candidates** are found by this module deterministically: sections with comparable values
   (`contradiction_filter`), similar in pairs (vector distance,
   `gardener_contradiction_similarity`), with a value conflict. Adjacent sections of the same
   note overlap and drop out.
2. **The verdict** is made outside, in Morfira via `llm-client.ts` (quota, PII protection
   and usage line, decision E4) — Core supplies each pair together with its **surroundings**
   (the previous and following section of the same note): In spike V2 exactly these resolved every
   false alarm.
3. **The verdict is recorded** here, on the content of both sections (`pair_key`). If
   one side changes, it no longer applies, and the pair is open again.

Asking and saving is only allowed for the approval group (`may_approve`): A run costs money, and a
saved verdict appears in the report of everyone who sees both notes.
"""

import uuid
from dataclasses import dataclass
from datetime import UTC, date, datetime
from typing import Any

from sqlalchemy import delete, select

from app.core.errors import ApiError
from app.db.database import get_session_factory
from app.db.models import Chunk, Collection, Document, NoteContradictionCheck
from app.db.settings_service import get_settings_service
from app.knowledge.acl import current_end_user, current_principal, scope_allows
from app.knowledge.contradiction_filter import (
    Conflict,
    content_hash,
    has_facts,
    pair_key,
)
from app.knowledge.contradiction_filter import conflicts as find_conflicts
from app.knowledge.notes import may_approve
from app.knowledge.vector_store import get_vector_store

VERDICTS = ("none", "contradiction", "outdated")
#: How many pairs a query delivers at most — a run in Apps asks in small bites.
MAX_CANDIDATES = 50
#: Upper limits for the text a verdict brings along.
MAX_SUBJECT = 200
MAX_REASON = 1000


@dataclass(frozen=True)
class Side:
    note_id: uuid.UUID
    title: str
    heading: str
    chunk_id: uuid.UUID
    position: int
    text: str


@dataclass(frozen=True)
class Candidate:
    key: str
    a: Side
    b: Side
    similarity: float
    conflicts: tuple[Conflict, ...]


@dataclass(frozen=True)
class Scan:
    """Result of a pre-filter run. `truncated`: There were more sections with values than one
    run compares — stated, not concealed."""

    candidates: tuple[Candidate, ...]
    chunks: dict[uuid.UUID, list[Chunk]]
    scanned: int
    truncated: bool


def _heading(chunk: Chunk) -> str:
    return str((chunk.meta or {}).get("heading") or "")


async def scan(collection: Collection, notes: list[Document]) -> Scan:
    """The candidate pairs among the given (visible) notes."""
    if not notes:
        return Scan(candidates=(), chunks={}, scanned=0, truncated=False)
    by_id = {note.id: note for note in notes}
    async with get_session_factory()() as session:
        rows = (
            (
                await session.execute(
                    select(Chunk)
                    .where(Chunk.collection_id == collection.id, Chunk.document_id.in_(by_id))
                    .order_by(Chunk.document_id, Chunk.position)
                )
            )
            .scalars()
            .all()
        )
    chunks: dict[uuid.UUID, list[Chunk]] = {}
    for chunk in rows:
        chunks.setdefault(chunk.document_id, []).append(chunk)

    settings = get_settings_service()
    limit = max(2, settings.get_int("gardener_contradiction_scan_limit", 1500))
    with_facts = [chunk for chunk in rows if has_facts(chunk.content)]
    truncated = len(with_facts) > limit
    with_facts = with_facts[:limit]
    by_chunk = {chunk.id: chunk for chunk in with_facts}
    threshold = settings.get_float("gardener_contradiction_similarity", 0.90)
    pairs = await get_vector_store().similar_pairs(collection, list(by_chunk), threshold)

    found: list[Candidate] = []
    for id_a, id_b, similarity in pairs:
        ca, cb = by_chunk[id_a], by_chunk[id_b]
        if ca.content == cb.content:
            continue
        if ca.document_id == cb.document_id and abs(ca.position - cb.position) <= 1:
            continue  # neighbors of the same note overlap — that is no second sentence
        hits = find_conflicts(ca.content, cb.content)
        if not hits:
            continue
        # Fixed order per pair (note, position): otherwise “A” would be one side in one run,
        # the other in the next — and a finding would wander between the notes.
        first, second = sorted([ca, cb], key=lambda c: (str(c.document_id), c.position))
        found.append(
            Candidate(
                key=pair_key(first.content, second.content),
                a=_side(by_id[first.document_id], first),
                b=_side(by_id[second.document_id], second),
                similarity=round(similarity, 4),
                conflicts=tuple(hits),
            )
        )
    found.sort(key=lambda c: (-c.similarity, c.key))
    return Scan(
        candidates=tuple(found), chunks=chunks, scanned=len(with_facts), truncated=truncated
    )


def _side(note: Document, chunk: Chunk) -> Side:
    return Side(
        note_id=note.id,
        title=note.title,
        heading=_heading(chunk),
        chunk_id=chunk.id,
        position=chunk.position,
        text=chunk.content,
    )


def surroundings(chunks: dict[uuid.UUID, list[Chunk]], side: Side) -> str:
    """The section before and after in the same note — the surroundings without which a model in
    spike V2 raised six of seven false alarms."""
    near = [
        chunk.content
        for chunk in chunks.get(side.note_id, [])
        if chunk.id != side.chunk_id and abs(chunk.position - side.position) == 1
    ]
    return "\n[…]\n".join(near)


async def checks_by_key(collection_id: uuid.UUID) -> dict[str, NoteContradictionCheck]:
    async with get_session_factory()() as session:
        rows = (
            (
                await session.execute(
                    select(NoteContradictionCheck).where(
                        NoteContradictionCheck.collection_id == collection_id
                    )
                )
            )
            .scalars()
            .all()
        )
    return {row.pair_key: row for row in rows}


def _forbid_unless_approver() -> None:
    if not may_approve():
        raise ApiError(
            403,
            "CONTRADICTION_CHECK_FORBIDDEN",
            "Only the approval group may check for contradictions",
        )


def _side_out(side: Side, context: str) -> dict[str, Any]:
    return {
        "note_id": str(side.note_id),
        "title": side.title,
        "heading": side.heading,
        "chunk_id": str(side.chunk_id),
        "text": side.text,
        "context": context,
    }


async def open_candidates(collection_name: str, limit: int = 10) -> dict[str, Any]:
    """The pairs not yet judged — what a check run in Apps puts before the model."""
    from app.knowledge.gardener import _visible_notes
    from app.knowledge.retriever import get_collection_by_name

    _forbid_unless_approver()
    collection = await get_collection_by_name(collection_name)
    result = await scan(collection, await _visible_notes(collection.id))
    checked = await checks_by_key(collection.id)
    open_ = [c for c in result.candidates if c.key not in checked]
    take = open_[: max(1, min(limit, MAX_CANDIDATES))]
    return {
        "collection": collection_name,
        "open": len(open_),
        "checked": len(result.candidates) - len(open_),
        "scanned": result.scanned,
        "truncated": result.truncated,
        "candidates": [
            {
                "pair_key": c.key,
                "similarity": c.similarity,
                "conflicts": [{"kind": x.kind, "a": x.a, "b": x.b} for x in c.conflicts],
                "a": _side_out(c.a, surroundings(result.chunks, c.a)),
                "b": _side_out(c.b, surroundings(result.chunks, c.b)),
            }
            for c in take
        ],
    }


async def store_checks(collection_name: str, results: list[dict[str, Any]]) -> dict[str, Any]:
    """Record verdicts. Each one is checked against the **current** content of both sections: If
    a side has changed since the question, the key does not match, and the verdict is not
    saved (`stale`) — it would concern a text that no longer exists."""
    from app.knowledge.retriever import get_collection_by_name

    _forbid_unless_approver()
    collection = await get_collection_by_name(collection_name)
    scope = current_principal.get()
    stored = stale = 0
    async with get_session_factory()() as session:
        for item in results:
            chunk_ids = [item["chunk_a"], item["chunk_b"]]
            rows = (
                await session.execute(
                    select(Chunk, Document)
                    .join(Document, Document.id == Chunk.document_id)
                    .where(Chunk.id.in_(chunk_ids), Chunk.collection_id == collection.id)
                )
            ).all()
            found = {chunk.id: (chunk, doc) for chunk, doc in rows}
            if len(found) != 2 or any(
                doc.deleted_at is not None
                or doc.status == "draft"
                or not scope_allows(scope, doc.acl)
                for _, doc in found.values()
            ):
                stale += 1
                continue
            (ca, da), (cb, db) = found[item["chunk_a"]], found[item["chunk_b"]]
            if pair_key(ca.content, cb.content) != item["pair_key"]:
                stale += 1
                continue
            verdict = item["verdict"]
            outdated = item.get("outdated")
            outdated_id = (
                (da.id if outdated == "a" else db.id if outdated == "b" else None)
                if verdict == "outdated"
                else None
            )
            if verdict == "outdated" and outdated_id is None:
                verdict = "contradiction"  # outdated without a side is a contradiction
            await session.execute(
                delete(NoteContradictionCheck).where(
                    NoteContradictionCheck.collection_id == collection.id,
                    NoteContradictionCheck.pair_key == item["pair_key"],
                )
            )
            session.add(
                NoteContradictionCheck(
                    collection_id=collection.id,
                    pair_key=item["pair_key"],
                    note_a_id=da.id,
                    note_b_id=db.id,
                    heading_a=_heading(ca)[:512],
                    heading_b=_heading(cb)[:512],
                    verdict=verdict,
                    outdated_note_id=outdated_id,
                    subject=str(item.get("subject") or "")[:MAX_SUBJECT],
                    reason=str(item.get("reason") or "")[:MAX_REASON],
                    confidence=str(item.get("confidence") or "")[:10],
                    model=str(item.get("model") or "")[:200],
                    checked_by=current_end_user.get(),
                )
            )
            stored += 1
        await session.commit()
    return {"stored": stored, "stale": stale}


@dataclass(frozen=True)
class VerdictFinding:
    """A finding from a verdict — `kind` is `contradiction` or `outdated`."""

    kind: str
    note: Side
    other: Side
    check: NoteContradictionCheck
    conflicts: tuple[Conflict, ...]


def verdict_findings(
    result: Scan, checks: dict[str, NoteContradictionCheck]
) -> tuple[list[VerdictFinding], int]:
    """Findings from the verdicts that belong to a **current** candidate, and the number of
    pairs not yet judged. A verdict on a changed text no longer belongs to any candidate
    — it drops out silently."""
    found: list[VerdictFinding] = []
    open_ = 0
    for candidate in result.candidates:
        check = checks.get(candidate.key)
        if check is None:
            open_ += 1
            continue
        if check.verdict == "contradiction":
            found.append(
                VerdictFinding(
                    "contradiction", candidate.a, candidate.b, check, candidate.conflicts
                )
            )
        elif check.verdict == "outdated":
            old, current = (
                (candidate.b, candidate.a)
                if check.outdated_note_id == candidate.b.note_id
                else (candidate.a, candidate.b)
            )
            found.append(VerdictFinding("outdated", old, current, check, candidate.conflicts))
    return found, open_


def deadline_key(sentence: str) -> str:
    return content_hash(sentence)


def today() -> date:
    return datetime.now(UTC).date()
