-- 165_tabelle_optik.sql
-- Ten looks for the table (ADR 0202).
--
-- `options.look` is the first field in the “Darstellung” (Appearance) slot (3005, before “Gestreift”,
-- striped) and is a core field: the appearance was hardly influenceable so far, and nobody makes a
-- choice they have to search for. The field type `table-look` shows preview tiles; the option list is
-- still in the definition so that help and assistant know the allowed values.

BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.table', 'options.look',
 '{"type":"table-look","label":"Optik","group":"Darstellung","rank":"primary","sortOrder":3005,"defaultValue":"standard","options":[{"value":"standard","label":"Standard"},{"value":"minimal","label":"Schlicht"},{"value":"zebra","label":"Zebra"},{"value":"grid","label":"Raster"},{"value":"dense","label":"Dicht"},{"value":"airy","label":"Luftig"},{"value":"contrast","label":"Kontrast"},{"value":"accent","label":"Akzent"},{"value":"card","label":"Karte"},{"value":"ledger","label":"Hauptbuch"}],"helpText":"Zehn fertige Gestaltungen für Kopf, Zeilen, Linien und Rahmen — die Kacheln zeigen die Tabelle so, wie sie auf der Seite erscheint. Jede Optik folgt Hell/Dunkel und dem Erscheinungsbild der App (Akzent nimmt dessen Akzentfarbe). »Gestreift« und »Kompakt« gelten zusätzlich und gewinnen gegen die Optik. Standard erbt den Tabellen-Stil von App und Instanz."}', 3005)
ON CONFLICT (scope, field_key) DO UPDATE
  SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
