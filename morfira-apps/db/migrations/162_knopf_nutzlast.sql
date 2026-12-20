-- 162_knopf_nutzlast.sql
-- A button sends the value of an element along as its payload (ADR 0197).
--
-- The notes page of the Knowledge app gets “Eigenschaften …” (properties) in the header of the open
-- note. The drawer behind it fills itself via `prefillFromDialog` from the payload of the open event,
-- which so far carried only a table row. `payloadRef` names the element whose value travels along
-- (here: the record the editor shows).
--
-- Placement per rule 15l: slot “Verhalten” (Behavior), after `action.eventName` (5050) and
-- `action.params` (5055).

BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.button', 'payloadRef',
 '{"type":"text","label":"Nutzlast aus Element","group":"Verhalten","rank":"expert","sortOrder":5056,"dependsOn":{"field":"action.type","value":"emit_event"},"placeholder":"editor","helpText":"Name eines Elements auf derselben Seite. Sein Wert reist mit dem Ereignis — ein Dialog mit „Aus Dialog vorbelegen\" füllt sich daraus."}', 5056)
ON CONFLICT (scope, field_key) DO UPDATE
  SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
