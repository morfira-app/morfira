-- 204_kalender_klick.sql
-- Calendar: click opens and creates (ADR 0304, roofer demo D24).
--
-- Until here the calendar was a pure view. Three properties:
--   - `onItemClick` (calendar, slot “Verhalten” (Behavior)): what a click on an appointment triggers — go to an
--     address (`${row.<field>}` from the row) or send an event, such as the `openEvent` of
--     a dialog. The editor is that of the row click of the table (`table-row-click`).
--     Independently of that the calendar reports the chosen appointment as its value
--     (`${page.elements.<ref>.value.<column>}`), like the table its selection.
--   - `onDayClick` (calendar, slot “Verhalten” (Behavior)): click on a day. The value is then a new
--     row with day (start and end) and — in the resource view — resource, without `record_key`:
--     a form that loads via the key creates and pre-fills via its defaults.
--   - `successEvent` (form, slot “Ausgabe” (Output)): event after successful saving or deleting,
--     such as the `closeEvent` of the dialog. Until then only a submit action closed its dialog.
-- Existing calendars and forms do not change as a result.

BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.calendar', 'onItemClick',
 '{"type":"table-row-click","label":"Klick auf einen Termin","group":"Verhalten","rank":"normal","sortOrder":5010,
   "helpText":"Was ein Klick auf einen Termin auslöst: zu einer Adresse gehen (Platzhalter ${row.<spalte>} aus dem Termin) oder ein Ereignis senden – etwa das Öffnen-Ereignis eines Dialogs mit einem Formular. Unabhängig davon ist der angeklickte Termin der Wert des Kalenders: ${page.elements.<name>.value.record_key}."}',
 5010),
('element.calendar', 'onDayClick',
 '{"type":"table-row-click","label":"Klick auf einen Tag","group":"Verhalten","rank":"normal","sortOrder":5020,
   "helpText":"Was ein Klick auf einen Tag auslöst – meist dasselbe Ereignis wie beim Termin. Der Wert des Kalenders ist dann ein neuer Termin ohne Schlüssel mit dem Tag als Beginn und Ende und, in der Ressourcenansicht, der Ressource der Zeile. Ein Formular legt damit an; seine Vorgaben übernehmen die Werte, etwa ${page.elements.<name>.value.datum}. Leer = Tage sind nicht anklickbar."}',
 5020),
('element.record-form', 'successEvent',
 '{"type":"text","label":"Danach Ereignis senden","group":"Ausgabe","rank":"normal","sortOrder":6015,
   "placeholder":"auftrag_gespeichert",
   "helpText":"Ereignis nach erfolgreichem Speichern oder Löschen. Steht das Formular in einem Dialog, schließt es ihn, wenn hier derselbe Name steht wie bei „Schließen bei Ereignis“ des Dialogs."}',
 6015)
ON CONFLICT (scope, field_key) DO UPDATE
  SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
