-- 230_notizbuch_anhaenge_ki.sql
-- Element `notebook`: attachments and AI help (ADR 0385).
--
-- Parity with the old notes page before the notebook replaces it: the same AI help as the
-- note editor (ADR 0343, route `/ai/note-assist` now also accepts `notebook`) and the same attachments
-- (ADR 0226, the offer now also counts a `notebook` that names the connector).
--
-- Placement per rule 15l:
--   aiAssist             Verhalten (Behavior)  5030
--   attachmentConnector  Verhalten (Behavior)  5040 expert

BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.notebook', 'aiAssist',
 '{"type":"boolean","label":"KI-Hilfe im Text","group":"Verhalten","rank":"normal","sortOrder":5030,"defaultValue":false,"helpText":"Knopf „✨ KI“ über der Seite: glätten, gliedern, kürzen, in Schritte, „Was fehlt?“, „Vervollständigen …“ (als Vorschlag). Ergebnis immer als Vergleich zum Übernehmen. Nicht auf einer Seite nur zum Lesen."}', 5030),
('element.notebook', 'attachmentConnector',
 '{"type":"text","label":"Connector für Anhänge","group":"Verhalten","rank":"expert","sortOrder":5040,"placeholder":"core-notes","helpText":"Name des HTTP-Connectors zu Morfira Core (meist derselbe wie WISSEN_CONNECTOR). Gesetzt, lassen sich Bilder und Dateien an eine Seite hängen — per Knopf, Ablegen oder Einfügen; „Lesen“ zeigt sie. Leer = keine Anhänge."}', 5040)
ON CONFLICT (scope, field_key) DO UPDATE
  SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
