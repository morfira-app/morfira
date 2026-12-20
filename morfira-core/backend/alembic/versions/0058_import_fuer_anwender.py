"""Import for users: runs and their notes (ADR-077)

A user uploads a vault as a ZIP, sees the
preview, starts the run in the background and can undo it. ``note_imports`` holds the
run (state, progress, preview, report), ``documents.import_id`` the origin of every note —
so that "undo import" hits exactly these notes.

No backfill for the existing data: whatever was imported before went through the administration
import and
has no run.

Revision ID: 0058
Revises: 0057
Create Date: 2026-11-22
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0058"
down_revision: str | None = "0057"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "note_imports",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "collection_id",
            sa.Uuid(),
            sa.ForeignKey("collections.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("owner", sa.String(200), nullable=True),
        sa.Column("name", sa.String(255), nullable=False),
        sa.Column("folder", sa.String(512), nullable=False, server_default=""),
        sa.Column("visibility", sa.String(20), nullable=False, server_default="shared"),
        sa.Column("status", sa.String(20), nullable=False, server_default="uploading"),
        sa.Column("parts", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("bytes_received", sa.BigInteger(), nullable=False, server_default="0"),
        sa.Column("total", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("done", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("preview", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column("report", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column("error", sa.Text(), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("undone_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_note_imports_collection_id", "note_imports", ["collection_id"])
    op.create_index("ix_note_imports_owner", "note_imports", ["owner"])
    op.add_column("documents", sa.Column("import_id", sa.Uuid(), nullable=True))
    op.create_foreign_key(
        "fk_documents_import_id",
        "documents",
        "note_imports",
        ["import_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_index("ix_documents_import_id", "documents", ["import_id"])


def downgrade() -> None:
    op.drop_index("ix_documents_import_id", table_name="documents")
    op.drop_constraint("fk_documents_import_id", "documents", type_="foreignkey")
    op.drop_column("documents", "import_id")
    op.drop_index("ix_note_imports_owner", table_name="note_imports")
    op.drop_index("ix_note_imports_collection_id", table_name="note_imports")
    op.drop_table("note_imports")
