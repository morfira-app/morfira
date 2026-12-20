"""Feedback on a run's result (Core ADR-119)

Whether a result was of use nobody
knew — feedback hung on chat messages, not on runs. `agent_runs.rating` (+1/-1) is given by the
person who started the run and counted per agent, never per person (E5); `rated_by` and `rated_at`
are the record.

The autonomy level and the rule suggestions of ADR-119 are derived at read time and need no column.

Revision ID: 0083
Revises: 0082
Create Date: 2026-12-10
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0083"
down_revision: str | None = "0082"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("agent_runs", sa.Column("rating", sa.Integer(), nullable=True))
    op.add_column("agent_runs", sa.Column("rated_by", sa.String(200), nullable=True))
    op.add_column("agent_runs", sa.Column("rated_at", sa.DateTime(timezone=True), nullable=True))


def downgrade() -> None:
    op.drop_column("agent_runs", "rated_at")
    op.drop_column("agent_runs", "rated_by")
    op.drop_column("agent_runs", "rating")
