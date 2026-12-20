"""Restructure: merge two notes, move a section out as its own note
(Core ADR-079).

The gardener finds duplicates (ADR-042), and a
grown vault has notes that have become too long. Solving both by hand means copying text,
searching and rewriting references, uploading attachments again — and forgetting something in the
process.

**No reference is lost.** When merging, references to the dissolved note are rewritten (as with
renaming, `_retarget_incoming_links`), and its title becomes an alias of the remaining one
(ADR-076) — an ``[[Alter Titel]]`` that nobody could rewrite or that is written later still
hits. When moving a section out, jumps ``[[Notiz#Kapitel]]`` are rewritten to the new note.

**Nothing is deleted for good.** The dissolved note sits in the recycle bin, under a title that
frees its old one; every change is a version.

**Replace, then prove** in the header (ADR-078): only ``aliases`` and ``tags`` are added. What the
dissolved note otherwise carried in its header and the remaining one does not take over is named
(``dropped_properties``).
"""

import hashlib
import uuid
from typing import Any

from sqlalchemy import delete, select, update

from app.core.errors import ApiError
from app.db.database import get_session_factory
from app.db.models import Collection, Document, DocumentLink, NoteAlias, NoteAttachment
from app.knowledge.attachments import add_attachment, list_attachments, read_attachment
from app.knowledge.chunker import _FENCE_RE, _HEADING_RE
from app.knowledge.comments import move_comments
from app.knowledge.notes import (
    _assert_writable,
    _names_from,
    _process_note,
    _retarget_incoming_links,
    _tags_from,
    create_note,
    delete_note,
    link_title,
    mark_changed,
    parse_embeds,
    parse_frontmatter,
    read_note,
    rewrite_wikilink_targets,
    slugify,
    update_note,
    visibility_of,
)
from app.knowledge.tag_admin import _dedup, _split, set_frontmatter_list

#: Frontmatter keys that are handled specially when merging.
_MERGED_KEYS = ("tags", "aliases", "alias", "title")


# --- Regeln (rein) -------------------------------------------------------------------------------


def _aliases_of(meta: dict[str, Any]) -> list[str]:
    return _names_from(meta.get("aliases", meta.get("alias")))


def merged_body(
    target_body: str, target_title: str, source_title: str, source_body: str
) -> tuple[str, list[str]]:
    """The text of the remaining note after merging — and what does not come along.

    The content of the dissolved note follows under a heading with its title. Its title and its
    aliases become aliases of the remaining one, its tags from the header are added. Other
    properties stay those of the remaining note; differing ones of the dissolved note are named."""
    t_meta, _ = parse_frontmatter(target_body)
    s_meta, s_content = parse_frontmatter(source_body)
    aliases = [
        a
        for a in _dedup([*_aliases_of(t_meta), source_title, *_aliases_of(s_meta)])
        if a != target_title
    ]
    body = set_frontmatter_list(target_body, "aliases", aliases)
    tags = _dedup([*_tags_from(t_meta), *_tags_from(s_meta)])
    if tags != _tags_from(t_meta):
        body = set_frontmatter_list(body, "tags", tags)
    dropped = sorted(
        str(key)
        for key, value in s_meta.items()
        if key not in _MERGED_KEYS and t_meta.get(key) != value
    )
    inhalt = s_content.strip("\n")
    body = body.rstrip("\n") + f"\n\n## {source_title}\n\n" + (inhalt + "\n" if inhalt else "")
    return body, dropped


def _headings(lines: list[str]) -> list[tuple[int, int, str]]:
    """(line, level, text) of every heading outside of code — the chunker's rules."""
    out: list[tuple[int, int, str]] = []
    in_fence = False
    for index, line in enumerate(lines):
        if _FENCE_RE.match(line):
            in_fence = not in_fence
            continue
        match = None if in_fence else _HEADING_RE.match(line)
        if match is not None and match.group(2).strip():
            out.append((index, len(match.group(1)), match.group(2).strip()))
    return out


def extract_section(
    body_md: str, heading: str, occurrence: int, new_title: str
) -> tuple[str, str, list[str]]:
    """Detach a section: (text of the source afterwards, text of the new note, headings of the
    section — the anchors that move along).

    The section runs from its heading to before the next one of the same or a higher level. In
    the source, ``[[Neuer Titel]]`` takes its place. In the new note the title is the heading; the
    subheadings move up so far that the topmost is ``##``."""
    top, content = _split(body_md)
    lines = content.split("\n")
    found = [h for h in _headings(lines) if h[2].casefold() == heading.strip().casefold()]
    if occurrence < 0 or occurrence >= len(found):
        raise ApiError(404, "HEADING_NOT_FOUND", f"The note has no heading '{heading}'")
    start, level, title = found[occurrence]
    end = next(
        (i for i, lvl, _ in _headings(lines) if i > start and lvl <= level),
        len(lines),
    )
    section = lines[start + 1 : end]
    anchors = [title, *(text for _, _, text in _headings(section))]

    shifted: list[str] = []
    in_fence = False
    for line in section:
        if _FENCE_RE.match(line):
            in_fence = not in_fence
        match = None if in_fence else _HEADING_RE.match(line)
        if match is not None:
            neu = max(2, len(match.group(1)) - level + 1)
            line = "#" * neu + line[len(match.group(1)) :]
        shifted.append(line)
    new_body = "\n".join(shifted).strip("\n")

    rest = [*lines[:start], f"[[{new_title}]]", *([""] if end < len(lines) else []), *lines[end:]]
    source = top + "\n".join(rest)
    return source, (new_body + "\n" if new_body else ""), anchors


