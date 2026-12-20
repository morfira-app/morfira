"""llm_models + chat_history, token columns on api_log

Revision ID: 0003
Revises: 0002
Create Date: 2026-06-11
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB

from alembic import op

revision: str = "0003"
down_revision: str | None = "0002"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "llm_models",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("name", sa.String(100), nullable=False),
        sa.Column("provider", sa.String(50), nullable=False, server_default="litellm"),
        sa.Column("litellm_model", sa.String(200), nullable=False),
        sa.Column("api_base", sa.String(255), nullable=True),
        sa.Column("api_key_encrypted", sa.Text(), nullable=True),
        sa.Column(
            "capabilities",
            sa.JSON().with_variant(JSONB(), "postgresql"),
            nullable=False,
            server_default=sa.text("'{}'"),
        ),
        sa.Column("temperature_default", sa.Float(), nullable=True),
        sa.Column("cost_per_1k_in", sa.Float(), nullable=True),
        sa.Column("cost_per_1k_out", sa.Float(), nullable=True),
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
    op.create_index("ux_llm_models_name", "llm_models", ["name"], unique=True)

    op.create_table(
        "chat_history",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("session_id", sa.String(100), nullable=False),
        sa.Column("role", sa.String(20), nullable=False),
        sa.Column("content", sa.Text(), nullable=False),
        sa.Column("model", sa.String(100), nullable=True),
        sa.Column("tokens_in", sa.Integer(), nullable=True),
        sa.Column("tokens_out", sa.Integer(), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
    )
    op.create_index("ix_chat_history_session_id", "chat_history", ["session_id"])
    op.create_index("ix_chat_history_created_at", "chat_history", ["created_at"])

    op.add_column("api_log", sa.Column("tokens_in", sa.Integer(), nullable=True))
    op.add_column("api_log", sa.Column("tokens_out", sa.Integer(), nullable=True))


def downgrade() -> None:
    op.drop_column("api_log", "tokens_out")
    op.drop_column("api_log", "tokens_in")
    op.drop_table("chat_history")
    op.drop_table("llm_models")
