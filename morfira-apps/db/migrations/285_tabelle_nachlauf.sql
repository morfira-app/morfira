-- 285_tabelle_nachlauf.sql
-- Follow-up to the app look: table and runtime (ADR 0494).
--
-- No new field in the schema: the remote control of data entry (`options.editing.addRow.openEvent`,
-- `.showButton`) lives in `options.editing` and is maintained in the editor of that field. What is
-- updated are the help texts of the fields whose behavior changes:
--
--   title               — placeholders are substituted (A3).
--   options.responsive  — default from generation 2, rank from the column type (A9); no fixed default.
--   options.groupBy     — groups also by a hidden column (A2).
--   options.selectable  — without a setting a click selects, if another element reads the selection (A8).
--   options.editing     — open entry via an event, omit own button (A7).
--
-- Saved tables do not change.

BEGIN;

UPDATE app.config_schema
   SET definition = definition
         || jsonb_build_object(
              'helpText', 'Steht über der Tabelle. Erspart ein eigenes Text-Element daneben — das kostet eine Layout-Zeile und kann beim Umsortieren verrutschen. Platzhalter werden eingesetzt, etwa »Aufträge: ${params.status|alle}« (nach dem senkrechten Strich der Text, wenn der Wert fehlt).'
            )
 WHERE scope = 'element.table' AND field_key = 'title';

-- `defaultValue: false` is dropped: in generation 2 »on« is the default; a fixed setting in the schema
-- would name the wrong default in the help.
UPDATE app.config_schema
   SET definition = (definition - 'defaultValue')
         || jsonb_build_object(
              'helpText', 'Ist die Tabelle zu schmal, klappen Spalten in eine aufklappbare Detailzeile ein — höchste Einklapp-Priorität (Spalten-Editor) zuerst, Spalten ohne Priorität bleiben. In der aktuellen Optik (Optik-Generation 2) ist das die Vorgabe, und trägt keine Spalte eine eigene Priorität, kommt sie aus dem Spaltentyp: Die erste Spalte bleibt immer, dann Status, Beträge und Zahlen, Text; Datum, Verweis und Kennungen weichen zuerst. Aus: Die Tabelle scrollt quer. Nicht mit den Detail-Feldern kombinieren (zwei Aufklapp-Spalten).'
            )
 WHERE scope = 'element.table' AND field_key = 'options.responsive';

UPDATE app.config_schema
   SET definition = definition
         || jsonb_build_object(
              'helpText', 'Gruppiert Zeilen zu auf-/zuklappbaren Gruppen mit Aggregaten (deaktiviert die Paginierung). Die Spalte darf ausgeblendet sein — dann steht der Name der Gruppe in der ersten Spalte.'
            )
 WHERE scope = 'element.table' AND field_key = 'options.groupBy';

UPDATE app.config_schema
   SET definition = definition
         || jsonb_build_object(
              'helpText', 'Einfach: Ein Klick wählt eine Zeile; sie steht anderen Elementen als page.elements.<ref>.value zur Verfügung (ein Formular daneben zeigt sie). Mehrfach zeigt eine Checkbox-Spalte; die Auswahl steht Aktionen als page.elements.<ref>.selectedRows zur Verfügung. Ohne Angabe wählt ein Klick trotzdem eine Zeile, sobald ein anderes Element der Seite die Auswahl liest; »Nein« schaltet das ab.'
            )
 WHERE scope = 'element.table' AND field_key = 'options.selectable';

UPDATE app.config_schema
   SET definition = definition
         || jsonb_build_object(
              'helpText', (definition->>'helpText') || ' »Öffnen über Ereignis« lässt die Erfassung von außen öffnen: Ein Ereignis dieses Namens (»Ereignis senden« an Knopf, Seitenkopf oder Regel) wirkt wie der eigene Knopf, Felder der mitgeschickten Nutzlast belegen gleichnamige Felder vor. So öffnet die Hauptaktion im Seitenkopf das Anlegen dieser Tabelle; der eigene Knopf in der Leiste lässt sich dann abwählen.'
            )
 WHERE scope = 'element.table' AND field_key = 'options.editing'
   AND position('Öffnen über Ereignis' IN definition->>'helpText') = 0;

COMMIT;
