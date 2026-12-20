-- Migration 095: `diff` element fields `beforePath`/`afterPath` — dot path into the respective
-- ref value before the comparison (e.g. `body.snapshot`, to strip the http_request envelope + wrapper
-- so that two version snapshots are compared apples-to-apples). For diff-before-restore.
BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.diff', 'beforePath', '{"type":"text","label":"Alt: Pfad in den Wert","group":"Daten","advanced":true,"helpText":"Optionaler Punkt-Pfad in den beforeRef-Wert vor dem Vergleich, z. B. body.snapshot (strippt einen Action-Envelope)."}', 60),
('element.diff', 'afterPath',  '{"type":"text","label":"Neu: Pfad in den Wert","group":"Daten","advanced":true,"helpText":"Optionaler Punkt-Pfad in den afterRef-Wert vor dem Vergleich, z. B. body.snapshot."}', 70)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
