-- 283_formular.sql
-- Record form: two columns by itself, subheadings, unit in the field, sticky
-- save bar (ADR 0485).
--
-- One new field on the element:
--
--   groups  — »Zwischenüberschriften« (subheadings): [{"field":"strasse","title":"Anschrift"}] puts the heading
--             before the named field. Works in every look generation (explicitly configured).
--
-- Changed:
--
--   layout  — new value `auto` (»Automatisch«, automatic): short fields in pairs as soon as the field area
--             is wide enough, long ones across the full width. Without a setting `auto` applies from look generation 2, otherwise one
--             column as before — hence no default in the schema anymore (it showed “Spalte” (column) even where
--             the form is automatic).
--   gridCols — help text: applies only with `layout: grid`.
--   fields  — help text names the two new settings per field: `suffix` (unit on the right in the field) and
--             `fullWidth` (full width yes/no); they are in the field's JSON and need no row.
--
-- Saved forms do not change.

BEGIN;

UPDATE app.config_schema
   SET definition = (definition - 'defaultValue')
         || jsonb_build_object(
              'options', jsonb_build_array(
                jsonb_build_object('label', 'Automatisch', 'value', 'auto'),
                jsonb_build_object('label', 'Spalte', 'value', 'column'),
                jsonb_build_object('label', 'Raster', 'value', 'grid')
              ),
              'helpText', 'Automatisch: kurze Felder stehen zu zweit, sobald das Formular breit genug ist (gemessen am Formular, nicht am Bildschirm) — Textbereiche, Notizen, Anschriften und lange Beschriftungen über die volle Breite. Spalte: alle Felder untereinander. Raster: feste Spaltenzahl aus »Raster-Spalten«. Ohne Angabe gilt in der aktuellen Optik (Optik-Generation 2) Automatisch, sonst Spalte.'
            )
 WHERE scope = 'element.record-form' AND field_key = 'layout';

UPDATE app.config_schema
   SET definition = definition
         || jsonb_build_object(
              'helpText', 'Spaltenzahl des Rasters — gilt nur mit Layout »Raster«.',
              'dependsOn', jsonb_build_object('field', 'layout', 'value', 'grid')
            )
 WHERE scope = 'element.record-form' AND field_key = 'gridCols';

UPDATE app.config_schema
   SET definition = definition
         || jsonb_build_object(
              'helpText', 'Optional. Leer lassen → Felder kommen aus dem Datenmodell der Tabelle. Sonst: [{"name":"…","label":"…","type":"text|number|boolean|date|datetime|select|multiselect|textarea|password","required":true,"options":["…"],"helpText":"Erklärung unter dem Feld"}]. type=password ⇒ write-only Secret (nie vorbefüllt). type=multiselect nimmt mehrere Werte und schickt sie als Liste. Eine Auswahl kann ihre Werte statt aus "options" auch aus Daten nehmen — entweder aus einem anderen Element der Seite: "optionsSource":{"ref":"<ref-name>","valueField":"<spalte>","labelField":"<spalte>"} (das Element muss sichtbar sein), oder aus einer eigenen Datenquelle: "optionsSource":{"source":{"type":"api","_httpConnectorName":"…","endpoint":"…","method":"GET"},"valueField":"<spalte>","labelField":"<spalte>"} — die wird serverseitig geladen und braucht kein Element auf der Seite. Vorgabe beim Anlegen: "defaultValue" — ein Wert oder eine Token-Vorlage (z. B. "${sys.TODAY}" oder "${page.elements.auswahl.value.record_key}"); sie folgt der Seite, solange das Feld nicht von Hand geändert wurde. Ohne "defaultValue" gilt die Vorgabe des Datenmodells. Einheit rechts im Feld: "suffix":"€" (leer = keine); ohne Angabe zeigt die aktuelle Optik die Einheit des Datenmodells (unit, oder € bzw. % aus einer Beschriftung wie »Netto (EUR)«). Breite im zweispaltigen Formular: "fullWidth":true = ganze Zeile, false = halbe, auch für ein langes Feld.'
            )
 WHERE scope = 'element.record-form' AND field_key = 'fields';

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.record-form', 'groups',
 '{"type":"json","label":"Zwischenüberschriften","group":"Darstellung","rank":"normal","sortOrder":3030,
   "placeholder":"[{\"field\":\"strasse\",\"title\":\"Anschrift\"}]",
   "helpText":"Gliedert ein langes Formular: je Eintrag eine Überschrift vor dem genannten Feld, z. B. [{\"field\":\"strasse\",\"title\":\"Anschrift\"},{\"field\":\"preis\",\"title\":\"Preise\"}]. »field« ist der Feldname (wie im Datenmodell), »title« die Überschrift. Ein Feld, das das Formular nicht zeigt, bekommt keine Überschrift. Die Reihenfolge der Felder bleibt die des Formulars."}',
 3030)
ON CONFLICT (scope, field_key) DO UPDATE
  SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
