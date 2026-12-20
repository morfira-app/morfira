"""Switchable mirroring of the data as a vault directory (K12, §6.4).

The mirror is **no second store** but an output: PostgreSQL remains the leading
source, the folder is its readable version — versionable with git, openable with Obsidian, in
case of doubt with a text editor. Exactly **one** writer (this process), so no
conflict logic is needed; the way back is the explicit re-import, no background automation.

Two rules carry the module:

**A broken mirror must not prevent saving.** It is switchable and optional; if a
full file system or a wrongly set directory were a reason not to save a note,
a convenience would have been turned into an operational hazard. Errors are logged, not
raised.

**The mirror uses the same paths as the export** (`notes_vault`), including cleanup and
root check — otherwise two ideas of where a note lies drift apart.
"""

import asyncio
import logging
import pathlib
import uuid
from typing import Any

from app.db.settings_service import get_settings_service
from app.knowledge.attachments import list_attachments, read_attachment
from app.knowledge.notes import slugify
from app.knowledge.notes_vault import (
    ATTACHMENT_DIR,
    _resolved_within,
    _write,
    safe_relative,
    safe_segment,
)

logger = logging.getLogger(__name__)

#: Switch and target of the mirroring.
MIRROR_ENABLED = "notes_mirror_enabled"
MIRROR_DIR = "notes_mirror_dir"


def mirror_root() -> pathlib.Path | None:
    """The mirror directory — or ``None`` if mirroring is off."""
    settings = get_settings_service()
    if not settings.get_bool(MIRROR_ENABLED, False):
        return None
    directory = (settings.get_str(MIRROR_DIR, "") or "").strip()
    if not directory:
        logger.warning("mirror enabled but %s is empty — nothing written", MIRROR_DIR)
        return None
    return pathlib.Path(directory)


def note_relative(note: dict[str, Any]) -> pathlib.PurePosixPath:
    """Where a note lies in the mirror — the same rule as in the export."""
    return safe_relative(note.get("folder"), f"{safe_segment(note.get('title') or '', 'notiz')}.md")


def attachment_relative(note: dict[str, Any], filename: str) -> pathlib.PurePosixPath:
    slug = safe_segment(slugify(note.get("title") or "") or "notiz")
    return pathlib.PurePosixPath(ATTACHMENT_DIR, slug, safe_segment(filename, "datei"))


def _remove(path: pathlib.Path) -> None:
    path.unlink(missing_ok=True)
    # Empty folders get cleaned up too — a mirror full of empty directories would be misleading.
    for parent in path.parents:
        try:
            parent.rmdir()
        except OSError:
            break


async def mirror_note(note: dict[str, Any], previous: dict[str, Any] | None = None) -> None:
    """Write a note into the mirror (with attachments); clean up a moved version.

    ``previous`` is the state **before** the change: After a rename or a move
    the old file would otherwise stay in the mirror and the data would have the note twice."""
    root = mirror_root()
    if root is None:
        return
    try:
        relative = note_relative(note)
        await asyncio.to_thread(_write, _resolved_within(root, relative), note.get("body_md") or "")

        for meta in await list_attachments(uuid.UUID(str(note["id"]))):
            data, _, filename = await read_attachment(uuid.UUID(str(meta["id"])))
            target = _resolved_within(root, attachment_relative(note, filename))
            await asyncio.to_thread(_write, target, data)

        if previous is not None:
            old = note_relative(previous)
            if old != relative:
                await asyncio.to_thread(_remove, root / old)
    except Exception:  # pragma: no cover - defensiv, siehe Modul-Docstring
        logger.exception(
            "mirroring note %s failed — the database stays authoritative", note.get("id")
        )


async def mirror_remove(note: dict[str, Any]) -> None:
    """Remove a deleted note from the mirror — together with its attachments."""
    root = mirror_root()
    if root is None:
        return
    try:
        await asyncio.to_thread(_remove, root / note_relative(note))
        slug = safe_segment(slugify(note.get("title") or "") or "notiz")
        folder = root / ATTACHMENT_DIR / slug
        for path in await asyncio.to_thread(
            lambda: sorted(folder.glob("*")) if folder.is_dir() else []
        ):
            await asyncio.to_thread(_remove, path)
    except Exception:  # pragma: no cover - defensiv
        logger.exception("removing note %s from the mirror failed", note.get("id"))
