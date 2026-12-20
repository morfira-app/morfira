"""Stepping in: repeat a run, ask the responsible person (Core ADR-116, ADR-117)

- `agent_runs.previous_run_id`: the run this one follows — a repetition with a changed task, or
  the continuation after an answer. Until here a repetition had no tie to the first run.
- `agent_questions`: an agent asks the person responsible for it and ends its run; the answer
  starts a follow-up run. A run with a schedule had no place where a question could arrive.

Revision ID: 0081
Revises: 0080
Create Date: 2026-12-10
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0081"
down_revision: str | None = "0080"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("agent_runs", sa.Column("previous_run_id", sa.Uuid(), nullable=True))
    op.create_index("ix_agent_runs_previous_run_id", "agent_runs", ["previous_run_id"])
    op.create_table(
        "agent_questions",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "agent_id",
            sa.Uuid(),
            sa.ForeignKey("agents.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("run_id", sa.Uuid(), nullable=False),
        sa.Column("question", sa.Text(), nullable=False),
        sa.Column(
            "choices",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
        sa.Column("asked_of", sa.String(200), nullable=False),
        sa.Column("started_by", sa.String(200), nullable=True),
        sa.Column("task", sa.Text(), nullable=False, server_default=""),
        sa.Column("tainted", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("status", sa.String(20), nullable=False, server_default="open"),
        sa.Column("answer", sa.Text(), nullable=True),
        sa.Column("answered_by", sa.String(200), nullable=True),
        sa.Column("answered_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("followup_run_id", sa.Uuid(), nullable=True),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
    )
    op.create_index("ix_agent_questions_agent_id", "agent_questions", ["agent_id"])
    op.create_index("ix_agent_questions_run_id", "agent_questions", ["run_id"])
    op.create_index("ix_agent_questions_status", "agent_questions", ["status"])


def downgrade() -> None:
    op.drop_index("ix_agent_questions_status", table_name="agent_questions")
    op.drop_index("ix_agent_questions_run_id", table_name="agent_questions")
    op.drop_index("ix_agent_questions_agent_id", table_name="agent_questions")
    op.drop_table("agent_questions")
    op.drop_index("ix_agent_runs_previous_run_id", table_name="agent_runs")
    op.drop_column("agent_runs", "previous_run_id")
