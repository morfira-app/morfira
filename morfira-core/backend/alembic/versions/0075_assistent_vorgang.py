"""The `assistent` template says how a note becomes a case (addendum Core ADR-104)

The bar gets a button "Als Vorgang" ("As a case") that
sends a
dictated note with a fixed task. So that the model does not merely turn it into a summary,
the profile names the way: look up the customer or record, submit a creating action, a
date as a reminder, invent nothing, say so if there is no matching action. This migration adds the
sentence after the sentence on reminders and routines — only if that one stands there verbatim and
the
new one is still missing; a changed profile stays.

Revision ID: 0075
Revises: 0074
Create Date: 2026-12-03
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0075"
down_revision: str | None = "0074"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

#: Verbatim as in `app/db/seed_data.py` (`ASSISTANT_ERINNERN`, `ASSISTANT_VORGANG`).
ERINNERN = (
    "Bittet die Person, sie an etwas zu erinnern, legst du die Erinnerung mit apps_create_reminder "
    "an.\nSoll etwas regelmäßig nachgesehen werden, liest du die Daten mit relativen Datumswerten "
    "(today,\nweek_start, month_start …) und schlägst mit apps_propose_routine eine Routine vor; "
    "einschalten tut\nsie selbst."
)
VORGANG = (
    "Bittet die Person, aus einer Notiz einen Vorgang zu machen, suchst du erst den Kunden oder\n"
    "Datensatz, dann mit apps_list_actions eine Aktion, die anlegt oder erfasst, "
    "und legst sie mit\n"
    "apps_propose_action vor; einen Termin oder eine Frist legst du als Erinnerung an. Erfinde "
    "keine\nWerte. Passt keine Aktion, sag das und biete nur die Erinnerung an."
)


def upgrade() -> None:
    op.get_bind().execute(
        sa.text(
            "UPDATE agents SET profile_md = replace(profile_md, :von, :nach) "
            "WHERE name = 'assistent' AND is_template AND deleted_at IS NULL "
            "AND position(:von in coalesce(profile_md, '')) > 0 "
            "AND position(:neu in coalesce(profile_md, '')) = 0"
        ),
        {"von": ERINNERN, "nach": f"{ERINNERN}\n{VORGANG}", "neu": VORGANG},
    )


def downgrade() -> None:
    op.get_bind().execute(
        sa.text(
            "UPDATE agents SET profile_md = replace(profile_md, :von, :nach) "
            "WHERE name = 'assistent' AND is_template AND deleted_at IS NULL "
            "AND position(:von in coalesce(profile_md, '')) > 0"
        ),
        {"von": f"{ERINNERN}\n{VORGANG}", "nach": ERINNERN},
    )
