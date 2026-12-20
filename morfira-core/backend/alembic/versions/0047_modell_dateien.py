"""Images and PDFs per model: `llm_models.file_action` (ADR-051)

A text filter cannot read a scan. A call with an image or PDF therefore does not go to an
**external** model by default, but fails with `422 FILES_BLOCKED`; it can be explicitly enabled
per model (`allow`).

`NULL` means default (`block` for external, for local the column never takes effect). No CHECK, for
the same
reason as in 0046: an unknown value falls back to the protective default when read.

Revision ID: 0047
Revises: 0046
Create Date: 2026-10-11
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0047"
down_revision: str | None = "0046"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("llm_models", sa.Column("file_action", sa.String(20), nullable=True))


def downgrade() -> None:
    op.drop_column("llm_models", "file_action")
