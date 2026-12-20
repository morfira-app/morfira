"""Structure proposals: folders, tags, overview notes — proposed, never directly.

Core ADR-081. After an import, hundreds of notes sit in
one folder. A model can help to order them: groups into subfolders, missing tags, an overview
per topic. But **a model does not change existing data.** It proposes; a human accepts item by
item.

- **The material** (`structure_material`): per note title, folder, tags, headings and the start
  of the text — only what the caller sees, and capped (`MATERIAL_MAX`). The model call is made
  by the caller (in the apps at the one choke point with approval, quota and run record).
- **The proposal** (`create_structure_proposal`): items of the kinds ``move``, ``tag`` and
  ``overview``. Every item is checked on creation — only visible notes from the folder, targets
  in the folder, valid tags, free titles. What does not fit drops out and is counted; a model
  also invents identifiers.
- **Accepting** runs through the normal paths: moving and tags through the bulk action
  (ADR-078, checked per note, tag in the text), an overview through ``create_note``. An overview
  carries text from the model — accepting it is an approval (ADR-025) and requires the approval
  role; the note keeps ``origin = agent`` (K9).
"""

import re
import uuid
from datetime import UTC, datetime
from typing import Any

from sqlalchemy import select, update

from app.core.errors import ApiError
from app.db.database import get_session_factory
from app.db.models import Document, StructureProposal
from app.knowledge.acl import current_end_user, current_principal, scope_allows
from app.knowledge.note_structure import clean_path, under
from app.knowledge.notes import (
    create_note,
    list_notes,
    may_approve,
    parse_frontmatter,
    slugify,
)
from app.knowledge.retriever import get_collection_by_name
from app.knowledge.tag_admin import bulk, tag_overview, valid_tag

#: At most this many notes does the material carry — a proposal is a morsel, not a big job.
MATERIAL_MAX = 120
#: This many characters from the start of a note.
EXCERPT_CHARS = 300
#: Limits per proposal and item.
ITEMS_MAX = 60
NOTES_PER_ITEM_MAX = 50
INTRO_MAX = 4000

KINDS = ("move", "tag", "overview")

_SPACE = re.compile(r"\s+")


def _excerpt(body_md: str) -> str:
    _, content = parse_frontmatter(body_md)
    return _SPACE.sub(" ", content).strip()[:EXCERPT_CHARS]


async def _visible_notes(collection_name: str, folder: str) -> list[dict[str, Any]]:
    rows = await list_notes(collection_name)
    return [r for r in rows if not folder or under(r.get("folder"), folder)]


async def structure_material(
    collection_name: str, folder: str | None = None, limit: int = MATERIAL_MAX
) -> dict[str, Any]:
    """What a model needs to order a folder — only visible things."""
    scope = clean_path(folder)
    rows = await _visible_notes(collection_name, scope)
    rows.sort(key=lambda r: (r.get("folder") or "", r["title"].casefold()))
    chosen = rows[: max(1, min(limit, MATERIAL_MAX))]
    async with get_session_factory()() as session:
        found = (
            await session.execute(
                select(Document.id, Document.body_md).where(
                    Document.id.in_([uuid.UUID(r["id"]) for r in chosen])
                )
            )
        ).all()
    bodies: dict[uuid.UUID, str] = {row.id: row.body_md or "" for row in found}
    notes = [
        {
            "id": r["id"],
            "title": r["title"],
            "folder": r.get("folder"),
            "tags": r.get("tags") or [],
            "headings": (r.get("headings") or [])[:12],
            "excerpt": _excerpt(bodies.get(uuid.UUID(r["id"])) or ""),
        }
        for r in chosen
    ]
    folders = sorted({r.get("folder") or "" for r in rows})
    return {
        "folder": scope,
        "notes": notes,
        "total": len(rows),
        "truncated": len(rows) > len(chosen),
        "folders": folders,
        "tags": await tag_overview(collection_name, scope or None),
    }


