-- 232_tabelle_fuer_tablet.sql
-- Table: option “Für Tablet” (for tablet) — large row buttons (demo findings L7/A8, U9; ADR 0390).
--
-- At the counter and on the construction site the row buttons were 63 × 20 px (“Abgeholt” (picked up), “Behoben” (fixed)), although
-- both owners had demanded large buttons. A field for the button size did not exist; the
-- assistant set `rowActions[].size`, which silently had no effect.
--
-- Placement per rule 15l: options.touch  Darstellung (Appearance)  3025 normal

BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.table', 'options.touch',
 '{"type":"boolean","label":"Für Tablet (große Knöpfe)","group":"Darstellung","rank":"normal","sortOrder":3025,"defaultValue":false,"helpText":"Zeilen-Aktionen als große Knöpfe (mindestens 44 px hoch, wie es Finger brauchen) und Zeilen mit mehr Luft — für Theke, Lager und Baustelle."}', 3025)
ON CONFLICT (scope, field_key) DO UPDATE
  SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
