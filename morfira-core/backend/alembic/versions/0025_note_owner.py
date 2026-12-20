"""notes: documents.owner — who authored a note (personal vs. shared knowledge, ADR-018)

Revision ID: 0025
Revises: 0024
Create Date: 2026-07-28
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0025"
down_revision: str | None = "0024"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # NULL for ingested documents and for notes authored before end-user identity existed.
    op.add_column("documents", sa.Column("owner", sa.String(length=200), nullable=True))
    op.create_index("ix_documents_owner", "documents", ["owner"])


def downgrade() -> None:
    op.drop_index("ix_documents_owner", table_name="documents")
    op.drop_column("documents", "owner")
