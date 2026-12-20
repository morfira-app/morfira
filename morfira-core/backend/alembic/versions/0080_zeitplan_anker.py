"""A schedule counts from when it was switched on (Core ADR-115)

The scheduler took a schedule that never ran as overdue
and started it at the next tick. "Mondays at 07:00", switched on on a Thursday, ran that Thursday
— for real, with whatever the agent proposes landing in Oversight. The same happened to a schedule
resumed after weeks of pause.

`agents.heartbeat_since` is the moment the schedule was last armed. The first cycle comes at the
next slot after the later of it and `last_heartbeat_at`. Existing rows stay empty: a schedule armed
before this migration keeps its old behaviour until it is next switched on.

Revision ID: 0080
Revises: 0079
Create Date: 2026-12-10
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0080"
down_revision: str | None = "0079"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "agents",
        sa.Column("heartbeat_since", sa.DateTime(timezone=True), nullable=True),
    )


def downgrade() -> None:
    op.drop_column("agents", "heartbeat_since")
