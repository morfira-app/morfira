"""Order in the notebook: sections, sequence, subpages (ADR-067).

Folders remain **derived** (K3) — a note carries its path, folders are no mandatory rows.
`note_folders` holds only what a path cannot: a section with nothing in it yet, and
the order of the sections — plus their color and icon (ADR-091). `documents.position` and
`documents.indent` are **presentation**: Changing them creates no version and touches neither text
nor search.

Permissions: Sections are organization, not content — anyone who uses the collection may see,
create, order
and color them. Whoever **renames** a section, however, moves notes; that works
only if they could change each of them (wiki model, `may_write`) — otherwise they would drag
foreign private notes along.
"""

from __future__ import annotations

import re
import unicodedata
import uuid
from typing import Any

from sqlalchemy import delete, or_, select

from app.core.errors import ApiError
from app.db.database import get_session_factory
from app.db.models import Document, NoteFolder, NoteFolderPolicy
from app.knowledge.acl import current_end_user, current_principal, scope_allows
from app.knowledge.notes import _process_note, _snapshot_note, may_write
from app.knowledge.retriever import get_collection_by_name

#: Deepest indentation of a subpage — page and three levels below it (ADR-089, before 2). An
#: older instance reads a vault with level 3 without error and caps at 2 (`notes_vault`).
MAX_INDENT = 3

#: At most this many pages move as one block — as many as in a bulk action (ADR-078).
BLOCK_MAX = 50

#: Color of a section: a palette key (`blau`), no color value (ADR-091). Which
#: keys exist is decided by the interface (Apps) — Core only checks the form.
COLOR_PATTERN = re.compile(r"[a-z][a-z0-9-]{0,31}")
#: Icon from a set: `<set>:<name>` (`lucide:folder-open`).
ICON_SET_PATTERN = re.compile(r"[a-z0-9-]{1,40}:[A-Za-z0-9_-]{1,59}")
#: …or a short character (emoji including joiners and variation selectors) — in code points.
ICON_CHAR_MAX = 16
#: Direction controls (Unicode category `Cf`, but unlike the emoji joiner U+200D no part
#: of a character): They could flip the name next to the icon in the display.
_BIDI_CONTROLS = frozenset("\u200e\u200f\u202a\u202b\u202c\u202d\u202e\u2066\u2067\u2068\u2069")


def clean_path(raw: str | None) -> str:
    """A folder path without edge slashes and empty pieces; `..`/`.` are no path (pure)."""
    parts = [p.strip() for p in (raw or "").split("/") if p.strip()]
    if any(p in (".", "..") for p in parts):
        raise ApiError(400, "INVALID_FOLDER", "A folder path cannot contain '.' or '..'")
    path = "/".join(parts)
    if len(path) > 512:
        raise ApiError(400, "INVALID_FOLDER", "Folder path too long")
    return path


def _style_error(message: str) -> ApiError:
    return ApiError(400, "INVALID_FOLDER_STYLE", message)


def clean_color(raw: str | None) -> str | None:
    """A palette key or `None` (empty deletes); otherwise 400 `INVALID_FOLDER_STYLE` (pure)."""
    if raw is None or raw == "":
        return None
    if not COLOR_PATTERN.fullmatch(raw):
        raise _style_error("color must be a palette key like 'blau'")
    return raw


def _is_icon_char(value: str) -> bool:
    if len(value) > ICON_CHAR_MAX:
        return False
    for ch in value:
        if ch.isspace() or ch in _BIDI_CONTROLS or unicodedata.category(ch) in ("Cc", "Cs"):
            return False
        if ch.isascii() and ch.isalnum():
            return False
    return True


def clean_icon(raw: str | None) -> str | None:
    """`<set>:<name>` or a short emoji/character or `None` (empty deletes); otherwise 400
    `INVALID_FOLDER_STYLE` (pure). Letters and digits belong in the set form — a free
    word as an icon would be a second name of the section."""
    if raw is None or raw == "":
        return None
    if ICON_SET_PATTERN.fullmatch(raw) or _is_icon_char(raw):
        return raw
    raise _style_error("icon must be '<set>:<name>' or a short emoji")


