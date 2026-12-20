-- 195_tabelle_initiale_sortierung_sichtbar.sql
-- Table: “Initiale Sortierung” (initial sort) is in the core view (ADR 0268).
--
-- Since migration 125 the field carried the rank `expert` and thus sat in the “Ordnung” (Order) slot, drawer
-- “Zeilen” (Rows), behind “+ 1 weitere” (+ 1 more). The order in which a table shows its rows is, however,
-- one of the first questions when setting up — it belongs next to the paging, which is already `primary`.
-- A core field explains itself (canon guard), so it gets its first help text.
-- Only the editor metadata change; no stored element is touched.

BEGIN;

UPDATE app.config_schema
   SET definition = definition
                    || jsonb_build_object('rank', 'primary')
                    || jsonb_build_object('helpText', 'In welcher Reihenfolge die Tabelle ihre Zeilen beim ersten Öffnen zeigt. Mehrere Stufen sind möglich: Erst wird nach der ersten Spalte sortiert, bei gleichem Wert nach der nächsten. Ein Klick auf einen Spaltenkopf sortiert zur Laufzeit um; merkt sich die Tabelle ihr Layout, gilt danach die Sortierung des Nutzers.'::text)
 WHERE scope = 'element.table' AND field_key = 'options.initialSort';

COMMIT;
