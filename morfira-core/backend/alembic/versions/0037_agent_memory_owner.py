"""A memory belongs to a person — agent_memory.user_key (ADR-024)

`agent_memory` hung on `agent_id` alone. If an agent with a memory tool serves several
people, the preferences and episodes of all of them ended up in each individual's prompt — "the
assistant knows me" turned into a data leak.

`user_key` records the login name of the end user under which the entry was created. NULL means
agent-wide: what arises without an identity — heartbeat, autonomy, administration — still applies to
everyone.

Existing rows stay NULL and thus visible as before. That is deliberate: they arose under the
old rule, so they were already shared; attributing them to someone afterwards would be a
guess, disabling them a silent loss. Administration now shows them as "agent-wide" and
can delete them individually.

The composite index carries the one query on the hot path: the snapshot per
agent and person that every run loads once.

Revision ID: 0037
Revises: 0036
Create Date: 2026-09-13
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0037"
down_revision: str | None = "0036"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("agent_memory", sa.Column("user_key", sa.String(length=200), nullable=True))
    op.create_index(
        "ix_agent_memory_agent_user", "agent_memory", ["agent_id", "user_key"], unique=False
    )


def downgrade() -> None:
    op.drop_index("ix_agent_memory_agent_user", table_name="agent_memory")
    op.drop_column("agent_memory", "user_key")