def valid_style(color: Any, icon: Any) -> tuple[str | None, str | None]:
    """Color and icon from a foreign source (vault): Invalid values drop out silently (pure)."""

    def keep(clean: Any, value: Any) -> str | None:
        if not isinstance(value, str):
            return None
        try:
            return clean(value)
        except ApiError:
            return None

    return keep(clean_color, color), keep(clean_icon, icon)


def under(folder: str | None, path: str) -> bool:
    """Is `folder` equal to `path` or below it? (pure)"""
    return folder == path or (folder or "").startswith(f"{path}/")


def moved(folder: str, old: str, new: str) -> str:
    """The new path of a folder when `old` becomes `new` (pure)."""
    return new if folder == old else f"{new}{folder[len(old) :]}"


async def list_folders(collection_name: str) -> list[dict[str, Any]]:
    """The created sections (empty or not) together with their order, by path."""
    collection = await get_collection_by_name(collection_name)
    async with get_session_factory()() as session:
        rows = (
            (
                await session.execute(
                    select(NoteFolder)
                    .where(NoteFolder.collection_id == collection.id)
                    .order_by(NoteFolder.path)
                )
            )
            .scalars()
            .all()
        )
    return [
        {"path": r.path, "position": r.position, "color": r.color, "icon": r.icon} for r in rows
    ]


async def create_folder(collection_name: str, path: str) -> dict[str, Any]:
    """Create a section — already existing is no error (double creation, two windows)."""
    cleaned = clean_path(path)
    if not cleaned:
        raise ApiError(400, "INVALID_FOLDER", "A folder needs a name")
    collection = await get_collection_by_name(collection_name)
    async with get_session_factory()() as session:
        existing = (
            await session.execute(
                select(NoteFolder).where(
                    NoteFolder.collection_id == collection.id, NoteFolder.path == cleaned
                )
            )
        ).scalar_one_or_none()
        if existing is None:
            session.add(
                NoteFolder(
                    collection_id=collection.id, path=cleaned, created_by=current_end_user.get()
                )
            )
            await session.commit()
    return {"path": cleaned}


async def _notes_under(session: Any, collection_id: uuid.UUID, path: str) -> list[Document]:
    """All notes in the folder and below — also in the trash, so that renaming takes them along."""
    return list(
        (
            await session.execute(
                select(Document).where(
                    Document.collection_id == collection_id,
                    Document.body_md.isnot(None),
                    or_(
                        Document.folder == path,
                        Document.folder.startswith(f"{path}/", autoescape=True),
                    ),
                )
            )
        )
        .scalars()
        .all()
    )


async def delete_folder(collection_name: str, path: str) -> None:
    """Remove an **empty** section. If a note is still in it — also one the
    caller does not see, or one in the trash — it stays: 409, without saying what is
    in it."""
    cleaned = clean_path(path)
    collection = await get_collection_by_name(collection_name)
    async with get_session_factory()() as session:
        if await _notes_under(session, collection.id, cleaned):
            raise ApiError(409, "FOLDER_NOT_EMPTY", "The section still holds notes")
        await session.execute(
            delete(NoteFolder).where(
                NoteFolder.collection_id == collection.id,
                or_(
                    NoteFolder.path == cleaned,
                    NoteFolder.path.startswith(f"{cleaned}/", autoescape=True),
                ),
            )
        )
        await session.commit()


