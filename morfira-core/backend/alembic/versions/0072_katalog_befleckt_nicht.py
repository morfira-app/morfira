"""A catalog of an on-behalf-of server does not taint (Core ADR-105)

`tool_definitions.clean_result`: the result of this tool brings no foreign text into the run
(ADR-102). Only discovery sets it — for a reading tool of an on-behalf-of
server that identifies itself as a catalog (`_meta["morfira/katalog"]`). Existing rows stay
`false` until Morfira re-reads its tools (Apps ADR 0562: at startup).

Revision ID: 0072
Revises: 0071
Create Date: 2026-12-01
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0072"
down_revision: str | None = "0071"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "tool_definitions",
        sa.Column("clean_result", sa.Boolean(), nullable=False, server_default=sa.false()),
    )


def downgrade() -> None:
    op.drop_column("tool_definitions", "clean_result")
