"""Credentials do not belong in the plaintext configuration (K7, phase 0)

Three JSONB columns carried **potentially secrets in plaintext** and were returned in full by the
admin API:

* ``mcp_servers.env`` — for stdio servers this usually holds the API key of the target system
* ``notification_channels.config`` — the webhook URL of a Slack/Teams channel is a
  bearer equivalent
* ``plugins.config`` — whatever credentials a plugin needs

On the installation where this was noticed, all three were **empty**. It is a structural gap, not an
acute leak — but exactly the kind that becomes a data breach with the first export feature: a
package
would carry the plaintext along, while the already encrypted fields would be unusable on the target
instance.
The worst combination.

**The design is not new.** ``data_sources`` has always separated plaintext ``config`` (visible,
editable) from ``secret_encrypted`` (write-only, Fernet) and merges both on use.
That is exactly what the other three get. Encrypting the whole field would be the more convenient
way and
the worse one: with 34 plugin entries, most of which carry harmless settings,
the operator would lose insight into their own configuration to solve a problem that
concerns a few keys.

``settings.is_secret`` is added as a precaution: the table contains no secret today (checked),
but also has no mechanism that would protect one if somebody introduces one.

Revision ID: 0042
Revises: 0041
Create Date: 2026-09-23
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0042"
down_revision: str | None = "0041"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # The encrypted part — next to the plaintext column, not in its place.
    op.add_column("mcp_servers", sa.Column("env_secret_encrypted", sa.Text(), nullable=True))
    op.add_column("notification_channels", sa.Column("secret_encrypted", sa.Text(), nullable=True))
    op.add_column("plugins", sa.Column("secret_encrypted", sa.Text(), nullable=True))

    # Precaution: a setting can mark itself as secret. Whoever then wants to read the value
    # has to request it explicitly — otherwise the API only reports that it is set.
    op.add_column(
        "settings",
        sa.Column("is_secret", sa.Boolean(), nullable=False, server_default=sa.false()),
    )


def downgrade() -> None:
    op.drop_column("settings", "is_secret")
    op.drop_column("plugins", "secret_encrypted")
    op.drop_column("notification_channels", "secret_encrypted")
    op.drop_column("mcp_servers", "env_secret_encrypted")
