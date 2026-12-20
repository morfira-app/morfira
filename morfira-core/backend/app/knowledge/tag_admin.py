"""Cleaning up after an import: manage tags, several notes at once (Core ADR-078).

After a move, hundreds of notes sit in
``Import/<Vault>``, and the tags have grown: ``#Projekt`` next to ``#projekte``, ``#todo``
next to ``#aufgabe``. Cleaning up then means changing many notes the same way.

**The text stays the truth** (ADR-076). ``documents.tags`` is derived; renaming a tag therefore
means changing the **text** of every affected note — ``tags:`` in the frontmatter and
``#schlagwort`` in the text — through the normal write path (`update_note`: version, permissions,
base version, embedding of only the changed sections).

**Replace, then prove** (as with renaming anchors, ADR-063): in the frontmatter only the
``tags`` entry is rewritten, the rest of the header stays character for character. Afterwards it
is read back: the header must have stayed the same except for ``tags``, and the note's tags must
be exactly the expected ones. Otherwise the note stays untouched and is named — better not to
touch a note than to silently change something else about it.

**In portions instead of in the background.** A portion is at most `BATCH` notes in size and fits
into one request (Apps connector: 20 s); rename and remove report ``remaining``, and the caller
asks again until nothing is left. That works because a renamed note no longer carries the old
tag — so the same call can be repeated any number of times.
"""

import re
import uuid
from typing import Any

import yaml

from app.core.errors import ApiError
from app.knowledge.note_structure import under
from app.knowledge.notes import (
    _INLINE_TAG,
    _tags_from,
    delete_note,
    inline_tags,
    list_notes,
    note_tags,
    read_note,
    split_code_segments,
    update_note,
)
from app.knowledge.stewardship_actions import assign_steward

#: Maximum number of notes per request — for rename, remove and bulk actions.
BATCH = 25
#: Maximum number of identifiers in a bulk action.
BULK_MAX = 50

BULK_ACTIONS = ("move", "delete", "tag_add", "tag_remove", "steward")

_FRONTMATTER = re.compile(r"^(---[ \t]*\n)(.*?)(\n---[ \t]*(?:\n|$))", re.DOTALL)


# --- Regeln (rein) -------------------------------------------------------------------------------


def valid_tag(raw: str) -> str:
    """A tag as it may appear in the text — otherwise 400. The same rule as when reading
    (`inline_tags`): what is accepted here, the note will also read back as a tag afterwards."""
    tag = (raw or "").strip().lstrip("#").strip()
    if not tag or inline_tags(f"#{tag}") != [tag]:
        raise ApiError(
            400,
            "INVALID_TAG",
            "A tag is letters, digits, '_', '-' and '/', with at least one letter",
        )
    return tag


def _fold(tag: str) -> str:
    return tag.casefold()


def _dedup(tags: list[str]) -> list[str]:
    seen: set[str] = set()
    out: list[str] = []
    for tag in tags:
        if _fold(tag) not in seen:
            seen.add(_fold(tag))
            out.append(tag)
    return out


def _renamed(tag: str, old: str, new: str) -> str:
    """``tag`` after renaming ``old`` to ``new`` — nested ones follow
    (``projekt/alpha`` → ``vorhaben/alpha``), as in Obsidian."""
    if _fold(tag) == _fold(old):
        return new
    if _fold(tag).startswith(_fold(old) + "/"):
        return new + tag[len(old) :]
    return tag


def carries(tags: list[str], tag: str, nested: bool) -> bool:
    """Does a note carry the tag (and with ``nested`` one below it)?"""
    wanted = _fold(tag)
    return any(_fold(t) == wanted or (nested and _fold(t).startswith(wanted + "/")) for t in tags)


def _list_line(key: str, values: list[str]) -> str:
    return f"{key}: " + yaml.safe_dump(values, default_flow_style=True, allow_unicode=True).strip()


