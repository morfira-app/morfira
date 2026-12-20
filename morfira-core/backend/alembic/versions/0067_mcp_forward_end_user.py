"""MCP server "on behalf of": `mcp_servers.forward_end_user` (Core ADR-094)

Such a server carries no access of its own to a person's data: on every call the Core names
for whom the run is running (`X-End-User`), and the server computes that person's permissions.
Without a person
the Core does not call it.

Revision ID: 0067
Revises: 0066
Create Date: 2026-11-28
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0067"
down_revision: str | None = "0066"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "mcp_servers",
        sa.Column("forward_end_user", sa.Boolean(), nullable=False, server_default=sa.false()),
    )


def downgrade() -> None:
    op.drop_column("mcp_servers", "forward_end_user")
