"""Harvesting from conversations (K9, §8 point 2): “That was a good answer — remember it.”

The moment knowledge arises is rarely the moment someone creates a note. It
lies in the conversation: A question was answered well, and in two days nobody knows any more that
the
answer existed. Harvesting closes exactly this gap — one action, and the answer becomes a
note **draft**.

Three decisions that carry the module:

1. **The text comes from the history, not from the caller.** What is harvested is what the model
really
   answered (`chat_history`), not what a client claims. Otherwise “harvested from the conversation”
   would be a statement of origin that proves nothing.
2. **Evidence is checked, not believed.** The source list comes from the caller (only they have it —
   the history stores no evidence). Every claimed source is therefore checked against the data:
   What does not exist or what the harvester may not see is thrown out. A client cannot
   invent an origin that way, nor write the title of a foreign
   personal note into a note via an invented source.
3. **Only notes become links.** An ingested PDF has no note that a
   `[[link]]` could point to — making one would mean creating a dead card index entry that
   the gardener then reports as a “gap”. Such sources are named, not linked.

The result is a draft with `origin='agent'` — the text comes from a model, and that
stays visible, even after approval.
"""

import uuid
from dataclasses import dataclass
from typing import Any

from sqlalchemy import select

from app.core.errors import ApiError
from app.db.database import get_session_factory
from app.db.models import ChatHistory, Document
from app.knowledge.acl import current_end_user, current_principal, enforces, scope_allows
from app.knowledge.notes import create_draft_note
from app.knowledge.proposals import create_proposal, published_note_by_title
from app.knowledge.retriever import get_collection_by_name

#: Prefix by which a source is recognizable as a note (and thus suits as a link).
NOTE_URI_PREFIX = "note://"

#: How long a title derived from the question may be. Longer is no longer a title.
TITLE_LIMIT = 80


@dataclass(frozen=True)
class Exchange:
    """A harvested question-answer pair from a conversation."""

    question: str
    answer: str


def title_from_question(question: str, fallback: str = "Notiz aus Gespräch") -> str:
    """A title from the question. Kept short and without a question mark — a title is a statement
    about the content, not a question to it."""
    cleaned = " ".join((question or "").split()).rstrip("?！!").strip()
    if not cleaned:
        return fallback
    if len(cleaned) <= TITLE_LIMIT:
        return cleaned
    cut = cleaned[:TITLE_LIMIT].rsplit(" ", 1)[0]
    return (cut or cleaned[:TITLE_LIMIT]).rstrip(",;:") + " …"


def compose_note(
    exchange: Exchange, session_id: str, note_titles: list[str], other_sources: list[str]
) -> str:
    """The note text — pure, so that the form can be checked without a database.

    The question is part of the text: An answer without its question can no longer be placed
    in three weeks. The origin section is deliberately part of the content and not just metadata —
    it
    survives every export and every mirroring."""
    lines = [f"> {exchange.question}" if exchange.question else "> (Frage nicht überliefert)", ""]
    lines.append(exchange.answer.strip())
    lines += ["", "## Herkunft", "", f"Geerntet aus dem Gespräch `{session_id}`."]
    if note_titles:
        lines.append("Belege: " + " · ".join(f"[[{title}]]" for title in note_titles))
    if other_sources:
        lines.append("Weitere Quellen: " + " · ".join(other_sources))
    if not note_titles and not other_sources:
        lines.append("Ohne Belege aus der Wissensbasis — vor der Freigabe prüfen.")
    return "\n".join(lines) + "\n"


async def _assert_own_session(session_id: str) -> None:
    """Does this conversation belong to the caller? (ADR-026)

    Without this check, anyone who knows a `session_id` harvests from foreign conversations — and
    the
    ID is no secret, it travels with every request. Refusal and message are
    **word for word**
    the same as for a conversation without an answer (`NO_ANSWER_TO_HARVEST`): Whoever may not
    should not
    learn that the session exists — a code of its own would be exactly that information.

    A history without an owner (NULL) comes from a run without identity — administration, system,
    foreign access. Only an unrestricted principal harvests from it; a person harvests from their
    own conversations."""
    async with get_session_factory()() as session:
        besitzer = (
            await session.execute(
                select(ChatHistory.end_user).where(ChatHistory.session_id == session_id).limit(1)
            )
        ).scalar_one_or_none()
    scope = current_principal.get()
    if not enforces(scope):
        return  # administration and internal runs
    if besitzer is None or besitzer != current_end_user.get():
        raise ApiError(404, "NO_ANSWER_TO_HARVEST", f"Session '{session_id}' has no answer yet")


