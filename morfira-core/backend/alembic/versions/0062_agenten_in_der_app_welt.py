"""Agents in the app world (ADR-086)

An agent can belong to an app (`app_slug`), be a
personal copy of a template (`owner`, `template_of`, `expires_at`), and its variables
carry a release per parameter (`param_policy`: fixed / choice / free). A run names who
started it (`started_by`), and which approvals arose in it.

Revision ID: 0062
Revises: 0061
Create Date: 2026-11-23
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0062"
down_revision: str | None = "0061"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_JSON = sa.JSON().with_variant(postgresql.JSONB(), "postgresql")


def upgrade() -> None:
    op.add_column("agents", sa.Column("app_slug", sa.String(100), nullable=True))
    op.create_index("ix_agents_app_slug", "agents", ["app_slug"])
    op.add_column(
        "agents", sa.Column("param_policy", _JSON, nullable=False, server_default=sa.text("'{}'"))
    )
    op.add_column(
        "agents", sa.Column("is_template", sa.Boolean(), nullable=False, server_default=sa.false())
    )
    op.add_column("agents", sa.Column("template_of", sa.String(100), nullable=True))
    op.add_column("agents", sa.Column("owner", sa.String(200), nullable=True))
    op.create_index("ix_agents_owner", "agents", ["owner"])
    op.add_column("agents", sa.Column("expires_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("agent_runs", sa.Column("started_by", sa.String(200), nullable=True))


def downgrade() -> None:
    op.drop_column("agent_runs", "started_by")
    op.drop_column("agents", "expires_at")
    op.drop_index("ix_agents_owner", table_name="agents")
    op.drop_column("agents", "owner")
    op.drop_column("agents", "template_of")
    op.drop_column("agents", "is_template")
    op.drop_column("agents", "param_policy")
    op.drop_index("ix_agents_app_slug", table_name="agents")
    op.drop_column("agents", "app_slug")