# --- Across the existing data --------------------------------------------------------------------


async def _live_document(document_id: uuid.UUID) -> Document:
    async with get_session_factory()() as session:
        document = await session.get(Document, document_id)
    if document is None or document.body_md is None or document.deleted_at is not None:
        raise ApiError(404, "NOTE_NOT_FOUND", "Note not found")
    if document.status == "draft":
        raise ApiError(409, "NOTE_IS_DRAFT", "A draft is approved first, then restructured")
    await _assert_writable(document)
    return document


def _check_version(note: dict[str, Any], expected: int | None) -> None:
    if expected is not None and note["version"] != expected:
        raise ApiError(
            409, "NOTE_CHANGED", f"'{note['title']}' was changed meanwhile — look again first"
        )


async def _move_attachments(source_id: uuid.UUID, target_id: uuid.UUID) -> tuple[int, list[str]]:
    """Attach the dissolved note's attachments to the remaining one — except same-named ones: they
    would otherwise remain twice under one name, and ``![[name]]`` would hit one by chance."""
    async with get_session_factory()() as session:
        rows = list(
            (
                await session.execute(
                    select(NoteAttachment).where(NoteAttachment.document_id == source_id)
                )
            )
            .scalars()
            .all()
        )
        taken = set(
            (
                await session.execute(
                    select(NoteAttachment.filename).where(NoteAttachment.document_id == target_id)
                )
            )
            .scalars()
            .all()
        )
        moved, kept = 0, []
        for row in rows:
            if row.filename in taken:
                kept.append(row.filename)
                continue
            row.document_id = target_id
            moved += 1
        await session.commit()
    return moved, kept


async def _move_comments(source_id: uuid.UUID, target_id: uuid.UUID) -> int:
    """Attach the dissolved note's comments to the remaining one (ADR-088): the text they discuss
    is now there. If they stayed on the note in the recycle bin, nobody would see them anymore —
    an open conversation would have silently disappeared."""
    async with get_session_factory()() as session:
        moved = await move_comments(session, source_id, target_id)
        await session.commit()
    return moved


async def _retire(source_id: uuid.UUID, target_id: uuid.UUID, target_title: str) -> str:
    """Rename the dissolved note in the recycle bin so that its title becomes free — otherwise it
    would win as a title against the remaining one's alias (ADR-076), and ``[[Alter Titel]]`` would
    point into the recycle bin. Remaining edges to it afterwards point to the remaining one."""
    async with get_session_factory()() as session:
        document = await session.get(Document, source_id)
        assert document is not None
        base = f"{document.title} (zusammengeführt in {target_title})"[:240]
        title, counter = base, 1
        while (
            await session.execute(
                select(Document.id).where(
                    Document.collection_id == document.collection_id,
                    Document.uri == f"note://{slugify(title)}",
                )
            )
        ).first() is not None:
            counter += 1
            title = f"{base} {counter}"
        document.title = title
        document.uri = f"note://{slugify(title)}"
        await session.execute(delete(NoteAlias).where(NoteAlias.document_id == source_id))
        await session.execute(
            update(DocumentLink)
            .where(DocumentLink.to_document_id == source_id)
            .values(to_document_id=target_id)
        )
        await session.commit()
    return title


