-- 043_record_history.sql
-- A3: record history — traceability for app-owned working data. The config is already
-- versioned (G4, <parent>_version), the working data in the app record store (ADR 0030) so far was not.
-- This table holds, per write (create/update/delete), a snapshot of the data AFTER the
-- change including author + timestamp. Written on the same transaction client as the
-- record write (record-form endpoint A1 + upsert_record/delete_record steps) → atomic.
-- Follows the table naming hierarchy (child of application_record); FK on application(id) cascades.

BEGIN;

CREATE TABLE IF NOT EXISTS app.application_record_history (
  id          BIGSERIAL PRIMARY KEY,
  app_id      INTEGER NOT NULL REFERENCES app.application(id) ON DELETE CASCADE,
  collection  TEXT NOT NULL,
  record_key  TEXT NOT NULL,
  action      TEXT NOT NULL,   -- create | update | delete
  data        JSONB,           -- snapshot of the data AFTER the change (NULL on delete)
  changed_by  TEXT,            -- author (username), NULL for system/event/cron
  changed_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Lookup path: history of one specific record, newest first.
CREATE INDEX IF NOT EXISTS idx_application_record_history_lookup
  ON app.application_record_history (app_id, collection, record_key, changed_at DESC);

-- config_schema for the display element `record-history` (plugin architecture, coding rule 15).
INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.record-history', 'collection', '{"type":"text","label":"Collection","group":"Daten","helpText":"Collection des angezeigten Datensatzes."}', 10),
('element.record-history', 'recordKey',  '{"type":"token","label":"Datensatz-Schlüssel","group":"Daten","placeholder":"${params.id}","helpText":"Token für den record_key. Leer → erste Zeile der Datenquelle."}', 20),
('element.record-history', 'title',      '{"type":"token","label":"Titel","group":"Allgemein","localizable":true}', 30),
('element.record-history', 'maxEntries', '{"type":"number","label":"Max. Einträge","group":"Darstellung","defaultValue":20}', 40),
('element.record-history', 'showData',   '{"type":"boolean","label":"Daten-Snapshot zeigen","group":"Darstellung","defaultValue":false}', 50)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
