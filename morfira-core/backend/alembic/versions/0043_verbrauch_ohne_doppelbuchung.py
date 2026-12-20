"""Book consumption exactly once: `chat_history.usage_logged_in` (ADR-039)

A setup in `agent` or `council` mode writes its run itself (`agent_runs` or
`council_runs`) — with the agent's model or the costs actually incurred by all
members. With `session_id` the gateway additionally wrote the same exchange to
`chat_history`, and the global budget counted both. The new column states on the conversation row
that its consumption is booked elsewhere. Additive, nullable: existing rows keep the booking
as it has been so far.

Revision ID: 0043
Revises: 0042
Create Date: 2026-09-24
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0043"
down_revision: str | None = "0042"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("chat_history", sa.Column("usage_logged_in", sa.String(20), nullable=True))


def downgrade() -> None:
    op.drop_column("chat_history", "usage_logged_in")
