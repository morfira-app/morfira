"""Controlling agents (ADR-085)

An agent can be paused and has a
responsible person; it gets whole MCP servers assigned (like a setup); per tool binding approval
can additionally be required; the category of a tool can be tightened in the catalog;
a run names who is responsible for it.

Revision ID: 0061
Revises: 0060
Create Date: 2026-11-23
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0061"
down_revision: str | None = "0060"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "agents", sa.Column("paused", sa.Boolean(), nullable=False, server_default=sa.false())
    )
    op.add_column("agents", sa.Column("responsible", sa.String(200), nullable=True))
    op.add_column(
        "agent_tools",
        sa.Column("require_approval", sa.Boolean(), nullable=False, server_default=sa.false()),
    )
    op.add_column("tool_definitions", sa.Column("category_override", sa.String(20), nullable=True))
    op.add_column("agent_runs", sa.Column("responsible", sa.String(200), nullable=True))
    op.create_table(
        "agent_mcp_servers",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "agent_id",
            sa.Uuid(),
            sa.ForeignKey("agents.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "server_id",
            sa.Uuid(),
            sa.ForeignKey("mcp_servers.id", ondelete="CASCADE"),
            nullable=False,
        ),
    )
    op.create_index("ix_agent_mcp_servers_agent_id", "agent_mcp_servers", ["agent_id"])


def downgrade() -> None:
    op.drop_index("ix_agent_mcp_servers_agent_id", table_name="agent_mcp_servers")
    op.drop_table("agent_mcp_servers")
    op.drop_column("agent_runs", "responsible")
    op.drop_column("tool_definitions", "category_override")
    op.drop_column("agent_tools", "require_approval")
    op.drop_column("agents", "responsible")
    op.drop_column("agents", "paused")
