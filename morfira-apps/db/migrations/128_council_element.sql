-- 128_council_element.sql
-- ADR 0090 (Core ADR 020): the page element `council` — several AI roles deliberate on the same
-- question, the page shows synthesis, agreement, dissent and each voice individually.
--
-- The field order follows the properties canon (ADR 0082, mig. 125): `group` from the six
-- slots, `sort_order` = slot × 1000 + position × 10 (the number carries the slot membership),
-- `rank` instead of `advanced`. `definition->sortOrder` is written along — the editor reads the
-- column, the help generator the definition, and the two had drifted apart once before (ADR 0081).
--
-- Guiding rule of the slot assignment: the value itself belongs under *Content*, a reference to a source
-- under *Data*. The question is Content, the council setup is a source.

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
  ('element.council', 'label',
   '{"type":"token","label":"Bezeichnung","group":"Inhalt","rank":"primary","sortOrder":1010,"localizable":true,"helpText":"Titel über dem Gremium."}', 1010),
  ('element.council', 'question',
   '{"type":"token","label":"Frage","group":"Inhalt","rank":"primary","sortOrder":1020,"multiline":true,"helpText":"Worüber beraten werden soll. Tokens ${…} werden aufgelöst."}', 1020),
  ('element.council', 'systemPrompt',
   '{"type":"token","label":"System-Prompt","group":"Inhalt","rank":"normal","sortOrder":1030,"multiline":true,"helpText":"Zusätzliche Anweisung an alle Rollen. Die Rollen selbst stehen im Council-Setup in autarKI Core."}', 1030),
  ('element.council', 'model',
   '{"type":"core-model","label":"Council-Setup","group":"Daten","rank":"primary","sortOrder":2010,"helpText":"Ein Setup mit mode ''council'' aus autarKI Core. Ein gewöhnliches Modell liefert nur eine Stimme — das Element meldet das als Fehler."}', 2010),
  ('element.council', 'buttonLabel',
   '{"type":"token","label":"Beschriftung der Schaltfläche","group":"Darstellung","rank":"normal","sortOrder":3010,"localizable":true,"placeholder":"Gremium befragen"}', 3010),
  ('element.council', 'protocolForEveryone',
   '{"type":"boolean","label":"Protokoll für alle sichtbar","group":"Verhalten","rank":"expert","sortOrder":5010,"defaultValue":false,"helpText":"Aus zeigt das Protokoll nur Administratoren — es trägt Modellnamen und Token-Verbrauch, also Betriebsdaten."}', 5010)
ON CONFLICT (scope, field_key) DO UPDATE
  SET definition = EXCLUDED.definition,
      sort_order = EXCLUDED.sort_order;
