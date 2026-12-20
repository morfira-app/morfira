"""budgets: daily cost/token budgets with alerting + enforcement (ADR-013)

Revision ID: 0011
Revises: 0010
Create Date: 2026-06-17
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0011"
down_revision: str | None = "0010"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "budgets",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("scope_type", sa.String(20), nullable=False, server_default="global"),
        sa.Column("scope_ref", sa.String(100), nullable=True),
        sa.Column("limit_cost", sa.Float(), nullable=True),
        sa.Column("limit_tokens", sa.Integer(), nullable=True),
        sa.Column("warn_pct", sa.Integer(), nullable=False, server_default="80"),
        sa.Column("enforce", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("active", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("last_alert_state", sa.String(20), nullable=False, server_default="ok"),
        sa.Column("last_alert_date", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
    )
    op.create_index("ix_budgets_scope", "budgets", ["scope_type", "scope_ref"])


def downgrade() -> None:
    op.drop_index("ix_budgets_scope", table_name="budgets")
    op.drop_table("budgets")
