-- 268_bestandteile_von_morfira.sql
-- Built-in parts of Morfira: a marker on the app (ADR 0450).
--
-- The Core administration (“Core Console”) and “Wissen” (Knowledge) are apps that come with the software. The
-- product code refers to them directly (setup status, `notePage: '/wissen/notizen'`, help) —
-- yet they could be deleted, switched off, renamed and rebuilt like any app of the customer,
-- because the platform knew no marker “belongs to the product”. This column is it. On it hang
-- the protection on the server (phase 1), later shipping with the version and the fixed place in the
-- shell — not on the shortcut and not on the name.
--
-- `system_key`: the fixed key of the built-in part (the list `BESTANDTEILE` in
-- `@morfira/zod-schemas`), NULL for every app of the operator. Deliberately without CHECK on the values: the
-- list lives in the code, a second one in the database would drift apart at the next built-in part.
-- Each key at most once per instance (partial unique index).
--
-- The column travels in no bundle and no export (both name their columns explicitly): it
-- describes what this instance knows about the app. An exported copy is an app of the customer.
--
-- **Detection in existing data.** How does the migration recognize the factory bundle? What the seeds leave behind
-- (`scripts/seed-core-console.sh`, `scripts/seed-wissen.sh`) is present in every state of an instance:
--   * the app under the factory shortcut — or, if it was renamed, with this shortcut in
--     `application_rename` (ADR 0269; the seeds find it again the same way);
--   * the HTTP connectors of the bundle: `core-admin` (Console), `core-notes` (Knowledge). A
--     factory state (`is_factory`) or a version with origin “werk” arises, by contrast, only on
--     some paths (the Knowledge seed writes no factory state, a seed without `--update` no
--     version) — they do not qualify as markers.
-- Only both together mark: a customer app that happens to be called `wissen` does not carry the
-- connector of the bundle and stays what it is. A shortcut alone would have silently made it a
-- built-in part. If there are several candidates (a renamed built-in part and a new app
-- under the old shortcut, both with the connector), the one with the current shortcut wins, then the
-- older — and exactly one remains.
--
-- Reader role: the column carries nothing secret; it inherits the table permission from `application`.

BEGIN;

ALTER TABLE app.application ADD COLUMN IF NOT EXISTS system_key text;

CREATE UNIQUE INDEX IF NOT EXISTS uq_application_system_key
  ON app.application (system_key) WHERE system_key IS NOT NULL;

COMMENT ON COLUMN app.application.system_key IS
  'Bestandteil von Morfira (ADR 0450): fester Schlüssel aus BESTANDTEILE (@morfira/zod-schemas), NULL = App des Betreibers.';

WITH bestandteil (schluessel, kuerzel, connector) AS (
  VALUES ('core-verwaltung', 'core-console', 'core-admin'),
         ('wissen', 'wissen', 'core-notes')
),
kandidat AS (
  SELECT DISTINCT ON (b.schluessel) b.schluessel, a.id
    FROM bestandteil b
    JOIN app.application a
      ON a.slug = b.kuerzel
      OR EXISTS (SELECT 1 FROM app.application_rename r
                  WHERE r.app_id = a.id AND r.kind = 'slug' AND r.old_name = b.kuerzel)
   WHERE EXISTS (SELECT 1 FROM app.application_http_connector c
                  WHERE c.app_id = a.id AND c.name = b.connector)
   ORDER BY b.schluessel, (a.slug = b.kuerzel) DESC, a.id
)
UPDATE app.application a
   SET system_key = k.schluessel
  FROM kandidat k
 WHERE a.id = k.id
   AND a.system_key IS NULL
   AND NOT EXISTS (SELECT 1 FROM app.application x WHERE x.system_key = k.schluessel);

COMMIT;
