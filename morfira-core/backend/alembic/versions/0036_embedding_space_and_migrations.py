"""An embedder change is a move — embedding_space + collection_migrations (ADR-022)

A vector is only worth something next to vectors from the **same** embedder. That was stored
nowhere,
and two silent defects hung on exactly that (Second Brain spike, V2):

* A changed embedder left every stored vector in the old space. Retrieval searched in
  a table where the vectors were not (different dimension), or compared vectors from two
  spaces (same dimension) — HTTP 200, no log entry, 0 of 12 questions answered.
* Sparse re-embedding (K7a) kept every section whose text had not changed —
  so after a change it kept the old vector forever. One edit moved 1 of 2,555.

`chunks.embedding_space` records which embedder produced the vector of a section.
Existing rows stay NULL and count as current: without an identifier the embedder could
change so far, but exactly that is prevented from now on by the lock on the collection — and
re-embedding all
existing data on first save would be an expensive side effect of an update.

`collection_migrations` carries the move: target, progress, outcome. The target stands **here** and
not on the collection until the switch — until then retrieval keeps searching in the old space.

Revision ID: 0036
Revises: 0035
Create Date: 2026-09-11
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0036"
down_revision: str | None = "0035"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("chunks", sa.Column("embedding_space", sa.String(length=64), nullable=True))
    op.create_table(
        "collection_migrations",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "collection_id",
            sa.Uuid(),
            sa.ForeignKey("collections.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("target_embedder_plugin", sa.String(length=100), nullable=False),
        sa.Column(
            "target_embedder_options",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
            server_default="{}",
        ),
        sa.Column("target_embedding_dim", sa.Integer(), nullable=False),
        sa.Column("status", sa.String(length=20), nullable=False, server_default="running"),
        sa.Column("total", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("done", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("caught_up", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("error", sa.Text(), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column("finished_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index(
        "ix_collection_migrations_collection_id", "collection_migrations", ["collection_id"]
    )


def downgrade() -> None:
    op.drop_index("ix_collection_migrations_collection_id", table_name="collection_migrations")
    op.drop_table("collection_migrations")
    op.drop_column("chunks", "embedding_space")
