-- 144_erklaerungen_im_editor.sql
-- Three new places for explanations — and their handling in the properties panel.
--
-- Occasion: in the Core Console 103 of 203 form fields carried their explanation in parentheses in
-- the label (“Zuständig (z. B. agent:recherche)” — responsible (e.g. agent:recherche)), because there was no other place. A
-- label that has to explain is neither short nor complete. The same with columns: “Warn %” (warn %)
-- does not say what the share refers to, and in a table nobody reads the paragraph
-- above anymore. And an empty table so far explained the mechanics (“abgefragt, nichts geliefert” — queried, nothing returned)
-- instead of the matter at hand.
--
-- What the renderer reads, the editor must offer (guard `config-schema-coverage.test.ts`) —
-- `options.emptyText` is therefore here. `fields[].helpText` and `columns[].description` are
-- subfields: the first lives in a JSON field whose description is updated; the
-- second is maintained by the column editor (`ColumnEditFields.tsx`).
--
-- Classification per rule 15l: slot from the six canonical ones, `rank`, `sort_order` in the number range
-- of the slot. `options.emptyText` gets 2050 — directly after the other messages under “Daten” (data),
-- not behind everything at the end.

BEGIN;

-- Table: own text for the empty state.
INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.table', 'options.emptyText',
 '{"type":"text","label":"Text, wenn nichts da ist","group":"Daten","rank":"normal","sortOrder":2050,"localizable":true,"helpText":"Ersetzt den Standardsatz, wenn die Quelle keine Zeilen geliefert hat — z. B. „Noch kein Budget. Ein Budget begrenzt die Kosten je Tag; ‚Neues Budget'' legt eines an.\". Fehlt die Datenquelle ganz, bleibt der Hinweis auf den Baufehler stehen."}', 2050)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

-- record-form: the JSON field describes its own format — `helpText` belongs in the enumeration,
-- otherwise nobody knows that the slot exists.
UPDATE app.config_schema
   SET definition = jsonb_set(
         definition,
         '{helpText}',
         to_jsonb('Optional. Leer lassen → Felder kommen aus dem Datenmodell der Tabelle. Sonst: [{"name":"…","label":"…","type":"text|number|boolean|date|datetime|select|textarea|password","required":true,"options":["…"],"helpText":"Erklärung unter dem Feld"}]. type=password ⇒ write-only Secret (nie vorbefüllt).'::text)
       )
 WHERE scope = 'element.record-form' AND field_key = 'fields';

COMMIT;
