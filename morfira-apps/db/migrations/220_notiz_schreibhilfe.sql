-- 220_notiz_schreibhilfe.sql
-- AI help in the note editor (ADR 0343, Knowledge expansion M6).
--
-- The editor had no AI help; the AI in the Knowledge app was only there for asking. Now it
-- offers five moves on text or selection — smooth, structure, shorten, turn into steps,
-- “Was fehlt?” (what is missing?) — via `POST /api/apps/:appId/ai/note-assist`. The result comes as a comparison
-- to accept, never silently inserted. The prompt lives on the server, the model here.
--
-- Placement per rule 15l:
--   note-editor.aiAssist   Verhalten (Behavior)  5010 (the slot was empty)
--   note-editor.aiModel    Verhalten (Behavior)  5020

BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.note-editor', 'aiAssist',
 '{"type":"boolean","label":"KI-Hilfe","group":"Verhalten","rank":"normal","sortOrder":5010,"defaultValue":false,"helpText":"Knopf „KI“ über dem Text: glätten, gliedern, kürzen, in Schritte umwandeln, „Was fehlt?“ — an der Markierung oder der ganzen Notiz. Das Ergebnis erscheint als Vergleich und wird erst mit „Übernehmen“ eingesetzt. Braucht eine Speicher-Aktion; im Nur-Lesen-Modus ausgeblendet. Kontingent und Datenschutz der KI gelten wie überall."}', 5010),
('element.note-editor', 'aiModel',
 '{"type":"core-model","label":"Modell der KI-Hilfe","group":"Verhalten","rank":"expert","sortOrder":5020,"helpText":"Leer = Standardmodell der Funktion „Erzeugen“. Tokens erlaubt (z. B. ${app.SCHREIB_MODELL}); eingesetzt wird am Server."}', 5020)
ON CONFLICT (scope, field_key) DO UPDATE
  SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
