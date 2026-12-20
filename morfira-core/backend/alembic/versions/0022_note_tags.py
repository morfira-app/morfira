"""notes: documents.tags from YAML frontmatter (Wissensgraph W5)

Revision ID: 0022
Revises: 0021
Create Date: 2026-06-27
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0022"
down_revision: str | None = "0021"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("documents", sa.Column("tags", sa.JSON(), nullable=True))


def downgrade() -> None:
    op.drop_column("documents", "tags")
