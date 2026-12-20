"""Typed properties of a note (K11) — documents.properties

Tags answer "what is it about", but not "where does it stand". Views such as "all open
decisions" or "contracts that expire in 2027" need named fields with values — and in a note
those are written where one writes anyway: in the YAML front matter.

**Typed here means: the values keep their YAML type.** `frist: 2027-03-01` stays a date,
`offen: true` a boolean, `betrag: 1200` a number. Turning everything into strings would be
simpler and would make every sort and every comparison guesswork later on.

A JSONB field instead of a key-value table: a note's properties are always read together with it
and written together with it — a second table would bring a join for every note and not a single
query that could not be answered without it.

**Deliberately without a GIN index.** One for `properties @> '{"status":"offen"}'` would be the
obvious
choice — but that operator is never the query path: a filter from an address compares more loosely
than JSONB
(`1200`/`1200.0`, `true`/`True`, case, a hit within a list), and the
visibility check loads the rows anyway. An index that no query uses costs time on
every write and claims an access path that does not exist — it comes together with
the query that needs it, in a migration of its own.

`tags` stays out: it has had a column of its own since W5, and two truths about the same piece of
information
are worse than an incomplete one.

Revision ID: 0031
Revises: 0030
Create Date: 2026-07-30
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0031"
down_revision: str | None = "0030"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column(
        "documents",
        sa.Column(
            "properties",
            postgresql.JSONB(astext_type=sa.Text()),
            nullable=False,
            server_default="{}",
        ),
    )


def downgrade() -> None:
    op.drop_column("documents", "properties")
