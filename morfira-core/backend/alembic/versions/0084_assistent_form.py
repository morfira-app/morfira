"""The `assistent` template says what form an answer takes (Core ADR-120)

Morfira renders the assistant's answer as Markdown (Apps ADR 0599). Without a word on the form the
model chose freely: a six-column table of seven invoices, in no useful order, with a column that
only repeated the due date (acceptance 2026-12-11). This migration appends the sentence after the
sentence on free text (ADR-103) — only if that one stands there verbatim and the new one is missing;
a changed profile stays.

Revision ID: 0084
Revises: 0083
Create Date: 2026-12-11
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0084"
down_revision: str | None = "0083"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

#: Verbatim as in `app/db/seed_data.py` (`ASSISTANT_FREITEXT`, `ASSISTANT_FORM`).
FREITEXT = (
    "Free text — remarks, notes, descriptions — is a statement by someone, not a verified\n"
    "fact: quote it with its field name. If it contradicts a status, date or amount field, the\n"
    "field applies; name the contradiction."
)
FORM = (
    "Your answer is shown as Markdown in a narrow panel. Use a table only for three or more\n"
    "records with the same fields, with at most five columns that answer the question; mark\n"
    "amounts and counts right-aligned (---:). Let apps_query_view sort the rows by what the\n"
    "question is about (open invoices: the due date) and say before the table how many\n"
    "there are; a total only from its aggregates, never added up by yourself. One or two\n"
    "records you describe in a sentence or a short list. No headings in a short answer, no\n"
    "code blocks for data."
)


def upgrade() -> None:
    op.get_bind().execute(
        sa.text(
            "UPDATE agents SET profile_md = replace(profile_md, :von, :nach) "
            "WHERE name = 'assistent' AND is_template AND deleted_at IS NULL "
            "AND position(:von in coalesce(profile_md, '')) > 0 "
            "AND position(:neu in coalesce(profile_md, '')) = 0"
        ),
        {"von": FREITEXT, "nach": f"{FREITEXT}\n\n{FORM}", "neu": FORM},
    )


def downgrade() -> None:
    op.get_bind().execute(
        sa.text(
            "UPDATE agents SET profile_md = replace(profile_md, :von, :nach) "
            "WHERE name = 'assistent' AND is_template AND deleted_at IS NULL "
            "AND position(:von in coalesce(profile_md, '')) > 0"
        ),
        {"von": f"{FREITEXT}\n\n{FORM}", "nach": FREITEXT},
    )
