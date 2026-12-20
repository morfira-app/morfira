"""Every cleanup run leaves a trace (K9)

Retention cleanup has always run (`app/maintenance/cleanup.py`), but it
logged **one conditional log line**: `if any(counts.values()): logger.info(...)`. So a
run that found nothing to delete could not be told apart from a run that did not happen at all —
and a failed one even less, because the loop catches every error and
carries on. "It is quiet" and "it is dead" looked the same.

That was not theoretical: the loop slept **before** the first run. An instance that restarts daily
never cleaned up — and nobody would ever have noticed.

`cleanup_runs` records every run, including the one with all zeros. Shaped like
`collection_migrations`:
status, counters per table, error text, start and end. Plus `trigger`, because a manually
triggered run reads differently from a scheduled one.

Revision ID: 0040
Revises: 0039
Create Date: 2026-09-22
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0040"
down_revision: str | None = "0039"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "cleanup_runs",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("status", sa.String(length=20), nullable=False, server_default="running"),
        sa.Column("trigger", sa.String(length=20), nullable=False, server_default="schedule"),
        sa.Column(
            "counts",
            postgresql.JSONB(astext_type=sa.Text()).with_variant(sa.JSON(), "sqlite"),
            nullable=False,
            server_default="{}",
        ),
        sa.Column("removed_total", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("error", sa.Text(), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
    )
    # Access is always "the last run" or "the last n" — descending by time.
    op.create_index("ix_cleanup_runs_created_at", "cleanup_runs", ["created_at"])


def downgrade() -> None:
    op.drop_index("ix_cleanup_runs_created_at", table_name="cleanup_runs")
    op.drop_table("cleanup_runs")
