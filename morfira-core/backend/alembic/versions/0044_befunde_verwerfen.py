"""Dismiss findings of the gardener: `note_finding_dismissals` (ADR-042)

A checked false alarm ("not a duplicate", "may stand alone") showed up again in the upkeep report on
every run.
The table remembers what a human dismissed; the gardener skips these findings
and counts them. Additive: without rows the report is the same as before.

Revision ID: 0044
Revises: 0043
Create Date: 2026-10-02
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0044"
down_revision: str | None = "0043"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "note_finding_dismissals",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "collection_id",
            sa.Uuid(),
            sa.ForeignKey("collections.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("kind", sa.String(20), nullable=False),
        sa.Column(
            "note_id",
            sa.Uuid(),
            sa.ForeignKey("documents.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("other_key", sa.String(255), nullable=False, server_default=""),
        sa.Column("dismissed_by", sa.String(255), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.UniqueConstraint(
            "collection_id", "kind", "note_id", "other_key", name="ux_note_finding_dismissals"
        ),
    )
    op.create_index(
        "ix_note_finding_dismissals_collection_id", "note_finding_dismissals", ["collection_id"]
    )
    op.create_index("ix_note_finding_dismissals_note_id", "note_finding_dismissals", ["note_id"])


def downgrade() -> None:
    op.drop_index("ix_note_finding_dismissals_note_id", table_name="note_finding_dismissals")
    op.drop_index("ix_note_finding_dismissals_collection_id", table_name="note_finding_dismissals")
    op.drop_table("note_finding_dismissals")
