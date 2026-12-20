-- Migration 085: comments + AI column fill of the 'spreadsheet' element (ADR 0053, stage E).
-- Cell comments are always available (no switch); the AI fill is OPT-IN per element —
-- it costs LLM calls and is therefore a deliberate builder decision (features.ai +
-- rate limit apply server-side at the existing ai/chat endpoint). No editor code (rule 15).
BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.spreadsheet', 'enableAiFill', '{"type":"boolean","label":"KI-Spalten-Füllung","group":"Bearbeiten","defaultValue":false,"helpText":"Bietet „Spalte mit KI füllen…“ an: EIN KI-Aufruf bekommt alle Zeilen und eine Anweisung und schreibt je Zeile einen Wert in die aktuelle Spalte (undo-fähig, max. 200 Zeilen). Erfordert konfigurierte KI (features.ai)."}', 98)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
