"""Structure proposals: items that a human accepts one by one (ADR-081)

After an import the AI proposes folders, tags and
overview notes — as a proposal, never as a direct change. ``structure_proposals`` holds per
proposal the folder it comes from and its items together with the decision.

Revision ID: 0059
Revises: 0058
Create Date: 2026-11-22
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0059"
down_revision: str | None = "0058"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "structure_proposals",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "collection_id",
            sa.Uuid(),
            sa.ForeignKey("collections.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("folder", sa.String(512), nullable=False, server_default=""),
        sa.Column("status", sa.String(20), nullable=False, server_default="open"),
        sa.Column("origin", sa.String(20), nullable=False, server_default="agent"),
        sa.Column("author", sa.String(200), nullable=True),
        sa.Column("model", sa.String(200), nullable=True),
        sa.Column(
            "items",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
    )
    op.create_index(
        "ix_structure_proposals_collection_id", "structure_proposals", ["collection_id"]
    )
    op.create_index("ix_structure_proposals_status", "structure_proposals", ["status"])


def downgrade() -> None:
    op.drop_index("ix_structure_proposals_status", table_name="structure_proposals")
    op.drop_index("ix_structure_proposals_collection_id", table_name="structure_proposals")
    op.drop_table("structure_proposals")