def _key_region(lines: list[str], key: str) -> tuple[int, int] | None:
    """Where the entry ``key`` is in the header: the line with the key and the indented lines or
    lines beginning with ``-`` after it (block list)."""
    pattern = re.compile(rf"^{re.escape(key)}[ \t]*:")
    for start, line in enumerate(lines):
        if pattern.match(line):
            end = start + 1
            while end < len(lines) and lines[end][:1] in (" ", "\t", "-"):
                end += 1
            return start, end
    return None


def set_frontmatter_tags(body_md: str, tags: list[str]) -> str:
    """Set ``tags`` in the frontmatter to ``tags`` — and nothing else (otherwise ``ValueError``)."""
    return set_frontmatter_list(body_md, "tags", tags)


def set_frontmatter_list(body_md: str, key: str, values: list[str]) -> str:
    """Set the entry ``key`` in the frontmatter to the list ``values`` (empty = remove) — and
    nothing else: replace, then prove (``ValueError`` if the rest of the header changed).
    Also for ``aliases`` when merging (Core ADR-079)."""
    match = _FRONTMATTER.match(body_md or "")
    if not match:
        if not values:
            return body_md
        return f"---\n{_list_line(key, values)}\n---\n{body_md or ''}"
    try:
        meta = yaml.safe_load(match.group(2)) or {}
    except yaml.YAMLError as exc:
        raise ValueError("the frontmatter does not parse") from exc
    if not isinstance(meta, dict):
        raise ValueError("the frontmatter is not a mapping")
    expected = {k: v for k, v in meta.items() if k != key}
    if values:
        expected[key] = values

    lines = match.group(2).split("\n")
    region = _key_region(lines, key)
    if region is None:
        lines = [*lines, _list_line(key, values)] if values else lines
    else:
        start, end = region
        lines = [*lines[:start], *([_list_line(key, values)] if values else []), *lines[end:]]
    block = "\n".join(lines)
    try:
        proven = yaml.safe_load(block) or {}
    except yaml.YAMLError as exc:
        raise ValueError("the frontmatter no longer parses") from exc
    if proven != expected:
        raise ValueError(f"changing '{key}' would touch more of the frontmatter")
    return body_md[: match.start(2)] + block + body_md[match.end(2) :]


def _split(body_md: str) -> tuple[str, str]:
    """Header (including separators) and content — as `parse_frontmatter` cuts it."""
    match = _FRONTMATTER.match(body_md or "")
    if not match:
        return "", body_md or ""
    return body_md[: match.end()], body_md[match.end() :]


def _frontmatter_tags(body_md: str) -> list[str]:
    match = _FRONTMATTER.match(body_md or "")
    if not match:
        return []
    try:
        meta = yaml.safe_load(match.group(2))
    except yaml.YAMLError:
        return []
    return _tags_from(meta) if isinstance(meta, dict) else []


def _inline_sub(content: str, replace: Any) -> str:
    """Replace every ``#schlagwort`` outside of code with ``replace(match)``."""
    return "".join(
        segment if is_code else _INLINE_TAG.sub(replace, segment)
        for is_code, segment in split_code_segments(content)
    )


def _prove(body_md: str, expected: list[str]) -> str:
    if {_fold(t) for t in note_tags(body_md)} != {_fold(t) for t in expected}:
        raise ValueError("the tags of the note would not be the expected ones")
    return body_md


def rename_tag_in(body_md: str, old: str, new: str) -> str | None:
    """The text with ``old`` → ``new`` (frontmatter and text, nested ones included); ``None`` =
    does not carry the tag. A target that already exists merges."""
    before = note_tags(body_md)
    if not carries(before, old, nested=True):
        return None
    head = _frontmatter_tags(body_md)
    body = body_md
    if carries(head, old, nested=True):
        body = set_frontmatter_tags(body, _dedup([_renamed(t, old, new) for t in head]))
    top, content = _split(body)

    def replace(match: re.Match[str]) -> str:
        tag = match.group(1)
        renamed = _renamed(tag, old, new)
        return match.group(0) if renamed == tag else f"#{renamed}"

    return _prove(top + _inline_sub(content, replace), [_renamed(t, old, new) for t in before])


