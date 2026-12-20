"""Identifiers "morfira": Apps key and sender (Apps ADR 0368)

Renaming phase 2c-1. The key with which Apps addresses Morfira Core used to be called
`autarki-apps`;
it is called
`morfira-apps` — the name appears as originator in Core's logs. Validity and permissions do not hang
on the name, Apps notices nothing. `core-provision.sh` recognizes both names when revoking,
because an older backup brings the old one back.

The sender `smtp_from` changes only if it still has the old default — an address that was entered
belongs to the operator.

Revision ID: 0053
Revises: 0052
Create Date: 2026-11-01
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0053"
down_revision: str | None = "0052"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute("UPDATE api_keys SET name = 'morfira-apps' WHERE name = 'autarki-apps'")
    op.execute(
        "UPDATE settings SET value = 'morfira-core@localhost' "
        "WHERE key = 'smtp_from' AND value = 'autarki-core@localhost'"
    )


def downgrade() -> None:
    op.execute("UPDATE api_keys SET name = 'autarki-apps' WHERE name = 'morfira-apps'")
    op.execute(
        "UPDATE settings SET value = 'autarki-core@localhost' "
        "WHERE key = 'smtp_from' AND value = 'morfira-core@localhost'"
    )
