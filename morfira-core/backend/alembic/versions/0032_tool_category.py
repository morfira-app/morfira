"""Category on the tool catalog (audit S-07) — tool_definitions.category

The approval requirement used to hang solely on the `category` from the **plugin spec**. MCP tools
have no spec: `_bind_mcp_tool` produced a `BoundTool` without a category, and the approval branch
in the binder simply did not run for them. An MCP server could thus offer a writing tool
that an agent executes without approval — demonstrable in our own bundle: Apps offers
`apps_create_record` over MCP.

The category therefore belongs on the catalog entry, not only in the plugin. For MCP rows,
discovery sets it from the server's `annotations.readOnlyHint`; **without a declaration it counts as
writing** — whoever wants to bypass
approval has to say explicitly "I only read", not merely stay silent.

Plugin rows keep their category from the spec (the column stays NULL there and is not read when
binding) — two truths about the same piece of information would be worse than one.

Revision ID: 0032
Revises: 0031
Create Date: 2026-07-30
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0032"
down_revision: str | None = "0031"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("tool_definitions", sa.Column("category", sa.String(length=20), nullable=True))
    # Existing MCP rows: fail-closed. They were discovered without a category, so it is unknown
    # whether they write — until the next discovery reads the server's declaration.
    op.execute("UPDATE tool_definitions SET category = 'external_write' WHERE kind = 'mcp'")


def downgrade() -> None:
    op.drop_column("tool_definitions", "category")
