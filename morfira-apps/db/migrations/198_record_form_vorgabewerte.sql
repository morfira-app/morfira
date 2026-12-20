-- 198_record_form_vorgabewerte.sql
-- ADR 0273: a field of the record form can carry a default on creation — `defaultValue`,
-- a value or a token template (`${sys.TODAY}`, `${page.elements.auftrag.value.record_key}`).
-- Without it the default of the data model applies.
--
-- Purely editorial like mig. 184: the capability lives in the code. The build assistant, however, read no key
-- for it in this description, set `defaultValue` anyway — and the form did not evaluate
-- it until ADR 0273 (roofer demo D11). One sentence is added; the rest of the text stays.

BEGIN;

UPDATE app.config_schema
   SET definition = jsonb_set(definition, '{helpText}', to_jsonb(
         (definition->>'helpText') ||
         ' Vorgabe beim Anlegen: "defaultValue" — ein Wert oder eine Token-Vorlage (z. B. "${sys.TODAY}" oder "${page.elements.auswahl.value.record_key}"); sie folgt der Seite, solange das Feld nicht von Hand geändert wurde. Ohne "defaultValue" gilt die Vorgabe des Datenmodells.'))
 WHERE scope = 'element.record-form' AND field_key = 'fields'
   AND definition->>'helpText' NOT LIKE '%defaultValue%';

COMMIT;
