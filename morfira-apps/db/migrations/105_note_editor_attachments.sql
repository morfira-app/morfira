-- Migration 105: config field `attachmentConnector` on the element `note-editor` — make embedded
-- attachments `![[bild.png]]` visible in the live preview.
--
-- Why a connector name and not a URL: base address and keys of Core belong in the
-- HTTP connector (ADR 0039), not in an element config. And why configurable at all:
-- the element does not guess a connector — without one, an embed stays text.
BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.note-editor', 'attachmentConnector', '{"type":"text","label":"Connector fuer Anhaenge","group":"Verweise","advanced":true,"helpText":"Name des HTTP-Connectors zur Wissens-API (z. B. core-notes). Damit loest die Vorschau ![[datei.png]] zu einem Bild auf. Der Abruf laeuft ueber den Server: ein <img src> koennte den Schluessel nicht senden, und die Berechtigung prueft der Core an der Notiz."}', 110)
ON CONFLICT (scope, field_key) DO NOTHING;

COMMIT;
