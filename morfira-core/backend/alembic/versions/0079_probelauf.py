"""A dry run is booked as one (Core ADR-114)

Before someone switches on a schedule, they
want to see what the agent would do. A dry run is a real run — model, prompt, reads — in which
every call that would change something is recorded instead of executed.

`agent_runs.dry_run` marks it: its tokens are real and count towards budget and cost, but the
figures of an agent (runs, rates, last run) leave it out — otherwise ten rehearsals before the first
real run would read as ten successful runs.

Revision ID: 0079
Revises: 0078
Create Date: 2026-12-10
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0079"
down_revision: str | None = "0078"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "agent_runs",
        sa.Column("dry_run", sa.Boolean(), nullable=False, server_default=sa.false()),
    )


def downgrade() -> None:
    op.drop_column("agent_runs", "dry_run")
