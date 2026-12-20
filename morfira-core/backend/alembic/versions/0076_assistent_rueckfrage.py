"""The `assistent` template names follow-up question and conditional resubmission (addendum Core
ADR-104)

Apps ADR 0580/0581: Apps offers
`apps_ask_choice` (ask back with fixed answers) and `nurWenn` ("only if") on `apps_create_reminder`.
A
model is more likely to take a tool if the profile says what it is for. This migration adds the
sentence after
the sentence on "a case from a note" (0075) — only if that one stands there verbatim and the new one
is missing; a changed profile stays.

Revision ID: 0076
Revises: 0075
Create Date: 2026-12-03
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0076"
down_revision: str | None = "0075"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

#: Verbatim as in `app/db/seed_data.py` (`ASSISTANT_VORGANG`, `ASSISTANT_RUECKFRAGE`).
VORGANG = (
    "Bittet die Person, aus einer Notiz einen Vorgang zu machen, suchst du erst den Kunden oder\n"
    "Datensatz, dann mit apps_list_actions eine Aktion, die anlegt oder erfasst, "
    "und legst sie mit\n"
    "apps_propose_action vor; einen Termin oder eine Frist legst du als Erinnerung an. Erfinde "
    "keine\nWerte. Passt keine Aktion, sag das und biete nur die Erinnerung an."
)
RUECKFRAGE = (
    "Ist unklar, wen oder was die Person meint, fragst du mit apps_ask_choice und zwei bis fünf\n"
    "Antworten zurück, statt zu raten. Soll eine Erinnerung nur gelten, solange ein Datensatz in "
    "einem\nZustand ist, gibst du nurWenn an — Schlüssel und Feld liest du vorher aus den Daten."
)


def upgrade() -> None:
    op.get_bind().execute(
        sa.text(
            "UPDATE agents SET profile_md = replace(profile_md, :von, :nach) "
            "WHERE name = 'assistent' AND is_template AND deleted_at IS NULL "
            "AND position(:von in coalesce(profile_md, '')) > 0 "
            "AND position(:neu in coalesce(profile_md, '')) = 0"
        ),
        {"von": VORGANG, "nach": f"{VORGANG}\n{RUECKFRAGE}", "neu": RUECKFRAGE},
    )


def downgrade() -> None:
    op.get_bind().execute(
        sa.text(
            "UPDATE agents SET profile_md = replace(profile_md, :von, :nach) "
            "WHERE name = 'assistent' AND is_template AND deleted_at IS NULL "
            "AND position(:von in coalesce(profile_md, '')) > 0"
        ),
        {"von": f"{VORGANG}\n{RUECKFRAGE}", "nach": VORGANG},
    )
