"""A proposal that merges several entries: `person_memory.replaces` (Core ADR-100)

When the memory is full, the assistant proposes a condensed version. The
proposal names the entries it replaces; if the person accepts it, they disappear in the
same transaction. Empty for every ordinary entry.

Revision ID: 0069
Revises: 0068
Create Date: 2026-11-30
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0069"
down_revision: str | None = "0068"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "person_memory",
        sa.Column(
            "replaces",
            sa.JSON().with_variant(postgresql.JSONB(), "postgresql"),
            nullable=True,
        ),
    )


def downgrade() -> None:
    op.drop_column("person_memory", "replaces")