async def merge_notes(
    target_id: uuid.UUID,
    source_id: uuid.UUID,
    *,
    target_version: int | None = None,
    source_version: int | None = None,
) -> dict[str, Any]:
    """Merge ``source`` into ``target`` (S3): text, aliases, tags, attachments, comments and
    incoming references move, ``source`` goes into the recycle bin."""
    if target_id == source_id:
        raise ApiError(400, "MERGE_SELF", "A note cannot be merged into itself")
    target_doc = await _live_document(target_id)
    source_doc = await _live_document(source_id)
    if target_doc.collection_id != source_doc.collection_id:
        raise ApiError(409, "MERGE_ACROSS_COLLECTIONS", "Both notes must be in the same collection")
    target, source = await read_note(target_id), await read_note(source_id)
    _check_version(target, target_version)
    _check_version(source, source_version)
    try:
        body, dropped = merged_body(
            target["body_md"] or "", target["title"], source["title"], source["body_md"] or ""
        )
    except ValueError as exc:
        raise ApiError(
            409, "MERGE_UNPROVEN", "The frontmatter of the remaining note cannot be extended safely"
        ) from exc

    await update_note(target_id, body, base_version=target["version"])
    moved, kept = await _move_attachments(source_id, target_id)
    moved_comments = await _move_comments(source_id, target_id)
    async with get_session_factory()() as session:
        collection = await session.get(Collection, target_doc.collection_id)
    assert collection is not None
    await _retarget_incoming_links(collection, source_id, source["title"], target["title"])
    await delete_note(source_id)
    in_trash = await _retire(source_id, target_id, target["title"])
    return {
        "note": await read_note(target_id),
        "moved_attachments": moved,
        "kept_attachments": kept,
        "moved_comments": moved_comments,
        "dropped_properties": dropped,
        "source_in_trash": in_trash,
    }


async def _rewrite_anchor_links(
    collection: Collection,
    source_id: uuid.UUID,
    names: set[str],
    anchors: list[str],
    new_title: str,
) -> int:
    """``[[Quelle#Kapitel]]`` → ``[[Neu]]`` or ``[[Neu#Unterkapitel]]`` in every note that
    refers to the source — the same kind of step as when renaming (`_retarget_incoming_links`)."""
    folded = {a.casefold(): a for a in anchors}
    top = anchors[0].casefold()

    def rewrite(base: str, anchor: str, alias: str) -> str | None:
        if link_title(base) not in names or not anchor.startswith("#"):
            return None
        wanted = anchor[1:].strip().casefold()
        if wanted == top:
            return f"[[{new_title}{alias}]]"
        if wanted in folded:
            return f"[[{new_title}#{folded[wanted]}{alias}]]"
        return None

    async with get_session_factory()() as session:
        rows = (
            (
                await session.execute(
                    select(Document)
                    .join(DocumentLink, DocumentLink.from_document_id == Document.id)
                    .where(
                        DocumentLink.to_document_id == source_id,
                        Document.id != source_id,
                        Document.deleted_at.is_(None),
                        Document.body_md.isnot(None),
                    )
                )
            )
            .scalars()
            .unique()
            .all()
        )
        pending = [(r.id, r.title, r.body_md or "") for r in rows]
    changed = 0
    for note_id, title, old in pending:
        new = rewrite_wikilink_targets(old, rewrite)
        if new == old:
            continue
        async with get_session_factory()() as session:
            row = await session.get(Document, note_id)
            if row is None or row.body_md != old:
                continue
            row.body_md = new
            row.content_hash = hashlib.sha256(new.encode()).hexdigest()
            mark_changed(row)
            await session.commit()
        await _process_note(collection, note_id, title, new, is_new=False)
        changed += 1
    return changed


async def extract_note(
    document_id: uuid.UUID,
    heading: str,
    *,
    occurrence: int = 0,
    title: str | None = None,
    version: int | None = None,
) -> dict[str, Any]:
    """Move a section out as its own note (S4) — next to it in the same folder, with the same
    visibility; at the old place a reference is left, embedded attachments are copied.

    Comments stay on the original note (ADR-088): which conversation concerned the moved-out
    section could only be guessed from the quote. They stay visible; if the interface no longer
    finds the quote, it shows the comment without a position."""
    document = await _live_document(document_id)
    source = await read_note(document_id)
    _check_version(source, version)
    new_title = (title or heading).strip()
    if not new_title:
        raise ApiError(400, "NOTE_TITLE_REQUIRED", "The new note needs a title")
    source_body, new_body, anchors = extract_section(
        source["body_md"] or "", heading, occurrence, new_title
    )
    async with get_session_factory()() as session:
        collection = await session.get(Collection, document.collection_id)
    assert collection is not None

    created = await create_note(
        collection.name,
        new_title,
        new_body,
        visibility_of(document.acl),
        source.get("folder") or None,
    )
    new_id = uuid.UUID(created["id"])
    try:
        await update_note(document_id, source_body, base_version=source["version"])
    except ApiError:
        await delete_note(new_id, permanent=True)
        raise

    copied = 0
    files = {a["filename"]: a for a in await list_attachments(document_id)}
    for name in dict.fromkeys(parse_embeds(new_body)):
        meta = files.get(name)
        if meta is None:
            continue
        data, mime, filename = await read_attachment(uuid.UUID(meta["id"]))
        await add_attachment(new_id, filename, mime, data)
        copied += 1

    names = {source["title"], *(source.get("aliases") or [])}
    retargeted = await _rewrite_anchor_links(collection, document_id, names, anchors, new_title)
    return {
        "note": await read_note(new_id),
        "source": await read_note(document_id),
        "attachments_copied": copied,
        "retargeted": retargeted,
    }
