"""A run records how it ended (Core ADR-113)

`agent_runs.status` says whether a run crashed,
not whether it was any good — every run of the live instance read `ok`, including the ones that
answered without calling a tool or missed their output schema. The executor already knew all of
it and handed it to the caller; nothing kept it.

- `finish_reason`: why the loop ended (`stop`, `max_iterations`, `loop_detected`, …).
- `output_valid`: did the answer match the output schema (NULL = the agent has none).
- `tool_calls`: tool calls of this level including its sub-agents (NULL = booked before this
  migration).

`tool_executions.run_id` gets its index: the run detail and the tool figures per agent look rows up
by it, and until here that was a scan of the whole log. `agent_runs (agent_id, created_at)` serves
"the runs of these agents in this period" — with the two single-column indexes PostgreSQL walked the
whole period once per agent (spike V1).

Revision ID: 0078
Revises: 0077
Create Date: 2026-12-10
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0078"
down_revision: str | None = "0077"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("agent_runs", sa.Column("finish_reason", sa.String(40), nullable=True))
    op.add_column("agent_runs", sa.Column("output_valid", sa.Boolean(), nullable=True))
    op.add_column("agent_runs", sa.Column("tool_calls", sa.Integer(), nullable=True))
    op.create_index("ix_tool_executions_run_id", "tool_executions", ["run_id"])
    op.create_index("ix_agent_runs_agent_id_created_at", "agent_runs", ["agent_id", "created_at"])


def downgrade() -> None:
    op.drop_index("ix_agent_runs_agent_id_created_at", table_name="agent_runs")
    op.drop_index("ix_tool_executions_run_id", table_name="tool_executions")
    op.drop_column("agent_runs", "tool_calls")
    op.drop_column("agent_runs", "output_valid")
    op.drop_column("agent_runs", "finish_reason")
