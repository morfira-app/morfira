"""A data source remembers its last error (K4)

A scheduled sync that failed ended in `logger.warning` and nowhere else
(`knowledge/sync.py`): `last_sync` stayed old, the source looked like one that just had nothing to
do. Whoever did not look at the log never learned of it — and nobody looks at the log who has no
IT department.

The column serves two purposes: it is the **display** (like `plugins.last_error` and
`mcp_servers.last_error`, which both have existed for a long time) and it is the **debouncing** for
the
event `sync.failed`. It is reported only when the error changes — otherwise a
permanently broken source sends the same message every five minutes, and a channel that reports too
often
gets switched off.

Revision ID: 0041
Revises: 0040
Create Date: 2026-09-22
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0041"
down_revision: str | None = "0040"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("data_sources", sa.Column("last_error", sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column("data_sources", "last_error")
