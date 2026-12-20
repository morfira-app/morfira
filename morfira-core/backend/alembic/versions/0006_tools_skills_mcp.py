"""tools catalog, setup_tools, mcp servers, skills, tool_executions

Revision ID: 0006
Revises: 0005
Create Date: 2026-06-11
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

from alembic import op

revision: str = "0006"
down_revision: str | None = "0005"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _json() -> sa.types.TypeEngine:
    return sa.JSON().with_variant(JSONB(), "postgresql")


def upgrade() -> None:
    op.create_table(
        "mcp_servers",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("name", sa.String(100), nullable=False),
        sa.Column("transport", sa.String(20), nullable=False),
        sa.Column("endpoint", sa.String(255), nullable=True),
        sa.Column("command", sa.String(255), nullable=True),
        sa.Column("args", _json(), nullable=False, server_default=sa.text("'[]'")),
        sa.Column("env", _json(), nullable=False, server_default=sa.text("'{}'")),
        sa.Column("auth_encrypted", sa.Text(), nullable=True),
        sa.Column("config", _json(), nullable=False, server_default=sa.text("'{}'")),
        sa.Column("active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("last_error", sa.Text(), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
    )
    op.create_index("ux_mcp_servers_name", "mcp_servers", ["name"], unique=True)

    op.create_table(
        "mcp_tools_cache",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "server_id",
            sa.Uuid(),
            sa.ForeignKey("mcp_servers.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("name", sa.String(100), nullable=False),
        sa.Column("description", sa.Text(), nullable=False, server_default=""),
        sa.Column("input_schema", _json(), nullable=False, server_default=sa.text("'{}'")),
        sa.Column(
            "discovered_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
    )
    op.create_index("ix_mcp_tools_cache_server_id", "mcp_tools_cache", ["server_id"])

    op.create_table(
        "tool_definitions",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("name", sa.String(100), nullable=False),
        sa.Column("kind", sa.String(10), nullable=False, server_default="plugin"),
        sa.Column("plugin", sa.String(100), nullable=True),
        sa.Column(
            "mcp_server_id",
            sa.Uuid(),
            sa.ForeignKey("mcp_servers.id", ondelete="CASCADE"),
            nullable=True,
        ),
        sa.Column("mcp_tool", sa.String(100), nullable=True),
        sa.Column("description", sa.Text(), nullable=False, server_default=""),
        sa.Column("parameters_schema", _json(), nullable=False, server_default=sa.text("'{}'")),
        sa.Column("default_config", _json(), nullable=False, server_default=sa.text("'{}'")),
        sa.Column("active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
    )
    op.create_index("ux_tool_definitions_name", "tool_definitions", ["name"], unique=True)
    op.create_index("ix_tool_definitions_mcp_server_id", "tool_definitions", ["mcp_server_id"])

    op.create_table(
        "setup_tools",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "setup_id", sa.Uuid(), sa.ForeignKey("setups.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column(
            "tool_id",
            sa.Uuid(),
            sa.ForeignKey("tool_definitions.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("config_override", _json(), nullable=False, server_default=sa.text("'{}'")),
        sa.Column("active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
    )
    op.create_index("ix_setup_tools_setup_id", "setup_tools", ["setup_id"])

    op.create_table(
        "skills",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("name", sa.String(100), nullable=False),
        sa.Column("description", sa.Text(), nullable=False, server_default=""),
        sa.Column("active", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
    )
    op.create_index("ux_skills_name", "skills", ["name"], unique=True)

    op.create_table(
        "skill_items",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "skill_id", sa.Uuid(), sa.ForeignKey("skills.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column("type", sa.String(20), nullable=False),
        sa.Column("content", sa.Text(), nullable=False),
        sa.Column("order_index", sa.Integer(), nullable=False, server_default="0"),
    )
    op.create_index("ix_skill_items_skill_id", "skill_items", ["skill_id"])

    op.create_table(
        "setup_skills",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "setup_id", sa.Uuid(), sa.ForeignKey("setups.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column(
            "skill_id", sa.Uuid(), sa.ForeignKey("skills.id", ondelete="CASCADE"), nullable=False
        ),
    )
    op.create_index("ix_setup_skills_setup_id", "setup_skills", ["setup_id"])

    op.create_table(
        "setup_mcp_servers",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "setup_id", sa.Uuid(), sa.ForeignKey("setups.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column(
            "server_id",
            sa.Uuid(),
            sa.ForeignKey("mcp_servers.id", ondelete="CASCADE"),
            nullable=False,
        ),
    )
    op.create_index("ix_setup_mcp_servers_setup_id", "setup_mcp_servers", ["setup_id"])

    op.create_table(
        "tool_executions",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("setup_slug", sa.String(100), nullable=True),
        sa.Column("run_id", sa.Uuid(), nullable=True),
        sa.Column("tool_name", sa.String(100), nullable=False),
        sa.Column("args_redacted", _json(), nullable=False, server_default=sa.text("'{}'")),
        sa.Column("status", sa.String(10), nullable=False, server_default="ok"),
        sa.Column("duration_ms", sa.Integer(), nullable=False, server_default="0"),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
    )
    op.create_index("ix_tool_executions_created_at", "tool_executions", ["created_at"])


def downgrade() -> None:
    op.drop_table("tool_executions")
    op.drop_table("setup_mcp_servers")
    op.drop_table("setup_skills")
    op.drop_table("skill_items")
    op.drop_table("skills")
    op.drop_table("setup_tools")
    op.drop_table("tool_definitions")
    op.drop_table("mcp_tools_cache")
    op.drop_table("mcp_servers")
