"""Audit trail for configuration changes (audit S-14) — core.audit_log

Core logged requests (`api_log`, with a retention period) and versioned entities
(`config_versions`) — but there was **no** trail that answers: *who* changed *what*
*when*? For a platform whose configuration decides which model sees which data,
that is the most obvious question after an incident — and Art. 5(2) GDPR demands it as
accountability.

**It is written in one place** (`AuditTrailMiddleware`): every successful modifying
request to the admin area. Complete **by construction** — a new route cannot forget the
entry. Before/after values are deliberately not included: the versioned entities have them
in `config_versions`, and two truths about the same event would be worse than one.

**Changes are blocked, deletion is not.** A `BEFORE UPDATE` trigger rejects every change:
whoever wants to hide something changes a row. Deletion stays possible because retention could
not work otherwise — and a gap is noticed, a forged entry is not.

Revision ID: 0033
Revises: 0032
Create Date: 2026-07-31
"""

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "0033"
down_revision: str | None = "0032"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.create_table(
        "audit_log",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("actor", sa.String(length=100), nullable=True),
        sa.Column("method", sa.String(length=10), nullable=False),
        sa.Column("route", sa.String(length=255), nullable=False),
        sa.Column("status_code", sa.Integer(), nullable=False),
        sa.Column("detail", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now()),
    )
    op.create_index("ix_audit_log_created_at", "audit_log", ["created_at"])

    # Append-only, as far as retention allows: the database itself rejects changes —
    # not the application, which an attacker would have in hand.
    op.execute(
        """
        CREATE OR REPLACE FUNCTION core.audit_log_is_append_only() RETURNS trigger AS $$
        BEGIN
            RAISE EXCEPTION 'audit_log entries cannot be modified';
        END;
        $$ LANGUAGE plpgsql;
        """
    )
    op.execute(
        """
        CREATE TRIGGER audit_log_no_update BEFORE UPDATE ON core.audit_log
        FOR EACH ROW EXECUTE FUNCTION core.audit_log_is_append_only();
        """
    )


def downgrade() -> None:
    op.execute("DROP TRIGGER IF EXISTS audit_log_no_update ON core.audit_log")
    op.execute("DROP FUNCTION IF EXISTS core.audit_log_is_append_only()")
    op.drop_index("ix_audit_log_created_at", table_name="audit_log")
    op.drop_table("audit_log")
