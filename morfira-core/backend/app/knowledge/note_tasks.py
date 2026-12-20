"""Tasks in the knowledge: open `- [ ]` across all visible notes (notebook, ADR-068).

A task is a Markdown line `- [ ] …` in a note — no record of its own, no
second system next to the text. The overview reads it from the text, ticking it off changes
**exactly this
line** and saves like any other change (version, permissions, links), and only if the
line still reads as the overview showed it: If someone has changed the text in the meantime,
Core says so instead of ticking off another line.
"""

from __future__ import annotations

import re
import uuid
from typing import Any

from sqlalchemy import select

from app.core.errors import ApiError
from app.db.database import get_session_factory
from app.db.models import Document
from app.knowledge.acl import current_principal, scope_allows
from app.knowledge.retriever import get_collection_by_name

#: `- [ ] Text`, `* [x] Text`, `1. [ ] Text` — indented or not.
TASK_RE = re.compile(r"^(\s*(?:[-*+]|\d+[.)])\s+\[)([ xX])(\]\s+)(.*)$")
_FENCE_RE = re.compile(r"^\s*(```|~~~)")
#: No overview shows more; whoever has a thousand open tasks needs a different tool.
MAX_TASKS = 500


def tasks_in(body: str) -> list[dict[str, Any]]:
    """The tasks of a text (pure): line number (from 0), text, done — nothing in the code."""
    out: list[dict[str, Any]] = []
    im_code = False
    for index, line in enumerate((body or "").splitlines()):
        if _FENCE_RE.match(line):
            im_code = not im_code
            continue
        if im_code:
            continue
        m = TASK_RE.match(line)
        if m and m.group(4).strip():
            out.append({"line": index, "text": m.group(4).strip(), "done": m.group(2) != " "})
    return out


def toggle_line(body: str, line: int, text: str, done: bool) -> str:
    """Set the line `line` to done/open — only if it is still the task `text`
    (pure).

    Otherwise `ValueError`: The text has changed since the overview, and ticking off
    another line would be worse than nothing."""
    zeilen = (body or "").split("\n")
    if not 0 <= line < len(zeilen):
        raise ValueError("line out of range")
    m = TASK_RE.match(zeilen[line].rstrip("\r"))
    if not m or m.group(4).strip() != text.strip():
        raise ValueError("line changed")
    ende = "\r" if zeilen[line].endswith("\r") else ""
    zeilen[line] = f"{m.group(1)}{'x' if done else ' '}{m.group(3)}{m.group(4)}{ende}"
    return "\n".join(zeilen)


async def open_tasks(collection_name: str, folder: str | None = None) -> list[dict[str, Any]]:
    """Open tasks in all notes the caller sees — by note title, then line.

    `folder` narrows to a folder and everything below it (the notebook with area)."""
    collection = await get_collection_by_name(collection_name)
    scope = current_principal.get()
    async with get_session_factory()() as session:
        query = select(Document).where(
            Document.collection_id == collection.id,
            Document.body_md.isnot(None),
            Document.deleted_at.is_(None),
            Document.status != "draft",
            Document.body_md.contains("["),
        )
        if folder:
            query = query.where(
                (Document.folder == folder)
                | Document.folder.startswith(f"{folder}/", autoescape=True)
            )
        docs = (await session.execute(query.order_by(Document.title))).scalars().all()
    out: list[dict[str, Any]] = []
    for doc in docs:
        if not scope_allows(scope, doc.acl):
            continue
        for task in tasks_in(doc.body_md or ""):
            if task["done"]:
                continue
            out.append(
                {
                    "id": str(doc.id),
                    "title": doc.title,
                    "folder": doc.folder,
                    "line": task["line"],
                    "text": task["text"],
                }
            )
            if len(out) >= MAX_TASKS:
                return out
    return out


async def toggle_task(document_id: uuid.UUID, line: int, text: str, done: bool) -> dict[str, Any]:
    """Tick off a task or reopen it — via `update_note`, so with version and
    permissions."""
    from app.knowledge.notes import read_note, update_note

    note = await read_note(document_id)
    try:
        neu = toggle_line(note["body_md"] or "", line, text, done)
    except ValueError as exc:
        raise ApiError(
            409, "TASK_CHANGED", "The task changed meanwhile — reload and try again"
        ) from exc
    return await update_note(document_id, neu, base_version=note.get("version"))
