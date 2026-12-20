"""Classification and PII protection per model: `llm_models.data_location`, `.pii_action` (ADR-050)

The setups of the knowledge path called a model without `api_base` — i.e. OpenAI — and none had
a guardrail (measurement week 2026-10). Since ADR-050 the
factory treats every call to an **external** model according to its action, default `pseudonymize`.

Both columns are the **admin's setting**; `NULL` means default — the classification from
`api_base` or the LiteLLM prefix, the action from the classification. An existing model thus gets,
without
any action, the protection that corresponds to its address. No CHECK: an unknown value (say from
a configuration import) is treated like `NULL` when read, so it falls back to the protective
default; the admin API accepts only the known ones anyway.

Revision ID: 0046
Revises: 0045
Create Date: 2026-10-11
"""

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "0046"
down_revision: str | None = "0045"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("llm_models", sa.Column("data_location", sa.String(20), nullable=True))
    op.add_column("llm_models", sa.Column("pii_action", sa.String(20), nullable=True))


def downgrade() -> None:
    op.drop_column("llm_models", "pii_action")
    op.drop_column("llm_models", "data_location")
