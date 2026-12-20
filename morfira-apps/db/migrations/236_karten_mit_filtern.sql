-- 236_karten_mit_filtern.sql
-- Table as cards: the column filters now appear as a bar above the cards (ADR 0397).
--
-- Live finding on the defect list of the architecture office: with `options.cards` the five
-- column filters (project, trade, company, status, deadline) disappeared. The help text from mig. 233 therefore said
-- “Spalten-Filter erscheinen nicht” (column filters do not appear) — that is no longer true and would make the assistant build its own
-- filter elements.

BEGIN;

UPDATE app.config_schema
   SET definition = definition || jsonb_build_object('helpText',
         'Jede Zeile als Karte: Titel, Plaketten, Felder untereinander und die Zeilen-Aktionen als große Knöpfe — für Theke, Lager und Baustelle. In einer schmalen Spalte stehen die Karten untereinander. Die Spalten-Filter der Tabelle stehen als Leiste über den Karten, in Fingergröße.')
 WHERE scope = 'element.table' AND field_key = 'options.cards';

COMMIT;
