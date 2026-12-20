"""agent_memory: importance weight (typed/weighted/decaying memory)

Revision ID: 0019
Revises: 0018
Create Date: 2026-06-27
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0019"
down_revision: str | None = "0018"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "agent_memory", sa.Column("importance", sa.Float(), nullable=False, server_default="1.0")
    )


def downgrade() -> None:
    op.drop_column("agent_memory", "importance")
