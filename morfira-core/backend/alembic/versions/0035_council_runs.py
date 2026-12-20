"""Council runs get a transcript — core.council_runs (ADR-020)

A council multiplies every question by the number of its members times the number of its rounds.
Two things follow from that, and both need this table.

**Traceability.** Whoever receives an answer that came about from five voices over three rounds
will sooner or later ask how it came about — and that question always arises
only afterwards. The complete raw data (individual voices per round, consensus/dissent, failures)
therefore lives in `protocol`, independent of the chosen output format. A council that keeps only
its
synthesis has thrown away how it came about.

**Effective budget.** The consumption of a setup run lands in `chat_history` only if the
caller sent a `session_id` along (`dynamic.py`) — without one nothing is booked. A
budget with the scope `council` (ADR-013 scope) would thus be ineffective precisely for the callers
that keep no session; that is the majority of the automated ones. The run therefore books
itself here, the way an agent run books itself in `agent_runs`.

Why no second truth arises: the **global** budget still computes from
`agent_runs` + `chat_history` and does not read this table. Only the council scope reads it —
it is the only one that would otherwise not see a run without a session.

`protocol` is JSONB and not a row table per voice: it is written as a whole and read as a
whole, never queried individually — the same reasoning as for `agent_runs.agent_path`.

Revision ID: 0035
Revises: 0034
Create Date: 2026-08-21
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0035"
down_revision: str | None = "0034"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "council_runs",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("setup_slug", sa.String(length=100), nullable=False),
        sa.Column("question", sa.Text(), nullable=False, server_default=""),
        sa.Column("answer", sa.Text(), nullable=True),
        sa.Column("process_type", sa.String(length=30), nullable=False, server_default="parallel"),
        sa.Column("rounds_run", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("member_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("failed_count", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("consensus", sa.Float(), nullable=True),
        sa.Column("tokens_in", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("tokens_out", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("cost", sa.Float(), nullable=False, server_default="0"),
        sa.Column("duration_ms", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("status", sa.String(length=20), nullable=False, server_default="ok"),
        sa.Column("error", sa.Text(), nullable=True),
        sa.Column(
            "protocol",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
            server_default="{}",
        ),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
    )
    # The budget scope asks "what has this setup consumed today" — slug plus time window.
    op.create_index("ix_council_runs_setup_created", "council_runs", ["setup_slug", "created_at"])


def downgrade() -> None:
    op.drop_index("ix_council_runs_setup_created", table_name="council_runs")
    op.drop_table("council_runs")
