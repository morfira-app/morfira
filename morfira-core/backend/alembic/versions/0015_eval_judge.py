"""eval: evaluator column on runs + score/rationale on results (LLM-as-a-judge)

Revision ID: 0015
Revises: 0014
Create Date: 2026-06-26
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0015"
down_revision: str | None = "0014"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "eval_runs",
        sa.Column("evaluator", sa.String(30), nullable=False, server_default="contains"),
    )
    op.add_column(
        "eval_results",
        sa.Column("score", sa.Float(), nullable=False, server_default="0"),
    )
    op.add_column("eval_results", sa.Column("rationale", sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column("eval_results", "rationale")
    op.drop_column("eval_results", "score")
    op.drop_column("eval_runs", "evaluator")
