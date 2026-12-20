"""Comments on passages of notes: `note_comments` (Core ADR-088)

A comment lives next to the text of the note, not in it: `documents.body_md` stays untouched.
It is attached to its place via `quote` (the commented wording); `parent_id` makes a reply
out of it — one level, hence a self-reference without further depth.

`ON DELETE CASCADE` on the document as with attachments and proposals, and on the parent comment:
whoever deletes a
conversation deletes its replies. Permanently deleting a note additionally removes the comments
explicitly in the same transaction (`delete_note(permanent=True)`) — the cascade is
the net underneath, not the promise.

Revision ID: 0064
Revises: 0063
Create Date: 2026-11-26
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0064"
down_revision: str | None = "0063"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "note_comments",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "document_id",
            sa.Uuid(),
            sa.ForeignKey("documents.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "parent_id",
            sa.Uuid(),
            sa.ForeignKey("note_comments.id", ondelete="CASCADE"),
            nullable=True,
        ),
        sa.Column("author", sa.String(200), nullable=False),
        sa.Column("body", sa.Text(), nullable=False),
        sa.Column("quote", sa.String(500), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("resolved_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("resolved_by", sa.String(200), nullable=True),
    )
    op.create_index("ix_note_comments_document_id", "note_comments", ["document_id"])
    op.create_index("ix_note_comments_parent_id", "note_comments", ["parent_id"])


def downgrade() -> None:
    op.drop_index("ix_note_comments_parent_id", table_name="note_comments")
    op.drop_index("ix_note_comments_document_id", table_name="note_comments")
    op.drop_table("note_comments")
