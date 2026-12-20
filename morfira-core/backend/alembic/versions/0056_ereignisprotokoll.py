"""Event log: every core event, even without a channel (ADR-073)

Morfira delivers, the Core reports to
Morfira. For that an event must survive the call of `emit_event` — up to here it was gone
as soon as no channel and no rule picked it up. Morfira fetches the rows by a marker
(`GET /v1/morfira/events`); the marker is the sequential identifier.

Purely additive: one new table. A Core of an older version that reads the same database (the
test stack, a rollback) just does not write to it — no error.

Revision ID: 0056
Revises: 0055
Create Date: 2026-11-15
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0056"
down_revision: str | None = "0055"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "event_log",
        sa.Column("id", sa.BigInteger(), sa.Identity(always=False), primary_key=True),
        sa.Column("event", sa.String(length=100), nullable=False),
        sa.Column(
            "payload",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
            server_default=sa.text("'{}'::jsonb"),
        ),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
    )
    op.create_index("ix_event_log_event", "event_log", ["event"])
    op.create_index("ix_event_log_created_at", "event_log", ["created_at"])


def downgrade() -> None:
    op.drop_index("ix_event_log_created_at", table_name="event_log")
    op.drop_index("ix_event_log_event", table_name="event_log")
    op.drop_table("event_log")
