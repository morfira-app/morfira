"""Notebook: order, subpages, empty sections (ADR-067)

Folders stay derived (K3); `note_folders` holds only what a path cannot — a section without a
note and the order of the sections. `documents.position` and `documents.indent` are presentation,
not content.

Revision ID: 0054
Revises: 0053
Create Date: 2026-11-02
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0054"
down_revision: str | None = "0053"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("documents", sa.Column("position", sa.Float(), nullable=True))
    op.add_column(
        "documents", sa.Column("indent", sa.Integer(), nullable=False, server_default="0")
    )
    op.create_table(
        "note_folders",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "collection_id",
            sa.Uuid(),
            sa.ForeignKey("collections.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("path", sa.String(512), nullable=False),
        sa.Column("position", sa.Float(), nullable=True),
        sa.Column("created_by", sa.String(200), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.UniqueConstraint("collection_id", "path", name="ux_note_folders"),
    )
    op.create_index("ix_note_folders_collection_id", "note_folders", ["collection_id"])


def downgrade() -> None:
    op.drop_index("ix_note_folders_collection_id", table_name="note_folders")
    op.drop_table("note_folders")
    op.drop_column("documents", "indent")
    op.drop_column("documents", "position")
