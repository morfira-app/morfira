"""The `assistent` template submits changes for approval (Core ADR-104)

Until phase 4 the personal assistant only read; its profile said "Du liest nur. Du änderst
nichts, schickst nichts und löst nichts aus." ("You only read. You change
nothing, send nothing and trigger nothing.") Now it can submit an action for approval
(`apps_propose_action`), which the person approves. This migration swaps the sentence in an
existing template — only if it still stands there verbatim; a changed profile stays.

Revision ID: 0071
Revises: 0070
Create Date: 2026-12-01
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0071"
down_revision: str | None = "0070"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

#: Verbatim as in `app/db/seed_data.py` (`ASSISTANT_HANDELN_ALT`, `ASSISTANT_HANDELN`).
ALT = "Du liest nur. Du änderst nichts, schickst nichts und löst nichts aus."
NEU = (
    "Du änderst nichts selbst. Möchte die Person etwas ändern, legst du es mit "
    "apps_propose_action zur\nFreigabe vor; sie gibt es frei. Ohne ihre Freigabe schickst du "
    "nichts und löst nichts aus."
)


def _tausche(von: str, nach: str) -> None:
    op.get_bind().execute(
        sa.text(
            "UPDATE agents SET profile_md = replace(profile_md, :von, :nach) "
            "WHERE name = 'assistent' AND is_template AND deleted_at IS NULL "
            "AND position(:von in coalesce(profile_md, '')) > 0"
        ),
        {"von": von, "nach": nach},
    )


def upgrade() -> None:
    _tausche(ALT, NEU)


def downgrade() -> None:
    _tausche(NEU, ALT)
