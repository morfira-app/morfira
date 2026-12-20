"""Bounds of personal agents: `agents.personal_instructions` and cleanup (Core ADR-093)

A personal agent can never do more than its template (ADR-086). Three things did not hold that:
the person's own instruction stood as a prompt block between those of the template, it inherited the
MCP servers of the template together with their access, and its heartbeat ran without a person. This
revision creates
the dedicated column and cleans up existing personal agents:

- the block `context`/99 that deriving created moves into the column;
- assigned MCP servers are detached;
- the heartbeat is switched off (the schedule stays in place).

Revision ID: 0066
Revises: 0065
Create Date: 2026-11-28
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0066"
down_revision: str | None = "0065"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

#: The place where `derive_personal` wrote the own instruction until now.
_PERSONAL_ORDER = 99


def upgrade() -> None:
    op.add_column("agents", sa.Column("personal_instructions", sa.Text(), nullable=True))
    bind = op.get_bind()
    personal = [
        row[0]
        for row in bind.execute(sa.text("SELECT id FROM agents WHERE owner IS NOT NULL")).all()
    ]
    for agent_id in personal:
        blocks = bind.execute(
            sa.text(
                "SELECT id, content FROM agent_prompts "
                "WHERE agent_id = :agent AND type = 'context' AND order_index = :pos"
            ),
            {"agent": agent_id, "pos": _PERSONAL_ORDER},
        ).all()
        # Exactly one such block is unambiguously the own instruction. With several (the template
        # itself carried
        # one at this place) everything stays as it is — better one block too many than
        # one from the template that the person could rewrite afterwards.
        if len(blocks) == 1:
            bind.execute(
                sa.text("UPDATE agents SET personal_instructions = :text WHERE id = :agent"),
                {"text": blocks[0][1], "agent": agent_id},
            )
            bind.execute(sa.text("DELETE FROM agent_prompts WHERE id = :id"), {"id": blocks[0][0]})
        bind.execute(
            sa.text("DELETE FROM agent_mcp_servers WHERE agent_id = :agent"), {"agent": agent_id}
        )
    bind.execute(
        sa.text("UPDATE agents SET heartbeat_enabled = :off WHERE owner IS NOT NULL"),
        {"off": False},
    )


def downgrade() -> None:
    op.drop_column("agents", "personal_instructions")
