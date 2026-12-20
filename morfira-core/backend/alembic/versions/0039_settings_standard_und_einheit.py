"""A setting says what its default is and what it counts in (H7)

The settings API delivered per key a description, type and category — but **no
default value and no unit**. Whoever had set `log_retention_days` to 7 could no longer
find out that 90 was intended; and whether `agent_cache_ttl_s` counts in seconds or minutes
was only in the name, if one knew how to read it.

`default_value` is the value the seed provides — the way back if someone has strayed.
It belongs to the code, not to the operator: the seed carries it along and updates it on later runs,
while `value` is left untouched.

`unit` is set where the unit can be read from the name (`*_days`, `*_s`, `*_chars`, …) —
derived instead of maintained per key, so that a new key gets it automatically.

Existing rows get their default on the next seed run (`seed_settings` now also updates the
description fields for existing keys). Until then they stay empty — that is
visible and harmless.

Revision ID: 0039
Revises: 0038
Create Date: 2026-09-21
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0039"
down_revision: str | None = "0038"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "settings",
        sa.Column("default_value", sa.Text(), nullable=False, server_default=""),
    )
    op.add_column(
        "settings",
        sa.Column("unit", sa.String(length=30), nullable=False, server_default=""),
    )


def downgrade() -> None:
    op.drop_column("settings", "unit")
    op.drop_column("settings", "default_value")
