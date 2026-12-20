"""Aliases as link target, tags in the text (ADR-076)

`aliases:` in the front matter makes
a note reachable under further names, `#schlagwort` in the text counts like `tags:`. Both apply
to every note, not only on import.

The new table `note_aliases` is an index, not a truth: the Core rebuilds it on every
save from the text (`_process_note`). For the existing data this migration catches up once,
and open links that name an alias are closed.

**Frozen copy of the rules:** the migration imports no application code (like all of them here),
because that changes and the migration does not. The rules below correspond to `note_aliases` and
`note_tags` in `app/knowledge/notes.py` as of ADR-076.

Not caught up: the tags on the sections (`chunks.meta.tags`). The next save of a note
sets those; until then the search by tag filters a note with
inline tags only via its list, not via the sections.

Revision ID: 0057
Revises: 0056
Create Date: 2026-11-22
"""

import re
import uuid
from collections.abc import Sequence
from typing import Any

import sqlalchemy as sa
import yaml
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0057"
down_revision: str | None = "0056"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_FRONTMATTER = re.compile(r"^---\s*\n(.*?)\n---\s*\n?(.*)$", re.DOTALL)
_CODE = re.compile(r"(?s)(```.*?```|~~~.*?~~~|`[^`\n]*`)")
_INLINE_TAG = re.compile(r"(?<!\S)#([\w/-]+)")
_HEX_COLOR = re.compile(r"(?i)(?:[0-9a-f]{3}){1,2}|[0-9a-f]{8}")
_MAX = 255


def _split(body: str) -> tuple[dict[str, Any], str]:
    match = _FRONTMATTER.match(body)
    if not match:
        return {}, body
    try:
        meta = yaml.safe_load(match.group(1))
    except yaml.YAMLError:
        return {}, body
    return (meta if isinstance(meta, dict) else {}), match.group(2)


def _names(raw: Any) -> list[str]:
    items = raw if isinstance(raw, list) else str(raw).split(",") if raw is not None else []
    return [str(item).strip() for item in items if item is not None and str(item).strip()]


def _tags(meta: dict[str, Any], content: str) -> list[str]:
    raw = meta.get("tags")
    if isinstance(raw, list):
        found = [str(tag).strip() for tag in raw if str(tag).strip()]
    elif isinstance(raw, str):
        found = [tag.strip() for tag in raw.split(",") if tag.strip()]
    else:
        found = []
    for index, segment in enumerate(_CODE.split(content)):
        if index % 2:
            continue
        for match in _INLINE_TAG.finditer(segment):
            tag = match.group(1).strip("/")
            wordy = any(c.isalpha() or c == "_" for c in tag)
            if wordy and len(tag) <= _MAX and not _HEX_COLOR.fullmatch(tag):
                found.append(tag)
    seen: set[str] = set()
    out: list[str] = []
    for raw in found:
        tag = raw.lstrip("#").strip()
        if tag and tag.casefold() not in seen:
            seen.add(tag.casefold())
            out.append(tag)
    return out


def _aliases(meta: dict[str, Any], title: str) -> list[str]:
    out: list[str] = []
    for alias in _names(meta.get("aliases", meta.get("alias"))):
        if alias != title and len(alias) <= _MAX and alias not in out:
            out.append(alias)
    return out


def upgrade() -> None:
    op.create_table(
        "note_aliases",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "collection_id",
            sa.Uuid(),
            sa.ForeignKey("collections.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "document_id",
            sa.Uuid(),
            sa.ForeignKey("documents.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("alias", sa.String(255), nullable=False),
        sa.UniqueConstraint("document_id", "alias", name="ux_note_aliases_document_alias"),
    )
    op.create_index("ix_note_aliases_document_id", "note_aliases", ["document_id"])
    op.create_index("ix_note_aliases_collection_alias", "note_aliases", ["collection_id", "alias"])

    conn = op.get_bind()
    notes = conn.execute(
        sa.text(
            "SELECT id, collection_id, title, body_md, tags FROM documents "
            "WHERE body_md IS NOT NULL"
        )
    ).mappings()
    set_tags = sa.text("UPDATE documents SET tags = :tags WHERE id = :id").bindparams(
        sa.bindparam("tags", type_=postgresql.JSONB)
    )
    add_alias = sa.text(
        "INSERT INTO note_aliases (id, collection_id, document_id, alias) "
        "VALUES (:id, :collection_id, :document_id, :alias)"
    )
    for note in list(notes):
        meta, content = _split(note["body_md"] or "")
        tags = _tags(meta, content)
        if tags != (note["tags"] or []):
            conn.execute(set_tags, {"tags": tags, "id": note["id"]})
        for alias in _aliases(meta, note["title"]):
            conn.execute(
                add_alias,
                {
                    "id": uuid.uuid4(),
                    "collection_id": note["collection_id"],
                    "document_id": note["id"],
                    "alias": alias,
                },
            )

    # Open links that name an alias are closed. An open link has no title
    # hit — otherwise it would not be open —, so the rule "title wins" is preserved.
    conn.execute(
        sa.text(
            """
            UPDATE document_links AS l
               SET to_document_id = (
                   SELECT a.document_id
                     FROM note_aliases a
                     JOIN documents d ON d.id = a.document_id
                    WHERE a.collection_id = l.collection_id AND a.alias = l.to_title
                    ORDER BY (d.deleted_at IS NOT NULL), d.title, d.id
                    LIMIT 1)
             WHERE l.to_document_id IS NULL
               AND EXISTS (SELECT 1 FROM note_aliases a
                            WHERE a.collection_id = l.collection_id AND a.alias = l.to_title)
            """
        )
    )


def downgrade() -> None:
    # The tags stay merged: they are derived, and an older Core resets them to the front matter
    # alone on the next save.
    op.drop_index("ix_note_aliases_collection_alias", table_name="note_aliases")
    op.drop_index("ix_note_aliases_document_id", table_name="note_aliases")
    op.drop_table("note_aliases")
