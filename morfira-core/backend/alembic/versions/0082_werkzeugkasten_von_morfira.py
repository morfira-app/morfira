"""An agent's toolbox that Morfira set up is known as such (Core ADR-118)

A proposal of an agent through the tools of its app was
approved twice — first in the Core (the toolbox counted as a foreign MCP server, its proposal tool
as writing outward), then as a proposal in the app. `mcp_servers.morfira_toolbox` marks the
servers that Morfira set up over the bridge; the Core then believes their proposal mark like that
of a server on behalf (ADR-104).

Existing rows stay `false` (fail closed): a toolbox becomes Morfira's when it is connected again
("Werkzeuge dieser App anschließen").

Revision ID: 0082
Revises: 0081
Create Date: 2026-12-10
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0082"
down_revision: str | None = "0081"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "mcp_servers",
        sa.Column("morfira_toolbox", sa.Boolean(), nullable=False, server_default=sa.false()),
    )


def downgrade() -> None:
    op.drop_column("mcp_servers", "morfira_toolbox")