async def _last_exchange(session_id: str) -> Exchange:
    """The last answer of the conversation and the question before it."""
    async with get_session_factory()() as session:
        rows = (
            (
                await session.execute(
                    select(ChatHistory)
                    .where(ChatHistory.session_id == session_id)
                    .order_by(ChatHistory.created_at.desc(), ChatHistory.id.desc())
                    .limit(20)
                )
            )
            .scalars()
            .all()
        )
    answer = next((row for row in rows if row.role == "assistant"), None)
    if answer is None:
        raise ApiError(404, "NO_ANSWER_TO_HARVEST", f"Session '{session_id}' has no answer yet")
    # The question is the last user message *before* this answer — the list runs backwards.
    position = rows.index(answer)
    question = next((row for row in rows[position + 1 :] if row.role == "user"), None)
    return Exchange(question=question.content if question else "", answer=answer.content)


async def _verify_sources(
    collection_id: uuid.UUID, claimed: list[str]
) -> tuple[list[str], list[str], int]:
    """Check claimed source URIs against the data.

    Returns: note titles (linkable), titles of other documents (only nameable), and how many
    entries were discarded — nothing is silently discarded."""
    unique = [uri for uri in dict.fromkeys(claimed) if uri]
    if not unique:
        return [], [], 0
    async with get_session_factory()() as session:
        rows = (
            (
                await session.execute(
                    select(Document).where(
                        Document.collection_id == collection_id, Document.uri.in_(unique)
                    )
                )
            )
            .scalars()
            .all()
        )
    scope = current_principal.get()
    found = {row.uri: row for row in rows if scope_allows(scope, row.acl)}

    note_titles: list[str] = []
    other: list[str] = []
    for uri in unique:
        document = found.get(uri)
        if document is None:
            continue
        if uri.startswith(NOTE_URI_PREFIX) and document.body_md is not None:
            note_titles.append(document.title)
        else:
            other.append(document.title)
    return note_titles, other, len(unique) - len(note_titles) - len(other)


async def harvest_from_session(
    collection_name: str,
    session_id: str,
    title: str | None = None,
    sources: list[str] | None = None,
) -> dict[str, Any]:
    """Record the last answer of a conversation as a note draft — or, if a note already carries the
    title, as a proposal to extend it.

    Draft or proposal, not note: What a model said becomes knowledge only through a
    human approval — the same path as with the gardener and `write_note`."""
    collection = await get_collection_by_name(collection_name)
    await _assert_own_session(session_id)
    exchange = await _last_exchange(session_id)
    note_titles, other_sources, dropped = await _verify_sources(collection.id, sources or [])

    title = (title or title_from_question(exchange.question)).strip()
    composed = compose_note(exchange, session_id, note_titles, other_sources)
    report = {
        "harvested_from": session_id,
        "linked_notes": note_titles,
        "named_sources": other_sources,
        # Stated instead of concealed: A source that does not exist or that the harvester may
        # not see is missing from the note — and that must be visible.
        "dropped_sources": dropped,
    }

    existing = await published_note_by_title(collection_name, title)
    if existing is not None:
        # A note already carries the title: The answer becomes a **proposal to extend it**
        # (M1, ADR-057) — before, that ended with 409, and whoever got further created a second note
        # under another title.
        current = existing.body_md or ""
        heading = title_from_question(exchange.question, fallback="Aus einem Gespräch")
        proposal = await create_proposal(
            existing.id,
            f"{current.rstrip()}\n\n## {heading}\n\n{composed}",
            reason="Ergänzung aus einem Gespräch („Merk dir das“)",
            origin="harvest",
            base_body_md=current,
        )
        return {**report, "proposal": proposal, "proposed_for": str(existing.id)}

    draft = await create_draft_note(collection_name, title, composed)
    return {**draft, **report}
