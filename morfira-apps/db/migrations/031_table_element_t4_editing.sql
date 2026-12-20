-- Migration 031: Table element T4 — inline editing & add row (2026-06-12).
-- Pure config_schema data: options.editing wires cell edit and the addRow dialog
-- to actions (write step, transactional, audit, RBAC server-side — the table
-- never writes itself, ADR 0013). The editable columns are configured in the column editor
-- (edit section). No schema change. See TABLE_ELEMENT_ROADMAP.md (T4).
BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.table', 'options.editing', '{"type":"json","label":"Bearbeitung","group":"Bearbeitung","helpText":"{saveActionId: <Aktions-ID für Zellen-Speichern — erhält row_<feld>, field und value als Parameter>, addRow: {actionId: <Aktions-ID für neue Zeile — erhält die Feldwerte als Parameter>, title}}. Editierbare Spalten + Eingabetyp/Validierung werden je Spalte im Spalten-Editor gepflegt; Doppelklick öffnet den Zellen-Editor."}', 110)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