async def rename_folder(collection_name: str, old: str, new: str) -> dict[str, Any]:
    """Rename or move a section — together with subsections, notes and defaults.

    Only if the caller could change **every** affected note; otherwise 403, and nothing
    moves. A note in the trash moves along, so that it does not end up in a folder
    that no longer exists when it is brought back. No versions are created: The path is order, not
    content
    (moving a single note via `update_note` stays as it is)."""
    src, dst = clean_path(old), clean_path(new)
    if not src or not dst:
        raise ApiError(400, "INVALID_FOLDER", "Both folder names are required")
    if src == dst:
        return {"path": dst, "notes": 0}
    if under(dst, src):
        raise ApiError(400, "INVALID_FOLDER", "A section cannot move into itself")
    collection = await get_collection_by_name(collection_name)
    scope, actor = current_principal.get(), current_end_user.get()
    async with get_session_factory()() as session:
        notes = await _notes_under(session, collection.id, src)
        if any(not may_write(n.acl, n.owner, scope, actor) for n in notes):
            raise ApiError(
                403, "FOLDER_HAS_FOREIGN_NOTES", "The section holds notes you may not move"
            )
        for n in notes:
            n.folder = moved(n.folder or "", src, dst)
        folders = (
            (
                await session.execute(
                    select(NoteFolder).where(
                        NoteFolder.collection_id == collection.id,
                        or_(
                            NoteFolder.path == src,
                            NoteFolder.path.startswith(f"{src}/", autoescape=True),
                        ),
                    )
                )
            )
            .scalars()
            .all()
        )
        taken = {
            r
            for r in (
                await session.execute(
                    select(NoteFolder.path).where(NoteFolder.collection_id == collection.id)
                )
            )
            .scalars()
            .all()
        }
        wandernd = {f.path for f in folders}
        # Targets that already exist and do not move along themselves — merging happens there.
        ziele = {
            r.path: r
            for r in (
                await session.execute(
                    select(NoteFolder).where(
                        NoteFolder.collection_id == collection.id,
                        NoteFolder.path.in_(
                            sorted({moved(f.path, src, dst) for f in folders} - wandernd)
                        ),
                    )
                )
            )
            .scalars()
            .all()
        }
        # Shorter paths first and written per row: If a section moves into its parent
        # (`Kunden/Meier` → `Kunden`), `Kunden/Meier` first becomes free before `Kunden/Meier/Meier`
        # moves there — PostgreSQL checks uniqueness per statement.
        for f in sorted(folders, key=lambda row: len(row.path)):
            target = moved(f.path, src, dst)
            ziel = ziele.get(target)
            if ziel is not None:
                # Merging: The target keeps the color and icon it has; what it lacks,
                # it takes field by field from the source (ADR-091).
                ziel.color = ziel.color or f.color
                ziel.icon = ziel.icon or f.icon
                await session.delete(f)
            else:
                f.path = target  # color and icon move along with the row
            await session.flush()
        if not folders and dst not in taken:
            session.add(NoteFolder(collection_id=collection.id, path=dst, created_by=actor))
        policies = (
            (
                await session.execute(
                    select(NoteFolderPolicy).where(
                        NoteFolderPolicy.collection_id == collection.id,
                        or_(
                            NoteFolderPolicy.folder == src,
                            NoteFolderPolicy.folder.startswith(f"{src}/", autoescape=True),
                        ),
                    )
                )
            )
            .scalars()
            .all()
        )
        for p in policies:
            p.folder = moved(p.folder, src, dst)
        await session.commit()
    return {"path": dst, "notes": len(notes)}


async def order_folders(collection_name: str, paths: list[str]) -> None:
    """Set the order of the sections — those named get 0, 1, 2 …; if a row is missing,
    it is created."""
    collection = await get_collection_by_name(collection_name)
    cleaned = [clean_path(p) for p in paths]
    async with get_session_factory()() as session:
        rows = {
            r.path: r
            for r in (
                await session.execute(
                    select(NoteFolder).where(
                        NoteFolder.collection_id == collection.id, NoteFolder.path.in_(cleaned)
                    )
                )
            )
            .scalars()
            .all()
        }
        for index, path in enumerate(cleaned):
            if not path:
                continue
            row = rows.get(path)
            if row is None:
                row = NoteFolder(
                    collection_id=collection.id, path=path, created_by=current_end_user.get()
                )
                session.add(row)
                rows[path] = row
            row.position = float(index)
        await session.commit()


async def set_folder_style(
    collection_name: str, path: str, color: str | None, icon: str | None
) -> dict[str, Any]:
    """Set color and icon of a section — for everyone who uses the collection (ADR-091).

    Both fields are always set; `None` or `""` deletes. If the row is missing (the section is
    only derived from note paths), it is created — like in `order_folders`. Permissions as when
    creating: The presentation of a section is organization, not content."""
    cleaned = clean_path(path)
    if not cleaned:
        raise ApiError(400, "INVALID_FOLDER", "A folder needs a name")
    farbe, zeichen = clean_color(color), clean_icon(icon)
    collection = await get_collection_by_name(collection_name)
    async with get_session_factory()() as session:
        row = (
            await session.execute(
                select(NoteFolder).where(
                    NoteFolder.collection_id == collection.id, NoteFolder.path == cleaned
                )
            )
        ).scalar_one_or_none()
        if row is None:
            row = NoteFolder(
                collection_id=collection.id, path=cleaned, created_by=current_end_user.get()
            )
            session.add(row)
        row.color, row.icon = farbe, zeichen
        await session.commit()
    return {"path": cleaned, "color": farbe, "icon": zeichen}


