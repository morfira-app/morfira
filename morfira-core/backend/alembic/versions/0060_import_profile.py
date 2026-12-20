"""Import profile per run (ADR-082)

A user import can bring a Notion or Logseq export
along. The run remembers which profile was chosen (``auto`` detects the source); which one
was applied is shown in the preview.

Revision ID: 0060
Revises: 0059
Create Date: 2026-11-23
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0060"
down_revision: str | None = "0059"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "note_imports",
        sa.Column("profile", sa.String(20), nullable=False, server_default="auto"),
    )


def downgrade() -> None:
    op.drop_column("note_imports", "profile")
