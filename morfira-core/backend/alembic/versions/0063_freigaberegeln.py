"""Approval rules (ADR-087)

ADR-009 expansion stage 2: a rule approves an action of a
specific agent with a specific tool if the arguments meet the conditions —
at most so many times a day. The approval remains a row in `approvals`
(`decided_by = regel:<name>`), just without the waiting time.

Revision ID: 0063
Revises: 0062
Create Date: 2026-11-23
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0063"
down_revision: str | None = "0062"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_JSON = sa.JSON().with_variant(postgresql.JSONB(), "postgresql")


def upgrade() -> None:
    op.create_table(
        "approval_rules",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("name", sa.String(100), nullable=False, unique=True),
        sa.Column("agent", sa.String(100), nullable=False),
        sa.Column("tool", sa.String(200), nullable=False),
        sa.Column("conditions", _JSON, nullable=False, server_default=sa.text("'{}'")),
        sa.Column("max_per_day", sa.Integer(), nullable=False, server_default="10"),
        sa.Column("active", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("created_by", sa.String(200), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
    )
    op.create_index("ix_approval_rules_agent_tool", "approval_rules", ["agent", "tool"])


def downgrade() -> None:
    op.drop_index("ix_approval_rules_agent_tool", table_name="approval_rules")
    op.drop_table("approval_rules")
