"""A note keeps the mark "written with the help of AI" (Core ADR-124)

`documents.origin` says who wrote a note — a human or an agent (0029). It cannot say that a human
wrote it **with the help of a model**: the writing aid in Morfira returns a text, the human takes it
over, and from then on it is their note. This column records exactly that, next to `origin` and
independent of it — an agent's note a human reworks with the aid carries both.

Revision ID: 0086
Revises: 0085
Create Date: 2026-12-17
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0086"
down_revision: str | None = "0085"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "documents",
        sa.Column("ai_assisted", sa.Boolean(), nullable=False, server_default=sa.false()),
    )


def downgrade() -> None:
    op.drop_column("documents", "ai_assisted")
