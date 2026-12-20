"""Color and icon of a section: `note_folders.color`, `note_folders.icon` (Core ADR-091)

Presentation for everyone who uses the collection — like the order (ADR-067). `color` is a
palette key (`blau`), not a color value: which keys exist is decided by the interface.
`icon` is `<set>:<name>` or a short emoji. Both nullable — without a value the section stays
as it was.

Revision ID: 0065
Revises: 0064
Create Date: 2026-11-27
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0065"
down_revision: str | None = "0064"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("note_folders", sa.Column("color", sa.String(32), nullable=True))
    op.add_column("note_folders", sa.Column("icon", sa.String(100), nullable=True))


def downgrade() -> None:
    op.drop_column("note_folders", "icon")
    op.drop_column("note_folders", "color")
