"""An approval whose execution was interrupted is uncertain (Core ADR-106)

`approvals.dispatched_at`: since when the execution has been running. If it stays without a result
for longer than the deadline,
or the process dies in between, the state becomes `uncertain` — whoever approved
checks and notes it. `status` is text without a check rule; the new value needs
no change.

Revision ID: 0073
Revises: 0072
Create Date: 2026-12-01
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0073"
down_revision: str | None = "0072"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "approvals", sa.Column("dispatched_at", sa.DateTime(timezone=True), nullable=True)
    )


def downgrade() -> None:
    op.drop_column("approvals", "dispatched_at")