def _is_tag_line(line: str) -> bool:
    tokens = line.split()
    return bool(tokens) and all(_INLINE_TAG.fullmatch(token) for token in tokens)


def remove_tag_in(body_md: str, tag: str) -> str | None:
    """The text without the tag ``tag`` (exactly this one only); ``None`` = does not carry it.

    In the frontmatter the entry drops out. In the text: if ``#tag`` is in a line that consists
    only of tags (the typical closing line ``#projekt #kunde``), it drops out — along with an
    empty line. If it is in a sentence ("Besprechung zum #projekt"), only the ``#`` drops out: the
    text belongs to the human, and without the word the sentence would be a different one."""
    before = note_tags(body_md)
    if not carries(before, tag, nested=False):
        return None
    head = _frontmatter_tags(body_md)
    body = body_md
    if carries(head, tag, nested=False):
        body = set_frontmatter_tags(body, [t for t in head if _fold(t) != _fold(tag)])
    top, content = _split(body)

    def is_it(match: re.Match[str]) -> bool:
        return _fold(match.group(1)) == _fold(tag)

    def other(token: str) -> bool:
        return _fold(token.lstrip("#")) != _fold(tag)

    out: list[str] = []
    for is_code, segment in split_code_segments(content):
        if is_code:
            out.append(segment)
            continue
        lines = segment.split("\n")
        kept: list[str] = []
        for line in lines:
            if _is_tag_line(line) and any(is_it(m) for m in _INLINE_TAG.finditer(line)):
                rest = [t for t in line.split() if other(t)]
                if rest:
                    kept.append(" ".join(rest))
                continue
            kept.append(_INLINE_TAG.sub(lambda m: m.group(1) if is_it(m) else m.group(0), line))
        out.append("\n".join(kept))
    return _prove(top + "".join(out), [t for t in before if _fold(t) != _fold(tag)])


def add_tag_in(body_md: str, tag: str) -> str | None:
    """The text with ``tag`` in the frontmatter; ``None`` = already carries it."""
    before = note_tags(body_md)
    if carries(before, tag, nested=False):
        return None
    body = set_frontmatter_tags(body_md, [*_frontmatter_tags(body_md), tag])
    return _prove(body, [*before, tag])


# --- Across the existing data --------------------------------------------------------------------


async def _in_scope(collection_name: str, folder: str | None) -> list[dict[str, Any]]:
    """The visible notes of the area, limited to ``folder`` and below."""
    rows = await list_notes(collection_name)
    scope = (folder or "").strip("/ ")
    return [r for r in rows if not scope or under(r.get("folder"), scope)]


async def tag_overview(collection_name: str, folder: str | None = None) -> list[dict[str, Any]]:
    """Every tag with the number of its notes — upper/lower case is one, the first spelling
    counts. Only visible notes; what the caller does not see does not count."""
    counts: dict[str, list[Any]] = {}
    for row in await _in_scope(collection_name, folder):
        for tag in row.get("tags") or []:
            entry = counts.setdefault(_fold(tag), [tag, 0])
            entry[1] += 1
    return [
        {"tag": tag, "count": count}
        for tag, count in sorted(counts.values(), key=lambda e: _fold(e[0]))
    ]


async def _rewrite(document_id: uuid.UUID, change: Any) -> bool:
    """Change a note through the normal path; ``False`` = nothing to do."""
    note = await read_note(document_id)
    body = change(note["body_md"] or "")
    if body is None:
        return False
    await update_note(document_id, body, base_version=note["version"])
    return True


def _failure(row: dict[str, Any], error: Exception) -> dict[str, Any]:
    if isinstance(error, ApiError):
        return {
            "id": row["id"],
            "title": row.get("title"),
            "code": error.code,
            "message": error.message,
        }
    return {
        "id": row["id"],
        "title": row.get("title"),
        "code": "TAG_UNPROVEN",
        "message": "Die Schlagworte ließen sich nicht eindeutig umschreiben",
    }


