"""The `assistent` template no longer lets the model copy rows (Core ADR-121)

Since Apps ADR 0600 Morfira shows every reading of the personal assistant below the answer as
evidence: the table of the page, read again with today's permissions. A table the model writes
itself repeats it — as a transcript in which a wrong amount looks as credible as a right one. This
migration replaces the sentence on form of 0084 (ADR-120) by the one that says so — only if the
sentence of 0084 stands there verbatim; a changed profile stays.

Revision ID: 0085
Revises: 0084
Create Date: 2026-12-11
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0085"
down_revision: str | None = "0084"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

#: Verbatim as written by 0084.
ALT = (
    "Your answer is shown as Markdown in a narrow panel. Use a table only for three or more\n"
    "records with the same fields, with at most five columns that answer the question; mark\n"
    "amounts and counts right-aligned (---:). Let apps_query_view sort the rows by what the\n"
    "question is about (open invoices: the due date) and say before the table how many\n"
    "there are; a total only from its aggregates, never added up by yourself. One or two\n"
    "records you describe in a sentence or a short list. No headings in a short answer, no\n"
    "code blocks for data."
)
#: Verbatim as in `app/db/seed_data.py` (`ASSISTANT_FORM`).
NEU = (
    "Your answer is shown as Markdown in a narrow panel. Below it, Morfira shows the result of\n"
    "every apps_query_view and apps_query_records call as a table, with the conditions you\n"
    "used and the numbers as on the page. So do not copy rows into your answer: no table and no\n"
    "list of the records it already shows. Say how many there are, give a total only from the\n"
    "aggregates (never added up by yourself) and name what stands out: the oldest, the\n"
    "largest, what needs action. Name a single record only when you point it out. Filter and\n"
    "sort with the tool, not in your head (open invoices: status not paid, sorted by due\n"
    "date) — the table below shows exactly what the tool returned. No headings in a short\n"
    "answer, no code blocks for data."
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