def _clean_item(
    raw: Any, visible: dict[str, dict[str, Any]], scope: str, taken: set[str]
) -> dict[str, Any] | str:
    """An item in checked form — or the reason why it drops out."""
    if not isinstance(raw, dict):
        return "kein Posten"
    kind = raw.get("kind")
    if kind not in KINDS:
        return f"unbekannte Art {kind!r}"
    ids = [str(i) for i in raw.get("note_ids") or [] if str(i) in visible]
    ids = list(dict.fromkeys(ids))[:NOTES_PER_ITEM_MAX]
    reason = str(raw.get("reason") or "").strip()[:1000]
    item: dict[str, Any] = {"kind": kind, "note_ids": ids, "reason": reason, "status": "open"}
    if kind == "move":
        try:
            target = clean_path(str(raw.get("folder") or ""))
        except ApiError:
            return "Ordner ungültig"
        if scope and not under(target or None, scope):
            return "Ordner außerhalb des Bereichs"
        ids = [i for i in ids if (visible[i].get("folder") or "") != target]
        if not ids:
            return "nichts zu verschieben"
        item.update(note_ids=ids, folder=target)
    elif kind == "tag":
        try:
            tag = valid_tag(str(raw.get("tag") or ""))
        except ApiError:
            return "Schlagwort ungültig"
        folded = tag.casefold()
        ids = [i for i in ids if folded not in {t.casefold() for t in visible[i].get("tags") or []}]
        if not ids:
            return "alle tragen es schon"
        item.update(note_ids=ids, tag=tag)
    else:
        title = str(raw.get("title") or "").strip()[:255]
        if not title or slugify(title) in taken:
            return "Titel leer oder vergeben"
        if len(ids) < 2:
            return "eine Übersicht braucht mindestens zwei Notizen"
        try:
            target = clean_path(str(raw.get("folder") or scope))
        except ApiError:
            return "Ordner ungültig"
        if scope and not under(target or None, scope):
            return "Ordner außerhalb des Bereichs"
        taken.add(slugify(title))
        item.update(title=title, folder=target, intro=str(raw.get("intro") or "")[:INTRO_MAX])
    return item


async def _taken_titles(collection_id: uuid.UUID) -> set[str]:
    async with get_session_factory()() as session:
        uris = (
            (
                await session.execute(
                    select(Document.uri).where(Document.collection_id == collection_id)
                )
            )
            .scalars()
            .all()
        )
    return {u.removeprefix("note://") for u in uris}


async def create_structure_proposal(
    collection_name: str, folder: str | None, items: list[Any], model: str | None = None
) -> dict[str, Any]:
    """Create a proposal — checked items, rejected ones counted and justified."""
    collection = await get_collection_by_name(collection_name)
    scope = clean_path(folder)
    if len(items) > ITEMS_MAX:
        items = items[:ITEMS_MAX]
    visible = {r["id"]: r for r in await _visible_notes(collection_name, scope)}
    taken = await _taken_titles(collection.id)
    kept: list[dict[str, Any]] = []
    dropped: list[str] = []
    for raw in items:
        result = _clean_item(raw, visible, scope, taken)
        if isinstance(result, str):
            dropped.append(result)
        else:
            result["index"] = len(kept)
            kept.append(result)
    if not kept:
        raise ApiError(422, "NO_VALID_ITEMS", "None of the proposed items fits this folder")
    async with get_session_factory()() as session:
        row = StructureProposal(
            collection_id=collection.id,
            folder=scope,
            author=current_end_user.get(),
            model=(model or "")[:200] or None,
            items=kept,
        )
        session.add(row)
        await session.commit()
        await session.refresh(row)
    view = await _view(row)
    view["dropped"] = dropped
    return view


async def _titles(ids: set[str]) -> dict[str, str]:
    """Titles of the notes the caller sees — no proposal names the others."""
    if not ids:
        return {}
    async with get_session_factory()() as session:
        rows = (
            await session.execute(
                select(Document.id, Document.title, Document.acl).where(
                    Document.id.in_([uuid.UUID(i) for i in ids]),
                    Document.deleted_at.is_(None),
                )
            )
        ).all()
    scope = current_principal.get()
    return {str(r.id): r.title for r in rows if scope_allows(scope, r.acl)}


async def _view(row: StructureProposal) -> dict[str, Any]:
    items = list(row.items or [])
    titles = await _titles({i for item in items for i in item.get("note_ids") or []})
    out = []
    for item in items:
        notes = [{"id": i, "title": titles[i]} for i in item.get("note_ids") or [] if i in titles]
        out.append(
            {
                **{k: v for k, v in item.items() if k != "note_ids"},
                "notes": notes,
                "hidden": len(item.get("note_ids") or []) - len(notes),
            }
        )
    return {
        "id": str(row.id),
        "folder": row.folder,
        "status": row.status,
        "origin": row.origin,
        "author": row.author,
        "model": row.model,
        "items": out,
        "created_at": row.created_at.isoformat() if row.created_at else None,
    }


async def _load(proposal_id: uuid.UUID) -> StructureProposal:
    async with get_session_factory()() as session:
        row = await session.get(StructureProposal, proposal_id)
    if row is None:
        raise ApiError(404, "STRUCTURE_PROPOSAL_NOT_FOUND", "Structure proposal not found")
    return row


