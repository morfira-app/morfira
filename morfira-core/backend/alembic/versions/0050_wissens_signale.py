"""Signals from usage: `note_citations`, `passage_citations`, `knowledge_gaps` (ADR-059)

Knowledge expansion M3: which note needs upkeep most is shown by three signals — often used as
evidence
and never confirmed, reported as wrong (from `feedback`, mig. 0049), or asked for and not
present. The first and the last were missing.

`note_citations` counts answers per note and day, `passage_citations` per section — without question
and without person. `knowledge_gaps` holds
questions and searches without a usable hit, aggregated and without personal reference (decision
E3-A):
normalized text cleaned of detected personal values, counters, timestamps.

Revision ID: 0050
Revises: 0049
Create Date: 2026-10-28
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0050"
down_revision: str | None = "0049"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "note_citations",
        sa.Column(
            "document_id",
            sa.Uuid(),
            sa.ForeignKey("documents.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("day", sa.Date(), primary_key=True),
        sa.Column("count", sa.Integer(), nullable=False, server_default="0"),
    )
    op.create_index("ix_note_citations_day", "note_citations", ["day"])
    op.create_table(
        "passage_citations",
        sa.Column(
            "document_id",
            sa.Uuid(),
            sa.ForeignKey("documents.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("heading", sa.String(500), primary_key=True, server_default=""),
        sa.Column("day", sa.Date(), primary_key=True),
        sa.Column("count", sa.Integer(), nullable=False, server_default="0"),
    )
    op.create_index("ix_passage_citations_day", "passage_citations", ["day"])
    op.create_table(
        "knowledge_gaps",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "collection_id",
            sa.Uuid(),
            sa.ForeignKey("collections.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("kind", sa.String(20), nullable=False, server_default="question"),
        sa.Column("question", sa.String(300), nullable=False),
        sa.Column("count", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("best_score", sa.Float(), nullable=True),
        sa.Column(
            "first_seen", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column(
            "last_seen", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column("dismissed_at", sa.DateTime(timezone=True), nullable=True),
        sa.UniqueConstraint("collection_id", "kind", "question", name="ux_knowledge_gaps"),
    )
    op.create_index("ix_knowledge_gaps_collection_id", "knowledge_gaps", ["collection_id"])


def downgrade() -> None:
    op.drop_index("ix_knowledge_gaps_collection_id", table_name="knowledge_gaps")
    op.drop_table("knowledge_gaps")
    op.drop_index("ix_passage_citations_day", table_name="passage_citations")
    op.drop_table("passage_citations")
    op.drop_index("ix_note_citations_day", table_name="note_citations")
    op.drop_table("note_citations")
