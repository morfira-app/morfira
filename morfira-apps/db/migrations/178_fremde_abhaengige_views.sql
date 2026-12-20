-- 178 — Views of other schemas that depend on an app schema (ADR 0224).
--
-- Via a schema grant (ADR 0217) a saved query — a view in the schema of its app (ADR 0219) — can
-- point to tables of **another** app. If that other app is deleted, its `DROP SCHEMA … CASCADE` would
-- silently take the view with it. This function names it beforehand: all views
-- outside `p_schema` that depend on a relation in `p_schema` — transitively, so also a
-- query on such a query (in whichever app).
--
-- Pure catalog read (pg_depend/pg_rewrite), without permissions beyond its own. As a function,
-- so that the Apps service and the Postgres guard (Core `test_db_rollen_postgres.py`) use the same
-- query instead of two copies.

BEGIN;

CREATE OR REPLACE FUNCTION app.fremde_abhaengige_views(p_schema text)
RETURNS TABLE (schema text, name text)
LANGUAGE sql STABLE
AS $$
  WITH RECURSIVE quelle AS (
    SELECT c.oid FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE n.nspname = p_schema
  ),
  deps AS (
    -- First level: every view whose rule names a relation of the schema (also views therein).
    SELECT v.oid
      FROM pg_depend d
      JOIN pg_rewrite r ON r.oid = d.objid
      JOIN pg_class v ON v.oid = r.ev_class
     WHERE d.classid = 'pg_rewrite'::regclass
       AND d.refobjid IN (SELECT oid FROM quelle)
       AND v.relkind = 'v'
    UNION
    -- Onward: views on these views. UNION instead of UNION ALL — that is how the recursion ends.
    SELECT v.oid
      FROM deps
      JOIN pg_depend d ON d.refobjid = deps.oid AND d.classid = 'pg_rewrite'::regclass
      JOIN pg_rewrite r ON r.oid = d.objid
      JOIN pg_class v ON v.oid = r.ev_class AND v.relkind = 'v'
  )
  SELECT n.nspname::text, c.relname::text
    FROM deps
    JOIN pg_class c ON c.oid = deps.oid
    JOIN pg_namespace n ON n.oid = c.relnamespace
   WHERE n.nspname <> p_schema
   ORDER BY 1, 2
$$;

COMMIT;