async def get_structure_proposal(proposal_id: uuid.UUID) -> dict[str, Any]:
    return await _view(await _load(proposal_id))


async def list_structure_proposals(
    collection_name: str, folder: str | None = None, status: str | None = "open"
) -> list[dict[str, Any]]:
    """The proposals of an area, newest first; with ``folder`` those for this folder and
    below."""
    collection = await get_collection_by_name(collection_name)
    scope = clean_path(folder)
    query = select(StructureProposal).where(StructureProposal.collection_id == collection.id)
    if status:
        query = query.where(StructureProposal.status == status)
    async with get_session_factory()() as session:
        rows = list(
            (await session.execute(query.order_by(StructureProposal.created_at.desc())))
            .scalars()
            .all()
        )
    rows = [r for r in rows if not scope or under(r.folder or None, scope)]
    return [await _view(r) for r in rows[:20]]


async def _overview_body(item: dict[str, Any], titles: dict[str, str]) -> str:
    links = "\n".join(f"- [[{titles[i]}]]" for i in item["note_ids"] if i in titles)
    intro = (item.get("intro") or "").strip()
    return f"{intro}\n\n{links}\n" if intro else f"{links}\n"


async def _set_item(
    proposal_id: uuid.UUID, index: int, expect: str, values: dict[str, Any]
) -> StructureProposal:
    """Toggle an item — only if it is in the expected state (otherwise 409). The row is locked
    in the process: two simultaneous "accept" clicks do not run an item twice."""
    async with get_session_factory()() as session:
        stored = (
            await session.execute(
                select(StructureProposal)
                .where(StructureProposal.id == proposal_id)
                .with_for_update()
            )
        ).scalar_one_or_none()
        if stored is None:
            raise ApiError(404, "STRUCTURE_PROPOSAL_NOT_FOUND", "Structure proposal not found")
        current = [dict(i) for i in stored.items or []]
        if index < 0 or index >= len(current):
            raise ApiError(404, "STRUCTURE_ITEM_NOT_FOUND", "No such item")
        if current[index].get("status") != expect:
            raise ApiError(409, "STRUCTURE_ITEM_DECIDED", "This item was already decided")
        current[index].update(values)
        stored.items = current
        stored.status = (
            "closed"
            if all(i.get("status") in ("accepted", "rejected") for i in current)
            else "open"
        )
        await session.commit()
        await session.refresh(stored)
        return stored


async def decide_item(proposal_id: uuid.UUID, index: int, accept: bool) -> dict[str, Any]:
    """Accept or reject an item. Accepting runs through the normal paths; what fails on
    individual notes is in the item's result."""
    decided = {"decided_by": current_end_user.get(), "decided_at": datetime.now(UTC).isoformat()}
    if not accept:
        return await _view(
            await _set_item(proposal_id, index, "open", {"status": "rejected", **decided})
        )
    row = await _set_item(proposal_id, index, "open", {"status": "running"})
    item = dict((row.items or [])[index])
    try:
        result = await _execute(row, item)
    except Exception:
        await _set_item(proposal_id, index, "running", {"status": "open"})
        raise
    return await _view(
        await _set_item(
            proposal_id, index, "running", {"status": "accepted", "result": result, **decided}
        )
    )


async def _execute(row: StructureProposal, item: dict[str, Any]) -> dict[str, Any]:
    """What "accept" means for an item — through the normal paths."""
    ids = [uuid.UUID(i) for i in item["note_ids"]]
    if item["kind"] == "move":
        return await bulk(ids, "move", folder=item["folder"], scope=row.folder or None)
    if item["kind"] == "tag":
        return await bulk(ids, "tag_add", tag=item["tag"], scope=row.folder or None)
    if not may_approve():
        raise ApiError(
            403,
            "APPROVAL_REQUIRED",
            "An overview carries text written by a model — accepting it is an approval",
        )
    titles = await _titles(set(item["note_ids"]))
    note = await create_note(
        await _collection_name(row.collection_id),
        item["title"],
        await _overview_body(item, titles),
        "shared",
        item.get("folder") or None,
    )
    async with get_session_factory()() as session:
        await session.execute(
            update(Document)
            .where(Document.id == uuid.UUID(note["id"]))
            .values(
                origin="agent",
                reviewed_by=current_end_user.get(),
                reviewed_at=datetime.now(UTC),
            )
        )
        await session.commit()
    return {"note_id": note["id"]}


async def _collection_name(collection_id: uuid.UUID) -> str:
    from app.db.models import Collection

    async with get_session_factory()() as session:
        collection = await session.get(Collection, collection_id)
    if collection is None:
        raise ApiError(404, "COLLECTION_NOT_FOUND", "Collection not found")
    return collection.name
