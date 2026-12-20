"""Origin and identifier of every booking (ADR-071)

Morfira counts authoritatively, the Core reports in.
For that every booking must say **who** triggered the call (`source`: `apps` Morfira counts
itself, everything else Morfira fetches as a run of the Core's own) and under which **identifier**
(`request_id`, from `X-Request-Id` or generated).

Purely additive: two columns without a default per booking site, without backfill. A Core of an
older version
that reads the same database (the test stack, a rollback) keeps writing and leaves the columns
empty; NULL means "before ADR-071, origin unknown" and is not fetched — retroactively
a call from Morfira could not be told apart from a run of the Core's own, and guessing would count
twice.

Revision ID: 0055
Revises: 0054
Create Date: 2026-11-15
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0055"
down_revision: str | None = "0054"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_TABLES = ("chat_history", "agent_runs", "council_runs")


def upgrade() -> None:
    for table in _TABLES:
        op.add_column(table, sa.Column("source", sa.String(length=120), nullable=True))
        op.add_column(table, sa.Column("request_id", sa.String(length=64), nullable=True))


def downgrade() -> None:
    for table in _TABLES:
        op.drop_column(table, "request_id")
        op.drop_column(table, "source")
