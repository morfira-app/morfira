-- 292_agent_element.sql
-- ADR 0510 (Core ADR-086): the page elements `agent` and `agent-workspace` — an agent of the Core works on the page;
-- the person sees its steps, can cancel it and learns when an approval is waiting.
--
-- Field order by the properties canon (ADR 0082): group × 1000 + position × 10. The agent is
-- a source (Data), task and label are Content. Agent, task and variables are read by the
-- server **only** from this configuration — only the person's input travels from the browser.

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
  ('element.agent', 'label',
   '{"type":"token","label":"Bezeichnung","group":"Inhalt","rank":"primary","sortOrder":1010,"localizable":true,"helpText":"Titel über dem Agenten."}', 1010),
  ('element.agent', 'instruction',
   '{"type":"token","label":"Auftrag","group":"Inhalt","rank":"primary","sortOrder":1020,"multiline":true,"helpText":"Was der Agent tun soll — fest vorgegeben, Tokens ${…} löst der Server auf. Im Modus „Auftrag“ startet ein Knopf genau das; die Eingabe der Person wird angehängt. Im Modus „Chat“ steht der Auftrag vor jeder Eingabe."}', 1020),
  ('element.agent', 'placeholder',
   '{"type":"token","label":"Platzhalter","group":"Inhalt","rank":"normal","sortOrder":1030,"localizable":true,"helpText":"Grauer Hinweis im leeren Eingabefeld."}', 1030),
  ('element.agent', 'agent',
   '{"type":"text","label":"Agent","group":"Daten","rank":"primary","sortOrder":2010,"helpText":"Name des Agenten im Core (KI & Wissen › Agenten oder Agenten-Arbeitsplatz). Er bringt Werkzeuge, Unteragenten und Freigaben mit."}', 2010),
  ('element.agent', 'variables',
   '{"type":"json","label":"Variablen","group":"Daten","rank":"normal","sortOrder":2020,"helpText":"Variablen des Agenten als JSON, z. B. {\"ton\": \"${app.TON}\"} — nur, was der Agent freigibt; sonst lehnt der Core den Lauf ab."}', 2020),
  ('element.agent', 'mode',
   '{"type":"select","label":"Modus","group":"Verhalten","rank":"primary","sortOrder":5010,"options":[{"value":"chat","label":"Chat — die Person beschreibt die Aufgabe"},{"value":"auftrag","label":"Auftrag — ein Knopf startet den festen Auftrag"}],"defaultValue":"chat","helpText":"Chat: Die Person beschreibt, was der Agent tun soll. Auftrag: Ein Knopf startet den Auftrag aus der Konfiguration; eine Eingabe der Person wird angehängt."}', 5010),
  ('element.agent', 'buttonLabel',
   '{"type":"token","label":"Beschriftung der Schaltfläche","group":"Darstellung","rank":"normal","sortOrder":3010,"localizable":true,"placeholder":"Starten"}', 3010),
  ('element.agent', 'showSteps',
   '{"type":"boolean","label":"Schritte zeigen","group":"Darstellung","rank":"normal","sortOrder":3020,"defaultValue":true,"helpText":"Welche Agenten und Werkzeuge gerade arbeiten — nie deren Daten."}', 3020),
  ('element.agent', 'showHistory',
   '{"type":"boolean","label":"Letzte Läufe zeigen","group":"Darstellung","rank":"normal","sortOrder":3030,"defaultValue":true,"helpText":"Die eigenen Läufe dieses Agenten; App-Verwalter sehen alle."}', 3030),
  ('element.agent-workspace', 'app',
   '{"type":"text","label":"Nur Agenten dieser App","group":"Daten","rank":"primary","sortOrder":2010,"helpText":"Kürzel einer App: Der Arbeitsplatz zeigt dann nur ihre Agenten, und neue gehören ihr. Leer: alle Agenten, die die Person sehen darf. Was jemand bearbeiten darf, entscheidet der Server (Administratoren alles, App-Verwalter die Agenten ihrer App)."}', 2010)
ON CONFLICT (scope, field_key) DO UPDATE
  SET definition = EXCLUDED.definition,
      sort_order = EXCLUDED.sort_order;
