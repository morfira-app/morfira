"""Links with one click (Knowledge expansion M6, Core ADR-060).

Knowledge only becomes findable through connections — and hardly anyone sets links by hand. Two
aids, both deterministic:

1. **Unlinked mentions:** The title of another note stands in the text, but not as a
   ``[[link]]``. One click turns the first mention into a link; the wording stays
   (a different spelling as display text ``[[Title|wording]]``).
2. **Related notes** (the existing `link-suggestions`): One click appends ``- [[Title]]`` under
   “Siehe auch” (see also) — a section of its own, so that the running text stays untouched.

Writing is locked like quick capture (`append_to_note`): Reading and changing in
one transaction, so no conflict with a simultaneous capture. Code, existing links,
embeds, Markdown links and the YAML header are no mentions.
"""

import re
import uuid
from typing import Any

from sqlalchemy import select

from app.core.errors import ApiError
from app.db.database import get_session_factory
from app.db.models import Document, DocumentLink
from app.knowledge.acl import current_principal, scope_allows

#: Titles under this length are not searched as a mention — “Tag”, “Lager” would otherwise stand in
#: every second text.
MIN_MENTION_TITLE = 6

#: How many mentions an answer names at most.
MAX_MENTIONS = 20

SEE_ALSO = "Siehe auch"

#: What cannot be a mention in the text: YAML header, code blocks, inline code, links together with
#: embeds, Markdown links and addresses.
_PROTECTED = re.compile(
    r"\A---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|\Z)"
    r"|^\s*(?:```|~~~)[\s\S]*?^\s*(?:```|~~~)[^\n]*$"
    r"|`[^`\n]*`"
    r"|!?\[\[[^\]]*\]\]"
    r"|\[[^\]\n]*\]\([^)\n]*\)"
    r"|https?://\S+",
    re.MULTILINE,
)


def _free_spans(body: str) -> list[tuple[int, int]]:
    """The regions of the text in which a mention may stand (pure)."""
    spans: list[tuple[int, int]] = []
    last = 0
    for match in _PROTECTED.finditer(body):
        if match.start() > last:
            spans.append((last, match.start()))
        last = match.end()
    if last < len(body):
        spans.append((last, len(body)))
    return spans


def _title_pattern(title: str) -> re.Pattern[str]:
    return re.compile(rf"(?<!\w){re.escape(title)}(?!\w)", re.IGNORECASE)


def count_mentions(body: str, title: str) -> int:
    """How often a title stands free in the text (pure)."""
    if len(title.strip()) < MIN_MENTION_TITLE:
        return 0
    pattern = _title_pattern(title.strip())
    return sum(len(pattern.findall(body, start, end)) for start, end in _free_spans(body))


def link_first_mention(body: str, title: str) -> str | None:
    """Turn the first free mention into a link (pure); `None` if there is none."""
    pattern = _title_pattern(title.strip())
    for start, end in _free_spans(body):
        match = pattern.search(body, start, end)
        if match is None:
            continue
        wording = match.group(0)
        link = f"[[{title}]]" if wording == title else f"[[{title}|{wording}]]"
        return body[: match.start()] + link + body[match.end() :]
    return None


def append_see_also(body: str, title: str) -> str:
    """``- [[Titel]]`` under “Siehe auch” — the section exists or is created at the end (pure)."""
    entry = f"- [[{title}]]"
    lines = body.rstrip("\n").split("\n") if body.strip() else []
    heading = re.compile(rf"^#{{1,6}}\s+{re.escape(SEE_ALSO)}\s*$", re.IGNORECASE)
    start = next((i for i, line in enumerate(lines) if heading.match(line)), None)
    if start is None:
        section = f"## {SEE_ALSO}\n\n{entry}\n"
        prefix = "\n".join(lines)
        return f"{prefix}\n\n{section}" if prefix else section
    end = next(
        (i for i in range(start + 1, len(lines)) if re.match(r"^#{1,6}\s", lines[i])), len(lines)
    )
    cut = end
    while cut > start + 1 and not lines[cut - 1].strip():
        cut -= 1
    insert = [entry] if cut > start + 1 else ["", entry]
    rest = ([""] if end < len(lines) else []) + lines[end:]
    return "\n".join([*lines[:cut], *insert, *rest]) + "\n"


async def _note_and_neighbours(document_id: uuid.UUID) -> tuple[Document, list[Document]]:
    """The note and all other live notes of its area that the caller sees."""
    scope = current_principal.get()
    async with get_session_factory()() as session:
        note = await session.get(Document, document_id)
        if (
            note is None
            or note.body_md is None
            or note.deleted_at is not None
            or not scope_allows(scope, note.acl)
        ):
            raise ApiError(404, "NOTE_NOT_FOUND", "Note not found")
        rows = (
            (
                await session.execute(
                    select(Document).where(
                        Document.collection_id == note.collection_id,
                        Document.id != document_id,
                        Document.body_md.isnot(None),
                        Document.deleted_at.is_(None),
                        Document.status != "draft",
                    )
                )
            )
            .scalars()
            .all()
        )
    return note, [row for row in rows if scope_allows(scope, row.acl)]


async def unlinked_mentions(document_id: uuid.UUID) -> list[dict[str, Any]]:
    """Other notes whose title occurs freely in this one and that do not yet link to it."""
    note, others = await _note_and_neighbours(document_id)
    async with get_session_factory()() as session:
        linked = set(
            (
                await session.execute(
                    select(DocumentLink.to_document_id).where(
                        DocumentLink.from_document_id == document_id
                    )
                )
            )
            .scalars()
            .all()
        )
    body = note.body_md or ""
    found: list[tuple[int, str, str]] = []
    for other in others:
        if other.id in linked:
            continue
        count = count_mentions(body, other.title)
        if count:
            found.append((count, other.title, str(other.id)))
    found.sort(key=lambda item: (-item[0], item[1].lower()))
    return [{"id": i, "title": t, "count": c} for c, t, i in found[:MAX_MENTIONS]]


async def insert_link(document_id: uuid.UUID, title: str, mode: str) -> dict[str, Any]:
    """Set a link: `mention` turns the first mention into one, `see_also` appends it."""
    from app.knowledge.notes import rewrite_note_locked

    if mode not in ("mention", "see_also"):
        raise ApiError(422, "INVALID_LINK_MODE", "mode must be 'mention' or 'see_also'")
    _, others = await _note_and_neighbours(document_id)
    target = next((o for o in others if o.title.casefold() == title.strip().casefold()), None)
    if target is None:
        # Only to notes that exist and that the caller sees — otherwise a gap would arise.
        raise ApiError(404, "LINK_TARGET_NOT_FOUND", "No visible note with this title")

    def transform(body: str) -> str:
        if mode == "mention":
            linked = link_first_mention(body, target.title)
            if linked is None:
                raise ApiError(409, "MENTION_NOT_FOUND", "The title is no longer mentioned")
            return linked
        return append_see_also(body, target.title)

    return await rewrite_note_locked(document_id, transform)
