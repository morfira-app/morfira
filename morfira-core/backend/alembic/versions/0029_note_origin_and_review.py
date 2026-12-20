"""Origin and review state of a note (K9) — documents.origin / reviewed_at / reviewed_by

In a store that **humans and agents write to together** and both read from, "where does this come
from, and does it still hold?" is the decisive question. Without it, invented content turns into
"fact" over time: an agent writes, a human approves, and afterwards the origin is no longer
recognizable — the next agent reads it as confirmed knowledge.

Three columns, three separate statements:

* ``origin`` — **who authored it** (``human`` | ``agent``). Deliberately survives the approval: the
  approval says "may be read", not "comes from a human".
* ``reviewed_at`` — **when last confirmed**. The upkeep state, not the modification date:
  someone who goes through a note and finds it still valid changes nothing about it.
* ``reviewed_by`` — **who confirmed it**.

``origin`` gets ``'human'`` as its default for the existing data: everything that existed before
this
migration was either authored by a human or ingested — agent notes only exist since
``write_note`` and are drafts, so they are outside the existing data.

Revision ID: 0029
Revises: 0028
Create Date: 2026-07-29
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0029"
down_revision: str | None = "0028"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "documents",
        sa.Column("origin", sa.String(20), nullable=False, server_default="human"),
    )
    op.add_column("documents", sa.Column("reviewed_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column("documents", sa.Column("reviewed_by", sa.String(200), nullable=True))
    # Filtered retrieval ("confirmed knowledge only") and the gardener query ("not confirmed for a
    # long time") both run over these two columns.
    op.create_index("ix_documents_origin_reviewed", "documents", ["origin", "reviewed_at"])


def downgrade() -> None:
    op.drop_index("ix_documents_origin_reviewed", table_name="documents")
    op.drop_column("documents", "reviewed_by")
    op.drop_column("documents", "reviewed_at")
    op.drop_column("documents", "origin")
