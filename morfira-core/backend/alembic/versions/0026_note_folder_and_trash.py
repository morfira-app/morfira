"""notes: folder hierarchy + trash (soft delete)

Revision ID: 0026
Revises: 0025
Create Date: 2026-07-28
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0026"
down_revision: str | None = "0025"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # Folder path like "Projekte/2026/Kunde A"; NULL = collection root. Folders are derived from
    # this string (as in a file system), not managed as their own rows.
    op.add_column("documents", sa.Column("folder", sa.String(length=512), nullable=True))
    op.create_index("ix_documents_folder", "documents", ["collection_id", "folder"])
    # Trash: a deleted note keeps its row (and its incoming links) but loses its chunks, so it is
    # no longer retrievable while staying restorable.
    op.add_column("documents", sa.Column("deleted_at", sa.DateTime(timezone=True), nullable=True))
    op.create_index("ix_documents_deleted_at", "documents", ["deleted_at"])


def downgrade() -> None:
    op.drop_index("ix_documents_deleted_at", table_name="documents")
    op.drop_column("documents", "deleted_at")
    op.drop_index("ix_documents_folder", table_name="documents")
    op.drop_column("documents", "folder")
