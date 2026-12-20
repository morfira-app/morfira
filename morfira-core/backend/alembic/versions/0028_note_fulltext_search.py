"""Full-text and trigram search over notes (K4) — generated tsvector column + indexes

Two signals get their data basis here:

* **Full text** (`search_tsv`): a *generated* column, so that application code does not have to
  maintain it — whoever writes a document (note editor, ingestion, import) gets the index right
  automatically. Weight `A` for the title, `B` for the body: a hit in the title weighs more than
  one in the running text.
* **Trigram** (`pg_trgm`): catches what the German configuration cannot do. It stems
  ("Rechnungen" → "Rechnung"), **but does not split compounds** — a search for "Rechnung" does not
  find "Rechnungsnummer" (measured in V6, `docs/WISSEN-SPIKES.md`). In German that is exactly the
  most common search case. Trigram similarity returns 0.47 for it and incidentally covers typos.

`to_tsvector(regconfig, text)` is immutable only in the **two-argument** form and therefore allowed
in a generated column — hence the explicit `::regconfig` cast instead of `'german'`.

The column is deliberately **not** in the ORM model: SQLite (tests) has neither `tsvector` nor
`pg_trgm`, and `create_all` would fail on it. The search service addresses it through raw SQL and
has a separate fallback path for SQLite, explicitly named as such.

Revision ID: 0028
Revises: 0027
Create Date: 2026-07-29
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0028"
down_revision: str | None = "0027"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute("CREATE EXTENSION IF NOT EXISTS pg_trgm")

    op.execute(
        """
        ALTER TABLE documents ADD COLUMN search_tsv tsvector
        GENERATED ALWAYS AS (
            setweight(to_tsvector('german'::regconfig, coalesce(title, '')), 'A') ||
            setweight(to_tsvector('german'::regconfig, coalesce(body_md, '')), 'B')
        ) STORED
        """
    )
    op.execute("CREATE INDEX ix_documents_search_tsv ON documents USING GIN (search_tsv)")

    # Trigram indexes for partial-word hits. The one on `body_md` is the more expensive of the two —
    # it is needed anyway, because the compound being searched for is usually in the body and not
    # in the title.
    #
    # The operator class is **schema-qualified**, with the schema the extension actually lives
    # in: the application pins its `search_path` to the table schema (default `core`), but in
    # existing installations `pg_trgm` lives in `public` — there `gin_trgm_ops` is simply
    # invisible. On a fresh database the extension is created above in the same schema as the
    # tables; both cases must work.
    op.execute(
        """
        DO $$
        DECLARE trgm_schema text;
        BEGIN
            SELECT n.nspname INTO trgm_schema
            FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace
            WHERE e.extname = 'pg_trgm';

            EXECUTE format(
                'CREATE INDEX ix_documents_title_trgm ON documents '
                'USING GIN (title %I.gin_trgm_ops)', trgm_schema);
            EXECUTE format(
                'CREATE INDEX ix_documents_body_trgm ON documents '
                'USING GIN (body_md %I.gin_trgm_ops)', trgm_schema);
        END $$
        """
    )


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS ix_documents_body_trgm")
    op.execute("DROP INDEX IF EXISTS ix_documents_title_trgm")
    op.execute("DROP INDEX IF EXISTS ix_documents_search_tsv")
    op.execute("ALTER TABLE documents DROP COLUMN IF EXISTS search_tsv")
    # pg_trgm stays: other objects might use it, and a drop would not be reversible.
