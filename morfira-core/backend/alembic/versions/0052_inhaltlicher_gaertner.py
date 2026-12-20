"""Content gardener: `note_contradiction_checks` (ADR-062)

Knowledge expansion M7: a deterministic pre-filter finds pairs of sections that resemble each other
and name
different values for the same thing; a model judges each pair (through Apps `llm-client.ts`,
E4). This table records the verdict — against the **content** of both sections (`pair_key`), so that
it
holds for exactly these versions and the upkeep report states the same thing on every run.

Revision ID: 0052
Revises: 0051
Create Date: 2026-10-29
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0052"
down_revision: str | None = "0051"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "note_contradiction_checks",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "collection_id",
            sa.Uuid(),
            sa.ForeignKey("collections.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("pair_key", sa.String(64), nullable=False),
        sa.Column(
            "note_a_id",
            sa.Uuid(),
            sa.ForeignKey("documents.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "note_b_id",
            sa.Uuid(),
            sa.ForeignKey("documents.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("heading_a", sa.String(512), nullable=False, server_default=""),
        sa.Column("heading_b", sa.String(512), nullable=False, server_default=""),
        sa.Column("verdict", sa.String(20), nullable=False),
        sa.Column("outdated_note_id", sa.Uuid(), nullable=True),
        sa.Column("subject", sa.String(200), nullable=False, server_default=""),
        sa.Column("reason", sa.Text(), nullable=False, server_default=""),
        sa.Column("confidence", sa.String(10), nullable=False, server_default=""),
        sa.Column("model", sa.String(200), nullable=False, server_default=""),
        sa.Column("checked_by", sa.String(255), nullable=True),
        sa.Column(
            "checked_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.UniqueConstraint("collection_id", "pair_key", name="ux_note_contradiction_checks"),
    )
    op.create_index(
        "ix_note_contradiction_checks_collection_id", "note_contradiction_checks", ["collection_id"]
    )
    op.create_index(
        "ix_note_contradiction_checks_note_a_id", "note_contradiction_checks", ["note_a_id"]
    )
    op.create_index(
        "ix_note_contradiction_checks_note_b_id", "note_contradiction_checks", ["note_b_id"]
    )


def downgrade() -> None:
    op.drop_index("ix_note_contradiction_checks_note_b_id", table_name="note_contradiction_checks")
    op.drop_index("ix_note_contradiction_checks_note_a_id", table_name="note_contradiction_checks")
    op.drop_index(
        "ix_note_contradiction_checks_collection_id", table_name="note_contradiction_checks"
    )
    op.drop_table("note_contradiction_checks")