async def _sweep(
    collection_name: str, folder: str | None, wanted: str, nested: bool, change: Any
) -> dict[str, Any]:
    candidates = [
        r
        for r in await _in_scope(collection_name, folder)
        if carries(r.get("tags") or [], wanted, nested)
    ]
    changed, failed = 0, []
    for row in candidates:
        if changed >= BATCH:
            break
        try:
            if await _rewrite(uuid.UUID(row["id"]), change):
                changed += 1
        except (ApiError, ValueError) as error:
            failed.append(_failure(row, error))
    return {
        "changed": changed,
        "failed": failed,
        "remaining": max(0, len(candidates) - changed - len(failed)),
    }


async def rename_tag(
    collection_name: str, old: str, new: str, folder: str | None = None
) -> dict[str, Any]:
    """Rename a tag in the area — one portion; ``remaining`` > 0 means: once more.
    If ``new`` already exists, both are merged."""
    old, new = valid_tag(old), valid_tag(new)
    if old == new:
        raise ApiError(400, "TAG_UNCHANGED", "The new tag is the old one")
    return await _sweep(
        collection_name, folder, old, True, lambda body: rename_tag_in(body, old, new)
    )


async def remove_tag(collection_name: str, tag: str, folder: str | None = None) -> dict[str, Any]:
    """Remove a tag in the area — one portion, like `rename_tag`."""
    tag = valid_tag(tag)
    return await _sweep(collection_name, folder, tag, False, lambda body: remove_tag_in(body, tag))


async def bulk(
    ids: list[uuid.UUID],
    action: str,
    *,
    folder: str | None = None,
    tag: str | None = None,
    steward_user: str | None = None,
    steward_group: str | None = None,
    scope: str | None = None,
) -> dict[str, Any]:
    """The same change to several notes (S1) — each through its normal path and with its own
    permission check. What fails costs only itself and is named.

    ``scope`` is the area of a notebook: a note outside is not touched
    (``NOT_IN_SCOPE``), and moving goes only there. Otherwise a notebook "Kunden" could change a
    note from "Personal" by identifier."""
    if action not in BULK_ACTIONS:
        raise ApiError(400, "INVALID_ACTION", f"action must be one of {list(BULK_ACTIONS)}")
    if not ids or len(ids) > BULK_MAX:
        raise ApiError(400, "INVALID_SELECTION", f"Between 1 and {BULK_MAX} notes per call")
    if action == "move" and folder is None:
        raise ApiError(400, "FOLDER_REQUIRED", "Moving needs a folder ('' = top level)")
    bereich = (scope or "").strip("/ ")
    if action == "move" and bereich and not under((folder or "").strip("/ ") or None, bereich):
        raise ApiError(400, "NOT_IN_SCOPE", "The target folder lies outside this notebook")
    wanted = valid_tag(tag or "") if action in ("tag_add", "tag_remove") else ""

    done: list[str] = []
    failed: list[dict[str, Any]] = []
    for document_id in dict.fromkeys(ids):
        row: dict[str, Any] = {"id": str(document_id)}
        try:
            note = await read_note(document_id)
            row["title"] = note["title"]
            # A note in the recycle bin does not exist for a bulk action — otherwise a tag
            # or a move would silently change a deleted note.
            if note.get("deleted"):
                raise ApiError(404, "NOTE_NOT_FOUND", "Note not found")
            if bereich and not under(note.get("folder"), bereich):
                raise ApiError(404, "NOT_IN_SCOPE", "This note is not in this notebook")
            if action == "move":
                await update_note(document_id, None, folder=folder)
            elif action == "delete":
                await delete_note(document_id)
            elif action == "tag_add":
                await _rewrite(document_id, lambda body: add_tag_in(body, wanted))
            elif action == "tag_remove":
                await _rewrite(document_id, lambda body: remove_tag_in(body, wanted))
            else:
                await assign_steward(document_id, steward_user, steward_group)
            done.append(str(document_id))
        except (ApiError, ValueError) as error:
            failed.append(_failure(row, error))
    return {"done": done, "failed": failed}
