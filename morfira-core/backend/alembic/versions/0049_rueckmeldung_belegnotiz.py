"""Feedback names its evidence note: `feedback.document_id` + `heading` (Core ADR-058)

Knowledge expansion M2: a thumb on an answer from the knowledge refers to a source passage —
the note and the section the answer comes from. Only with that can upkeep later count
which note was reported as wrong (M3, finding kind `disputed`). Both columns are empty for every
other feedback, without a foreign key like `message_id`: the feedback is meant to survive the
deletion
of the note, it is evaluation, not a component.

Revision ID: 0049
Revises: 0048
Create Date: 2026-10-28
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0049"
down_revision: str | None = "0048"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("feedback", sa.Column("document_id", sa.Uuid(), nullable=True))
    op.add_column("feedback", sa.Column("heading", sa.String(500), nullable=True))
    op.create_index("ix_feedback_document_id", "feedback", ["document_id"])


def downgrade() -> None:
    op.drop_index("ix_feedback_document_id", table_name="feedback")
    op.drop_column("feedback", "heading")
    op.drop_column("feedback", "document_id")
