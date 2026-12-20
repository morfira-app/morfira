"""MCP access carries its own groups — core.api_keys.principal_groups

An API key has so far widened the ACL scope only in two ways (ADR-018): `admin` sees
everything (`UNRESTRICTED`), `act_as` speaks for an end user and gets that user's groups from the
header `X-End-User-Groups`. Neither fits a **third-party consumer** over MCP:
it is not a system context, so it must not see everything — and it speaks for nobody, so
it cannot send along a foreign identity either. Without a third way the only choice left was
between "sees public documents only" (unusable) and `admin` (negligent).

This column is the third way: the groups hang on the **key**, assigned by the operator
when the access is created. So the caller does not decide on its own permissions (header,
forgeable), the configuration does (database, changeable only through the admin area).

Why JSONB and not a table of its own: the groups are a short list, read together and
written together, without an identity of its own — the same reasoning as for `scopes`
right next to it. A mapping table would bring a join for a value that is never queried
individually.

The default is the **empty** list, not NULL: fail-closed. An access without explicitly
assigned groups sees public documents and nothing else.

Revision ID: 0034
Revises: 0033
Create Date: 2026-08-01
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0034"
down_revision: str | None = "0033"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "api_keys",
        sa.Column(
            "principal_groups",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
            server_default="[]",
        ),
    )


def downgrade() -> None:
    op.drop_column("api_keys", "principal_groups")
