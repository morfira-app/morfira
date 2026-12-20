-- 280_seitenkopf_element.sql
-- New element »Seitenkopf« (page header; `page-header`, ADR 0482).
--
-- Title, a one-sentence purpose and up to two buttons on the right — the first action emphasized, the
-- second restrained. The height comes from the content, not from grid rows. When it is at the top, the
-- platform sets no page title above it (ADR 0478). New type: saved pages do not change.
--
-- Property groups (ADR 0082): Content = title and purpose, Behavior = the two actions (one drawer each),
-- Output = what reloads after a run.

BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.page-header', 'title',
 '{"type":"token","label":"Titel","group":"Inhalt","rank":"primary","sortOrder":1010,"localizable":true,
   "placeholder":"Leer: der Seitentitel",
   "helpText":"Die Überschrift der Seite — derselbe Platz und dieselbe Größe wie der Seitentitel, den die Plattform sonst setzt. Leer: der Name der Seite (wie im Menü). Tokens erlaubt, etwa ${params.projekt}."}',
 1010),
('element.page-header', 'description',
 '{"type":"token","label":"Zweck","group":"Inhalt","rank":"primary","sortOrder":1020,"localizable":true,
   "placeholder":"Wofür die Seite da ist, in einem Satz",
   "helpText":"Ein Satz unter dem Titel: wofür die Seite da ist oder was hier zu tun ist. Leer: nur der Titel."}',
 1020),

('element.page-header', 'primaryAction.label',
 '{"type":"token","label":"Hauptaktion","group":"Verhalten","drawer":"Hauptaktion","rank":"primary","sortOrder":5010,"localizable":true,
   "placeholder":"Neues Projekt",
   "helpText":"Die Aufschrift des hervorgehobenen Knopfs rechts im Kopf, in der Akzentfarbe der App. Sie benennt die Tat (»Zeit erfassen«). Leer: kein Knopf."}',
 5010),
('element.page-header', 'primaryAction.type',
 '{"type":"select","label":"Beim Klick","group":"Verhalten","drawer":"Hauptaktion","rank":"normal","sortOrder":5020,
   "defaultValue":"navigate",
   "options":[
     {"label":"Seite öffnen","value":"navigate"},
     {"label":"Ereignis senden","value":"emit_event"},
     {"label":"Aktion ausführen","value":"run_action"}
   ],
   "helpText":"Was der Knopf tut: eine Seite oder Adresse öffnen, ein Ereignis auf der Seite senden (öffnet etwa einen Dialog mit diesem Öffnen-Ereignis) oder einen Ablauf ausführen."}',
 5020),
('element.page-header', 'primaryAction.url',
 '{"type":"token","label":"Ziel-Adresse","group":"Verhalten","drawer":"Hauptaktion","rank":"normal","sortOrder":5030,
   "placeholder":"/app/seite oder ?dialog=neu",
   "dependsOn":{"field":"primaryAction.type","value":"navigate"}}',
 5030),
('element.page-header', 'primaryAction.eventName',
 '{"type":"text","label":"Ereignis-Name","group":"Verhalten","drawer":"Hauptaktion","rank":"normal","sortOrder":5040,
   "placeholder":"neuer_eintrag",
   "helpText":"Name des Ereignisses. Ein Dialog, dessen Öffnen-Ereignis so heißt, geht auf.",
   "dependsOn":{"field":"primaryAction.type","value":"emit_event"}}',
 5040),
('element.page-header', 'primaryAction.actionId',
 '{"type":"number","label":"Ablauf","group":"Verhalten","drawer":"Hauptaktion","rank":"normal","sortOrder":5050,
   "helpText":"ID der auszuführenden Aktion.",
   "dependsOn":{"field":"primaryAction.type","value":"run_action"}}',
 5050),

('element.page-header', 'secondaryAction.label',
 '{"type":"token","label":"Zweite Aktion","group":"Verhalten","drawer":"Zweite Aktion","rank":"normal","sortOrder":5110,"localizable":true,
   "placeholder":"Preisliste importieren",
   "helpText":"Die Aufschrift eines zweiten, zurückhaltenden Knopfs links neben der Hauptaktion. Leer: kein zweiter Knopf."}',
 5110),
('element.page-header', 'secondaryAction.type',
 '{"type":"select","label":"Beim Klick","group":"Verhalten","drawer":"Zweite Aktion","rank":"normal","sortOrder":5120,
   "defaultValue":"navigate",
   "options":[
     {"label":"Seite öffnen","value":"navigate"},
     {"label":"Ereignis senden","value":"emit_event"},
     {"label":"Aktion ausführen","value":"run_action"}
   ],
   "helpText":"Was der zweite Knopf tut — wie bei der Hauptaktion."}',
 5120),
('element.page-header', 'secondaryAction.url',
 '{"type":"token","label":"Ziel-Adresse","group":"Verhalten","drawer":"Zweite Aktion","rank":"normal","sortOrder":5130,
   "placeholder":"/app/seite",
   "dependsOn":{"field":"secondaryAction.type","value":"navigate"}}',
 5130),
('element.page-header', 'secondaryAction.eventName',
 '{"type":"text","label":"Ereignis-Name","group":"Verhalten","drawer":"Zweite Aktion","rank":"normal","sortOrder":5140,
   "dependsOn":{"field":"secondaryAction.type","value":"emit_event"}}',
 5140),
('element.page-header', 'secondaryAction.actionId',
 '{"type":"number","label":"Ablauf","group":"Verhalten","drawer":"Zweite Aktion","rank":"normal","sortOrder":5150,
   "helpText":"ID der auszuführenden Aktion.",
   "dependsOn":{"field":"secondaryAction.type","value":"run_action"}}',
 5150),

('element.page-header', 'primaryAction.reloadRefs',
 '{"type":"text","label":"Hauptaktion: danach neu laden","group":"Ausgabe","rank":"normal","sortOrder":6010,
   "placeholder":"liste, kennzahlen",
   "helpText":"Nach erfolgreichem Ablauf der Hauptaktion diese Elemente neu laden — Namen durch Komma getrennt. Leer lädt nichts neu.",
   "dependsOn":{"field":"primaryAction.type","value":"run_action"}}',
 6010),
('element.page-header', 'secondaryAction.reloadRefs',
 '{"type":"text","label":"Zweite Aktion: danach neu laden","group":"Ausgabe","rank":"normal","sortOrder":6020,
   "placeholder":"liste",
   "helpText":"Wie bei der Hauptaktion, für den zweiten Knopf.",
   "dependsOn":{"field":"secondaryAction.type","value":"run_action"}}',
 6020)
ON CONFLICT (scope, field_key) DO UPDATE
  SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
