"""Attachments to notes (K8) — metadata in the DB, bytes through the storage seam

A knowledge system without images is none. Until now uploaded
files ended up in ingestion as **documents of their own** — a sketch was thus a retrieval hit
next to its note, not a part of it.

What is **not** created here: a blob column. Only the metadata lives in the database; the bytes
go through a storage seam (disk, later S3), so that backup, size and operation follow the same paths
as with any other file store.

The storage name is a `uuid4` and therefore unguessable — the same lesson as from audit finding S-03
in
Apps: an enumerable identifier in the delivery path is an invitation. Here it does not matter
anyway,
because retrieval enforces the visibility of the **note** (ADR-018); the unguessable name is
the second line.

`ON DELETE CASCADE` on the document: when a note is deleted for good, its attachment metadata
disappears with it — the service cleans up the bytes through the seam. The same discipline as with
sections, links and the version history (PR #39).

Revision ID: 0030
Revises: 0029
Create Date: 2026-07-30
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0030"
down_revision: str | None = "0029"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "note_attachments",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "document_id",
            sa.Uuid(),
            sa.ForeignKey("documents.id", ondelete="CASCADE"),
            nullable=False,
        ),
        # The name a human assigned — display and `![[…]]` resolution.
        sa.Column("filename", sa.String(255), nullable=False),
        # The name in storage: uuid4, unguessable, never derived from the file name.
        sa.Column("stored_name", sa.String(255), nullable=False),
        sa.Column("mime_type", sa.String(100), nullable=False),
        sa.Column("size_bytes", sa.Integer(), nullable=False),
        sa.Column("created_by", sa.String(200), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
    )
    op.create_index("ix_note_attachments_document", "note_attachments", ["document_id"])
    # A file name is unique per note: `![[bild.png]]` must hit exactly one file, otherwise
    # the embed cannot be resolved.
    op.create_unique_constraint(
        "ux_note_attachments_document_filename", "note_attachments", ["document_id", "filename"]
    )
    op.create_index("ix_note_attachments_stored_name", "note_attachments", ["stored_name"])


def downgrade() -> None:
    op.drop_index("ix_note_attachments_stored_name", table_name="note_attachments")
    op.drop_constraint("ux_note_attachments_document_filename", "note_attachments", type_="unique")
    op.drop_index("ix_note_attachments_document", table_name="note_attachments")
    op.drop_table("note_attachments")