async def adopt_folder_styles(
    collection_name: str, styles: dict[str, tuple[str | None, str | None]]
) -> None:
    """Take over color and icon from a vault — field by field only where the section has none yet
    (ADR-091). The values have already been checked (`valid_style`); system context like
    `set_order_values`."""
    if not styles:
        return
    collection = await get_collection_by_name(collection_name)
    async with get_session_factory()() as session:
        rows = {
            r.path: r
            for r in (
                await session.execute(
                    select(NoteFolder).where(
                        NoteFolder.collection_id == collection.id,
                        NoteFolder.path.in_(list(styles)),
                    )
                )
            )
            .scalars()
            .all()
        }
        for path, (color, icon) in styles.items():
            row = rows.get(path)
            if row is None:
                row = NoteFolder(
                    collection_id=collection.id, path=path, created_by=current_end_user.get()
                )
                session.add(row)
                rows[path] = row
            row.color = row.color or color
            row.icon = row.icon or icon
        await session.commit()


async def order_notes(
    collection_name: str, folder: str | None, items: list[dict[str, Any]]
) -> dict[str, Any]:
    """Set the order and indentation of the pages of a section.

    `items` in the desired order: `{"id": …, "indent": 0–MAX_INDENT}`. Every named
    note must lie in this folder and be **visible** to the caller — otherwise 404 as
    everywhere, without revealing whether it exists. They need not be allowed to change it: The
    order of a
    section is shared presentation, like the order of the sections; content and
    visibility stay untouched. Notes not named keep their place."""
    target = clean_path(folder) or None
    collection = await get_collection_by_name(collection_name)
    scope = current_principal.get()
    ids = []
    for item in items:
        try:
            ids.append(uuid.UUID(str(item.get("id"))))
        except ValueError as exc:
            raise ApiError(400, "INVALID_ID", "Invalid note id") from exc
    async with get_session_factory()() as session:
        docs = {
            d.id: d
            for d in (
                await session.execute(
                    select(Document).where(
                        Document.collection_id == collection.id,
                        Document.id.in_(ids),
                        Document.deleted_at.is_(None),
                    )
                )
            )
            .scalars()
            .all()
        }
        for index, (doc_id, item) in enumerate(zip(ids, items, strict=True)):
            doc = docs.get(doc_id)
            if doc is None or not scope_allows(scope, doc.acl) or (doc.folder or None) != target:
                raise ApiError(404, "NOTE_NOT_FOUND", "Note not found in this section")
            doc.position = float(index)
            if "indent" in item and item["indent"] is not None:
                indent = int(item["indent"])
                if not 0 <= indent <= MAX_INDENT:
                    raise ApiError(400, "INVALID_INDENT", f"indent must be 0–{MAX_INDENT}")
                # The first page of a section cannot be a subpage — of what?
                doc.indent = 0 if index == 0 else indent
        await session.commit()
    return {"ordered": len(ids)}


async def set_order_values(values: dict[uuid.UUID, tuple[float | None, int]]) -> None:
    """Set place and indentation directly — for the vault import, which runs in system context and
    has just created the notes itself (no permission check, no section reconciliation)."""
    async with get_session_factory()() as session:
        for doc_id, (position, indent) in values.items():
            doc = await session.get(Document, doc_id)
            if doc is not None:
                doc.position = position
                doc.indent = indent
        await session.commit()


def _ids(raw: list[Any]) -> list[uuid.UUID]:
    try:
        return [uuid.UUID(str(x)) for x in raw]
    except ValueError as exc:
        raise ApiError(400, "INVALID_ID", "Invalid note id") from exc


