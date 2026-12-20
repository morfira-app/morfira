"""A conversation history belongs to a person — chat_history.end_user (ADR-026)

`chat_history` knew only the `session_id`. Whoever knew one could harvest from it:
`harvest_from_session` checks the claimed evidence against the permissions, but not the conversation
itself. That was harmless only as long as Apps stored no histories at all —
with the `session_id` from Apps (L5) it would have become live. That is why this migration comes
**before**
that change.

`end_user` records under whose identity the exchange arose. NULL means "without identity"
(administration, system run, third-party MCP access) — only an unrestricted principal may
harvest from that; whoever asks as a person harvests only from their own conversations.

Existing rows stay NULL: nobody knows anymore who they belong to, and guessing would here be an
attribution of conversation content to a person.

Revision ID: 0038
Revises: 0037
Create Date: 2026-09-13
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0038"
down_revision: str | None = "0037"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("chat_history", sa.Column("end_user", sa.String(length=200), nullable=True))
    # The question on the hot path is "who owns this session": session plus owner.
    op.create_index(
        "ix_chat_history_session_user", "chat_history", ["session_id", "end_user"], unique=False
    )


def downgrade() -> None:
    op.drop_index("ix_chat_history_session_user", table_name="chat_history")
    op.drop_column("chat_history", "end_user")
