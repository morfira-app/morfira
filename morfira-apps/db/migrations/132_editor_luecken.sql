-- 132_editor_luecken.sql
-- Three capabilities that the renderer evaluates but that could not be maintained in the editor: they lived
-- in the code, not in the `config_schema`. Whoever wanted to use them had to write the element config by hand
-- — there was no field for them in the properties panel.
--
-- Found in an inventory check “what does the renderer read, what does the editor offer” (the associated
-- guard `config-schema-coverage.test.ts` pins down the class from now on).
--
-- The classification follows rule 15l: slot from the six canonical ones, `rank`, `sort_order` in the
-- number range of the slot. `action.params` deliberately gets 5055 instead of a new step of ten at the
-- end — it visibly belongs with the other `action.*` fields and not behind `disabled`.

BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
-- text: the renderer has long evaluated `style.customCss` and `style.padding` (TextElement.tsx).
('element.text', 'style.customCss',
 '{"type":"text","label":"Eigenes CSS","group":"Darstellung","rank":"expert","sortOrder":3040,"helpText":"Zusätzliche CSS-Regeln für diesen Textblock (z. B. line-height: 1.8). Wirkt nur auf dieses Element."}', 3040),
('element.text', 'style.padding',
 '{"type":"text","label":"Innenabstand","group":"Darstellung","rank":"expert","sortOrder":3050,"helpText":"CSS-Abstand innerhalb des Textblocks, z. B. 12px oder 8px 16px."}', 3050),

-- button: `action.params` passes token-resolved values on to the action (ButtonElement.tsx) —
-- this is how a button feeds a `run_action` with values from the page.
('element.button', 'action.params',
 '{"type":"json","label":"Werte für die Aktion","group":"Verhalten","rank":"expert","sortOrder":5055,"helpText":"Objekt aus Name → Wert, das der Aktion als Parameter mitgegeben wird. Tokens werden aufgelöst, z. B. {\"kunde\": \"${page.elements.auswahl.value}\"}."}', 5055),

-- record-form: show the result of the submit action (RecordFormElement.tsx) — for flows in
-- which the action returns something that is seen exactly once (generated token, new identifier).
('element.record-form', 'showResult',
 '{"type":"boolean","label":"Ergebnis anzeigen","group":"Ausgabe","rank":"normal","sortOrder":6060,"helpText":"Zeigt nach dem Absenden das Ergebnis der Aktion an. Ohne Feldangabe erscheinen alle Rückgabewerte als JSON."}', 6060),
('element.record-form', 'resultField',
 '{"type":"text","label":"Feld im Ergebnis","group":"Ausgabe","rank":"expert","sortOrder":6070,"helpText":"Punkt-Pfad in die Rückgabe, z. B. result.body.key — zeigt genau diesen Wert statt der ganzen Antwort."}', 6070),
('element.record-form', 'resultLabel',
 '{"type":"token","label":"Beschriftung des Ergebnisses","group":"Ausgabe","rank":"expert","sortOrder":6080,"helpText":"Text über dem angezeigten Ergebnis, z. B. „Ihr Zugangsschlüssel“."}', 6080)
ON CONFLICT (scope, field_key) DO UPDATE
  SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
