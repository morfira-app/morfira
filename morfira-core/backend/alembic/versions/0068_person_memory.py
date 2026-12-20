"""A person's memory: `person_memory` (Core ADR-097)

Until now every memory entry belonged to an agent (`agent_memory.agent_id`, mandatory). The
personal assistant is replaceable, its memory is not — it now hangs on the person
and carries its origin per entry.

What personal agents (`agents.owner`) have so far stored in `agent_memory` moves over: same
text, same kind, same weight, origin `migrated` with the name of the agent. Also from
removed agents — their entries were no longer reachable through any route up to here. The
memory of the specialist agents stays where it is.

Revision ID: 0068
Revises: 0067
Create Date: 2026-11-29
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0068"
down_revision: str | None = "0067"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "person_memory",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("owner", sa.String(200), nullable=False),
        sa.Column("kind", sa.String(20), nullable=False, server_default="user_pref"),
        sa.Column("content", sa.Text(), nullable=False),
        sa.Column("importance", sa.Float(), nullable=False, server_default="1.0"),
        sa.Column("status", sa.String(20), nullable=False, server_default="confirmed"),
        sa.Column("source_kind", sa.String(20), nullable=False, server_default="person"),
        sa.Column("source_ref", sa.String(200), nullable=True),
        sa.Column("source_label", sa.String(200), nullable=True),
        sa.Column("evidence", sa.Text(), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.func.now()
        ),
        sa.Column("updated_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.create_index("ix_person_memory_owner", "person_memory", ["owner"])
    op.create_index("ix_person_memory_source_ref", "person_memory", ["source_ref"])

    # Move: entries of personal agents belong to the person. `m.id` is taken over — an
    # identifier that an administration already knows stays the same.
    op.execute(
        """
        INSERT INTO person_memory
            (id, owner, kind, content, importance, status, source_kind, source_label, created_at)
        SELECT m.id, a.owner, m.kind, m.content, m.importance, 'confirmed', 'migrated', a.name,
               m.created_at
          FROM agent_memory m
          JOIN agents a ON a.id = m.agent_id
         WHERE a.owner IS NOT NULL
        """
    )
    op.execute(
        "DELETE FROM agent_memory WHERE agent_id IN (SELECT id FROM agents WHERE owner IS NOT NULL)"
    )


def downgrade() -> None:
    # Only what came from the agent and whose agent still exists goes back to it.
    op.execute(
        """
        INSERT INTO agent_memory (id, agent_id, kind, content, importance, user_key, created_at)
        SELECT p.id, a.id, p.kind, p.content, p.importance, p.owner, p.created_at
          FROM person_memory p
          JOIN agents a ON a.name = p.source_label AND a.owner = p.owner
         WHERE p.source_kind = 'migrated'
        """
    )
    op.drop_index("ix_person_memory_source_ref", table_name="person_memory")
    op.drop_index("ix_person_memory_owner", table_name="person_memory")
    op.drop_table("person_memory")
