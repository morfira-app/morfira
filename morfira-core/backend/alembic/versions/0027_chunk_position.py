"""chunks.position — explicit text order, so chunks can be updated selectively (K7a)

Until now "first chunk of a document" meant "oldest row". That only held because every save
re-created all chunks. Incremental re-embedding keeps unchanged rows, so the order has to be
stored instead of inferred from creation time.

Revision ID: 0027
Revises: 0026
Create Date: 2026-07-28
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0027"
down_revision: str | None = "0026"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("chunks", sa.Column("position", sa.Integer(), nullable=False, server_default="0"))
    op.create_index("ix_chunks_document_position", "chunks", ["document_id", "position"])
    # Existing rows: creation order was the text order, so it is a faithful backfill.
    op.execute(
        """
        UPDATE chunks SET position = ordered.rn - 1
        FROM (
            SELECT id, ROW_NUMBER() OVER (PARTITION BY document_id ORDER BY created_at, id) AS rn
            FROM chunks
        ) AS ordered
        WHERE chunks.id = ordered.id
        """
    )


def downgrade() -> None:
    op.drop_index("ix_chunks_document_position", table_name="chunks")
    op.drop_column("chunks", "position")
