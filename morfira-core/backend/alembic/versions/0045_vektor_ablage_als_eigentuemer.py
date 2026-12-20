"""Create vector stores through owner-role functions (ADR-046)

The vectors live in tables per dimension (`chunk_vectors_<dim>`, ADR-006); an embedder move
builds its new vectors in a staging store (`chunk_vectors_mig_<id>`, ADR-022). The runtime used to
create both itself — with `CREATE TABLE IF NOT EXISTS`. Since the runtime runs as `core_rt`
without structure privileges (ADR-045), that failed on **every** first access after a restart:
PostgreSQL checks the `CREATE` privilege on the schema before it looks whether the table already
exists.
Every note save, every knowledge question and every import ended in a 500.

The three functions here do exactly the creating and removing of these stores — as their owner
(`SECURITY DEFINER`), with checked arguments and a fixed search path. The runtime thus gets the
one structure privilege it really needs, and no other. What the functions create belongs to
the owner role; the default privileges from `scripts/db/rollen.sql` give `core_rt` immediate
read and write on it.

Revision ID: 0045
Revises: 0044
Create Date: 2026-10-04
"""

from collections.abc import Sequence

from alembic import op

revision: str = "0045"
down_revision: str | None = "0044"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

FUNKTIONEN = (
    "vektor_partition_sichern(integer, integer, integer)",
    "vektor_ablage_anlegen(text, integer)",
    "vektor_ablage_entfernen(text)",
)


def funktionen_sql(schema: str, vector_schema: str) -> list[str]:
    """The SQL of the three functions, one entry per statement (asyncpg does not accept multiple
    statements in one call).

    ``schema`` is the table schema (default `core`), ``vector_schema`` that of the extension
    `vector` — in grown installations also `core`, in others `public`. Both are in the
    function's fixed search path; a caller cannot bend it."""
    pfad = f"pg_catalog, {_ident(schema)}, {_ident(vector_schema)}"
    s = _literal(schema)
    partition = f"""
CREATE OR REPLACE FUNCTION {_ident(schema)}.vektor_partition_sichern(
    p_dim integer, p_m integer, p_ef integer
) RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = {pfad} AS $$
DECLARE
  t text := 'chunk_vectors_' || p_dim;
BEGIN
  IF p_dim IS NULL OR p_dim < 1 OR p_dim > 16000 THEN
    RAISE EXCEPTION 'invalid embedding dimension %', p_dim;
  END IF;
  IF p_m IS NULL OR p_m < 2 OR p_m > 100 OR p_ef IS NULL OR p_ef < 4 OR p_ef > 1000 THEN
    RAISE EXCEPTION 'invalid hnsw parameters m=% ef_construction=%', p_m, p_ef;
  END IF;
  EXECUTE format(
    'CREATE TABLE IF NOT EXISTS %I.%I (chunk_id uuid PRIMARY KEY REFERENCES %I.chunks(id) '
    'ON DELETE CASCADE, collection_id uuid NOT NULL, embedding vector(%s) NOT NULL)',
    {s}, t, {s}, p_dim);
  EXECUTE format(
    'CREATE INDEX IF NOT EXISTS %I ON %I.%I USING hnsw (embedding vector_cosine_ops) '
    'WITH (m = %s, ef_construction = %s)', 'ix_' || t || '_hnsw', {s}, t, p_m, p_ef);
  EXECUTE format(
    'CREATE INDEX IF NOT EXISTS %I ON %I.%I (collection_id)', 'ix_' || t || '_collection', {s}, t);
END $$"""
    anlegen = f"""
CREATE OR REPLACE FUNCTION {_ident(schema)}.vektor_ablage_anlegen(p_name text, p_dim integer)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = {pfad} AS $$
BEGIN
  IF p_name IS NULL OR p_name !~ '^chunk_vectors_mig_[0-9a-f]{{32}}$' THEN
    RAISE EXCEPTION 'invalid staging table name %', p_name;
  END IF;
  IF p_dim IS NULL OR p_dim < 1 OR p_dim > 16000 THEN
    RAISE EXCEPTION 'invalid embedding dimension %', p_dim;
  END IF;
  EXECUTE format(
    'CREATE TABLE IF NOT EXISTS %I.%I (chunk_id uuid PRIMARY KEY, embedding vector(%s) NOT NULL)',
    {s}, p_name, p_dim);
END $$"""
    entfernen = f"""
CREATE OR REPLACE FUNCTION {_ident(schema)}.vektor_ablage_entfernen(p_name text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path = {pfad} AS $$
BEGIN
  IF p_name IS NULL OR p_name !~ '^chunk_vectors_mig_[0-9a-f]{{32}}$' THEN
    RAISE EXCEPTION 'invalid staging table name %', p_name;
  END IF;
  EXECUTE format('DROP TABLE IF EXISTS %I.%I', {s}, p_name);
END $$"""
    return [partition, anlegen, entfernen] + [
        f"REVOKE ALL ON FUNCTION {_ident(schema)}.{f} FROM PUBLIC" for f in FUNKTIONEN
    ]


def _ident(name: str) -> str:
    return '"' + name.replace('"', '""') + '"'


def _literal(value: str) -> str:
    return "'" + value.replace("'", "''") + "'"


def upgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name != "postgresql":
        return  # SQLite (tests) has no vector tables
    schema = bind.exec_driver_sql("SELECT current_schema()").scalar_one()
    vector_schema = bind.exec_driver_sql(
        "SELECT n.nspname FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace "
        "WHERE e.extname = 'vector'"
    ).scalar()
    for statement in funktionen_sql(schema, vector_schema or schema):
        op.execute(statement)
    # The runtime role may call them. If core_owner creates the functions, the default privileges
    # already grant that; if the migration still runs as superuser (instance before the switchover),
    # `scripts/db/rollen.sql` catches up on it during the switchover — this block covers the interim
    # state.
    grants = "".join(
        f"GRANT EXECUTE ON FUNCTION {_ident(schema)}.{f} TO core_rt; " for f in FUNKTIONEN
    )
    op.execute(
        "DO $$ BEGIN IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'core_rt') THEN "
        + grants
        + "END IF; END $$"
    )


def downgrade() -> None:
    bind = op.get_bind()
    if bind.dialect.name != "postgresql":
        return
    for f in FUNKTIONEN:
        op.execute(f"DROP FUNCTION IF EXISTS {f}")
