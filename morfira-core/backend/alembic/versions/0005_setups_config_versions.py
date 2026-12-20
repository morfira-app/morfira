"""setups, setup_prompts, setup_collections, config_versions

Revision ID: 0005
Revises: 0004
Create Date: 2026-06-11
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

from alembic import op

revision: str = "0005"
down_revision: str | None = "0004"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _json() -> sa.types.TypeEngine:
    return sa.JSON().with_variant(JSONB(), "postgresql")


def upgrade() -> None:
    op.create_table(
        "setups",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("slug", sa.String(100), nullable=False),
        sa.Column("name", sa.String(100), nullable=False),
        sa.Column("mode", sa.String(20), nullable=False, server_default="rag"),
        sa.Column(
            "model_id",
            sa.Uuid(),
            sa.ForeignKey("llm_models.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("config", _json(), nullable=False, server_default=sa.text("'{}'")),
        sa.Column("auth_mode", sa.String(20), nullable=False, server_default="api_key"),
        sa.Column("rate_limit", sa.Integer(), nullable=True),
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
    op.create_index("ux_setups_slug", "setups", ["slug"], unique=True)

    op.create_table(
        "setup_prompts",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "setup_id", sa.Uuid(), sa.ForeignKey("setups.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column("type", sa.String(20), nullable=False),
        sa.Column("content", sa.Text(), nullable=False),
        sa.Column("order_index", sa.Integer(), nullable=False, server_default="0"),
    )
    op.create_index("ix_setup_prompts_setup_id", "setup_prompts", ["setup_id"])

    op.create_table(
        "setup_collections",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "setup_id", sa.Uuid(), sa.ForeignKey("setups.id", ondelete="CASCADE"), nullable=False
        ),
        sa.Column(
            "collection_id",
            sa.Uuid(),
            sa.ForeignKey("collections.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("top_k", sa.Integer(), nullable=True),
        sa.Column("max_distance", sa.Float(), nullable=True),
    )
    op.create_index("ix_setup_collections_setup_id", "setup_collections", ["setup_id"])

    op.create_table(
        "config_versions",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("entity_type", sa.String(30), nullable=False),
        sa.Column("entity_id", sa.Uuid(), nullable=False),
        sa.Column("version", sa.Integer(), nullable=False),
        sa.Column("snapshot", _json(), nullable=False, server_default=sa.text("'{}'")),
        sa.Column("created_by", sa.String(100), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
        sa.UniqueConstraint(
            "entity_type", "entity_id", "version", name="ux_config_versions_entity"
        ),
    )
    op.create_index("ix_config_versions_entity_id", "config_versions", ["entity_id"])


def downgrade() -> None:
    op.drop_table("config_versions")
    op.drop_table("setup_collections")
    op.drop_table("setup_prompts")
    op.drop_table("setups")
