-- 173 — Saved queries as views in the schema of their app (ADR 0219).
--
-- Access' “query on query”: a query saved in the SQL editor becomes a view
-- `<application.db_schema>.<name>` and is then usable like a table (palette, data source,
-- other queries). **The row here is the truth, the view follows it** — like schema row and
-- table (ADR 0210/0212): creating, changing and removing run only via the DDL service as
-- `app_owner`; import, version rollback and startup re-create the views from these rows.
--
-- The view reads with the permissions of the **caller** (`security_invoker = on`): it is no tunnel past
-- the roles per app and their grants (ADR 0216/0217).

BEGIN;

CREATE TABLE IF NOT EXISTS app.application_saved_query (
  id           serial PRIMARY KEY,
  app_id       integer NOT NULL REFERENCES app.application(id) ON DELETE CASCADE,
  name         text NOT NULL CHECK (name ~ '^[a-z][a-z0-9_]{0,62}$'),
  sql          text NOT NULL,
  beschreibung text,
  erstellt_von text,
  erstellt_am  timestamptz NOT NULL DEFAULT now(),
  geaendert_am timestamptz NOT NULL DEFAULT now(),
  UNIQUE (app_id, name)
);

CREATE INDEX IF NOT EXISTS application_saved_query_app_idx ON app.application_saved_query (app_id);

COMMIT;