async def move_block(
    collection_name: str,
    ids: list[str],
    folder: str | None,
    items: list[dict[str, Any]],
    scope: str | None = None,
) -> dict[str, Any]:
    """Move a page together with subpages into a section and file it there (ADR-089).

    Subpages are indentation (ADR-067); a page forms a block with the following, more deeply
    indented
    pages. Via `update_note` every page arrived individually and flat in the target (place
    `None`, indentation 0) — the ordering afterwards would have been a second request, and an abort
    in between would have left the block lying flat. Here moving and filing lie in
    **one** transaction.

    `ids` are the moving pages, `items` the whole desired order of the target including them
    (as with `order_notes`). Permissions as with single moving: The caller must be allowed to change
    every moving page,
    otherwise none moves (404, without revealing whether it exists); the
    remaining pages of the target they only need to see. ``scope`` is the area of a notebook: Target
    and moving pages lie in it (as with the bulk action, ADR-078).

    A page whose section changes gets a version, as with single moving
    (`versions` names it, so that an open editor keeps saving against it). Mirror and search
    follow afterwards (`_process_note`) — that is, as with every note, not part of the
    transaction."""
    target = clean_path(folder) or None
    bereich = clean_path(scope) if scope else ""
    if bereich and not under(target, bereich):
        raise ApiError(400, "NOT_IN_SCOPE", "The target folder lies outside this notebook")
    wandern = list(dict.fromkeys(_ids(ids)))
    if not wandern or len(wandern) > BLOCK_MAX:
        raise ApiError(400, "INVALID_SELECTION", f"Between 1 and {BLOCK_MAX} notes per block")
    ordnung = _ids([item.get("id") for item in items])
    if len(set(ordnung)) != len(ordnung) or not set(wandern) <= set(ordnung):
        raise ApiError(400, "INVALID_ORDER", "The order must name every moving note exactly once")
    collection = await get_collection_by_name(collection_name)
    scope_now, actor = current_principal.get(), current_end_user.get()
    vorher: dict[uuid.UUID, dict[str, Any]] = {}
    async with get_session_factory()() as session:
        docs = {
            d.id: d
            for d in (
                await session.execute(
                    select(Document).where(
                        Document.collection_id == collection.id,
                        Document.id.in_(ordnung),
                        Document.deleted_at.is_(None),
                        Document.body_md.isnot(None),
                    )
                )
            )
            .scalars()
            .all()
        }
        for doc_id in wandern:
            doc = docs.get(doc_id)
            if doc is None or not may_write(doc.acl, doc.owner, scope_now, actor):
                raise ApiError(404, "NOTE_NOT_FOUND", "Note not found")
            if bereich and not under(doc.folder, bereich):
                raise ApiError(404, "NOT_IN_SCOPE", "This note is not in this notebook")
        bleiben = set(ordnung) - set(wandern)
        for doc_id in bleiben:
            doc = docs.get(doc_id)
            if doc is None or not scope_allows(scope_now, doc.acl) or doc.folder != target:
                raise ApiError(404, "NOTE_NOT_FOUND", "Note not found in this section")
        for doc_id in wandern:
            doc = docs[doc_id]
            if doc.folder != target:
                vorher[doc_id] = {"title": doc.title, "folder": doc.folder}
                doc.folder = target
        for index, (doc_id, item) in enumerate(zip(ordnung, items, strict=True)):
            doc = docs[doc_id]
            doc.position = float(index)
            indent = item.get("indent")
            if indent is None:
                indent = 0 if doc_id in vorher else doc.indent
            if not 0 <= int(indent) <= MAX_INDENT:
                raise ApiError(400, "INVALID_INDENT", f"indent must be 0–{MAX_INDENT}")
            # The first page of a section cannot be a subpage.
            doc.indent = 0 if index == 0 else int(indent)
        # The new version per page — the editor of an open page keeps saving against it.
        fassungen = {str(d): await _snapshot_note(session, docs[d]) for d in vorher}
        await session.commit()
        nachher = {d: (docs[d].title, docs[d].body_md or "") for d in vorher}
    for doc_id, previous in vorher.items():
        title, body = nachher[doc_id]
        await _process_note(collection, doc_id, title, body, False, previous)
    return {"moved": len(vorher), "ordered": len(ordnung), "versions": fassungen}
