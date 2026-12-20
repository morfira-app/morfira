"""data_sources: encrypted secret config for authenticated connectors

Revision ID: 0013
Revises: 0012
Create Date: 2026-06-26
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0013"
down_revision: str | None = "0012"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("data_sources", sa.Column("secret_encrypted", sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column("data_sources", "secret_encrypted")
