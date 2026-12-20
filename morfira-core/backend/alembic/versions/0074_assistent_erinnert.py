"""The `assistent` template names reminders and routines (addendum Core ADR-104)

Since phase 5 the personal assistant can create a reminder for its person
(`apps_create_reminder`) and propose a routine (`apps_propose_routine`). Its profile said
only "Du änderst nichts selbst … apps_propose_action" ("You change nothing yourself …") — a model
would therefore rather decline "remind me …" than take the tool. This migration adds the sentence
after the sentence on
acting — only if that one still stands there verbatim and the new one is still missing; a changed
profile
stays.

Revision ID: 0074
Revises: 0073
Create Date: 2026-12-02
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0074"
down_revision: str | None = "0073"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

#: Verbatim as in `app/db/seed_data.py` (`ASSISTANT_HANDELN`, `ASSISTANT_ERINNERN`).
HANDELN = (
    "Du änderst nichts selbst. Möchte die Person etwas ändern, legst du es mit "
    "apps_propose_action zur\nFreigabe vor; sie gibt es frei. Ohne ihre Freigabe schickst du "
    "nichts und löst nichts aus."
)
ERINNERN = (
    "Bittet die Person, sie an etwas zu erinnern, legst du die Erinnerung mit apps_create_reminder "
    "an.\nSoll etwas regelmäßig nachgesehen werden, liest du die Daten mit relativen Datumswerten "
    "(today,\nweek_start, month_start …) und schlägst mit apps_propose_routine eine Routine vor; "
    "einschalten tut\nsie selbst."
)


def upgrade() -> None:
    op.get_bind().execute(
        sa.text(
            "UPDATE agents SET profile_md = replace(profile_md, :von, :nach) "
            "WHERE name = 'assistent' AND is_template AND deleted_at IS NULL "
            "AND position(:von in coalesce(profile_md, '')) > 0 "
            "AND position(:neu in coalesce(profile_md, '')) = 0"
        ),
        {"von": HANDELN, "nach": f"{HANDELN}\n{ERINNERN}", "neu": ERINNERN},
    )


def downgrade() -> None:
    op.get_bind().execute(
        sa.text(
            "UPDATE agents SET profile_md = replace(profile_md, :von, :nach) "
            "WHERE name = 'assistent' AND is_template AND deleted_at IS NULL "
            "AND position(:von in coalesce(profile_md, '')) > 0"
        ),
        {"von": f"{HANDELN}\n{ERINNERN}", "nach": HANDELN},
    )
