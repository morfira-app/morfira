"""Knowledge at the place of work (Knowledge expansion M4, ADR-063): the anchor of a note to data in
Apps.

A note belongs to an app, a table, a field or a record when its frontmatter
says so — as a list in the property ``data_ref``, **every level spelled out**::

    data_ref:
      - "app:dach"
      - "app:dach/auftraege"
      - "app:dach/auftraege/dachart"
      - "app:dach/auftraege#A-1042"

Why all levels (spike V7): The property filter knows no prefix, but a list value matches
when **one** entry fits. Whoever looks for knowledge on the table asks
``data_ref=app:dach/auftraege`` and also finds the note on the field — without changing the filter.

Core does not know the tables of Apps. Apps builds and interprets the anchor; here stands only what
both
sides must understand the same way: the property, the form and the renaming.
"""

from __future__ import annotations

import re
from typing import Any

import yaml

#: The property in the frontmatter that carries the anchors.
ANCHOR_PROPERTY = "data_ref"
#: Every anchor starts like this — so that a ``data_ref`` from a foreign vault is never carried
#: along.
ANCHOR_SCHEME = "app:"
#: Upper limit, so that an anchor is not a text.
MAX_ANCHOR_LENGTH = 300

#: Short name, table and field as Apps allows them (short name ``[a-z0-9-]``, names
#: ``[a-z][a-z0-9_]``).
_PATH = re.compile(r"^app:[a-z0-9-]+(/[a-z][a-z0-9_]*){0,2}$")
#: A record anchor: table and key of the record. A natural key may
#: carry spaces (“Müller GmbH”), only no line break and no second ``#``.
_RECORD = re.compile(r"^app:[a-z0-9-]+/[a-z][a-z0-9_]*#[^#\r\n]+$")
_FRONTMATTER = re.compile(r"^(---\s*\n)(.*?)(\n---\s*(?:\n|$))", re.DOTALL)


def is_anchor(value: str) -> bool:
    """Whether ``value`` has the form of an anchor — path to the field or record of a table."""
    text = value.strip()
    if not text or len(text) > MAX_ANCHOR_LENGTH:
        return False
    return bool(_PATH.match(text) or _RECORD.match(text))


def is_rename_target(value: str) -> bool:
    """What gets renamed is app, table or field — a record has no name that would move."""
    return bool(_PATH.match(value.strip()))


def anchors_of(properties: dict[str, Any] | None) -> list[str]:
    """The anchors of a note, as they stand in ``properties`` (list or single value)."""
    raw = (properties or {}).get(ANCHOR_PROPERTY)
    values = raw if isinstance(raw, list) else [raw] if raw is not None else []
    return [str(value).strip() for value in values if str(value).strip()]


def lies_under(value: str, old: str) -> bool:
    """Whether ``value`` is ``old`` itself or lies below it.

    ``app:dach`` matches ``app:dach/auftraege`` and ``app:dach/auftraege#A-1``, but not
    ``app:dachdecker``. The boundary is ``/`` or ``#``."""
    return value == old or (value.startswith(old) and value[len(old) : len(old) + 1] in ("/", "#"))


def rename_anchor(value: str, old: str, new: str) -> str | None:
    """The renamed anchor, or ``None`` if ``value`` does not lie under ``old``."""
    return new + value[len(old) :] if lies_under(value, old) else None


def rewrite_anchors(body_md: str, old: str, new: str) -> str | None:
    """The text of a note with renamed anchors — **replace, then prove** (Apps ADR 0235).

    Only the frontmatter is replaced, the rest of the note is text and stays untouched, even if
    ``app:dach/auftraege`` stands in it. Then the new block is read: It must equal the old one
    exactly, only with renamed anchors. Otherwise — because the same name stood in another property
    or the block is written differently — ``ValueError``: better not touch a note
    than silently change another entry.

    ``None``: The note carries no affected anchor."""
    match = _FRONTMATTER.match(body_md or "")
    if not match:
        return None
    try:
        meta = yaml.safe_load(match.group(2))
    except yaml.YAMLError:
        return None
    if not isinstance(meta, dict):
        return None
    raw = meta.get(ANCHOR_PROPERTY)
    values = raw if isinstance(raw, list) else [raw] if raw is not None else []
    renamed = [rename_anchor(str(v), old, new) if isinstance(v, str) else None for v in values]
    if all(item is None for item in renamed):
        return None
    expected_refs = [
        item if item is not None else value for item, value in zip(renamed, values, strict=True)
    ]
    expected = {
        **meta,
        ANCHOR_PROPERTY: expected_refs if isinstance(raw, list) else expected_refs[0],
    }

    pattern = re.compile(r"(?<![\w:/#.-])" + re.escape(old) + r"(?=$|[/#\"'\s,\]])", re.MULTILINE)
    block = pattern.sub(lambda _m: new, match.group(2))
    try:
        proven = yaml.safe_load(block)
    except yaml.YAMLError as exc:
        raise ValueError("frontmatter no longer parses after the rename") from exc
    if proven != expected:
        raise ValueError("the rename would touch more than the anchors")
    return body_md[: match.start(2)] + block + body_md[match.end(2) :]
