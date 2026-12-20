"""Responsibility and review deadline per note: `documents.steward`, `review_interval_days`,
`note_folder_policies` (ADR-061)

Knowledge expansion M5: without a responsible person and a review deadline of its own, knowledge
ages
unnoticed — there was only
one deadline for everyone (`stale_days`), and nobody was meant. `steward` is an ACL attribute
(`user:<name>` or a group), `review_interval_days` the own deadline; both `NULL` = the
default of the folder applies. The defaults live in `note_folder_policies` (folder `""` = the whole
area) — read, not copied: whoever changes a default changes it for every note without a value
of its own, and a moved note gets the default of its new folder.

Revision ID: 0051
Revises: 0050
Create Date: 2026-10-29
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0051"
down_revision: str | None = "0050"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("documents", sa.Column("steward", sa.String(200), nullable=True))
    op.add_column("documents", sa.Column("review_interval_days", sa.Integer(), nullable=True))
    op.create_index("ix_documents_steward", "documents", ["steward"])
    op.create_table(
        "note_folder_policies",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "collection_id",
            sa.Uuid(),
            sa.ForeignKey("collections.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("folder", sa.String(512), nullable=False, server_default=""),
        sa.Column("steward", sa.String(200), nullable=True),
        sa.Column("review_interval_days", sa.Integer(), nullable=True),
        sa.Column("updated_by", sa.String(200), nullable=True),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.UniqueConstraint("collection_id", "folder", name="ux_note_folder_policies"),
    )
    op.create_index(
        "ix_note_folder_policies_collection_id", "note_folder_policies", ["collection_id"]
    )


def downgrade() -> None:
    op.drop_index("ix_note_folder_policies_collection_id", table_name="note_folder_policies")
    op.drop_table("note_folder_policies")
    op.drop_index("ix_documents_steward", table_name="documents")
    op.drop_column("documents", "review_interval_days")
    op.drop_column("documents", "steward")
