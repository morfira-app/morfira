-- 042_record_form_element.sql
-- A1: record-form — a declarative entry/edit form that, without a built action, directly
-- creates/updates a record in the app record store (POST /api/apps/:appId/records/:collection).
-- Pure data — new core element type = component + registerElement + config_schema (coding rule 15).
-- The form generates the fields from the collection schema (application_record_schema); `fields`
-- is an optional override. Together with the record data source (read) + table-edit it closes the
-- CRUD circle of the record store (ADR 0030).

BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.record-form', 'collection',     '{"type":"text","label":"Collection","group":"Daten","helpText":"Name der Collection im App-Record-Store, in die geschrieben wird."}', 10),
('element.record-form', 'title',          '{"type":"token","label":"Titel","group":"Allgemein","localizable":true}', 20),
('element.record-form', 'fields',         '{"type":"json","label":"Felder (Override)","group":"Daten","advanced":true,"helpText":"Optional. Leer lassen → Felder kommen aus dem Collection-Schema. Sonst: [{\"name\":\"…\",\"label\":\"…\",\"type\":\"text|number|boolean|date|datetime|select|textarea\",\"required\":true,\"options\":[\"…\"]}]"}', 30),
('element.record-form', 'layout',         '{"type":"select","label":"Layout","group":"Darstellung","defaultValue":"column","options":[{"value":"column","label":"Spalte"},{"value":"grid","label":"Raster"}]}', 40),
('element.record-form', 'gridCols',       '{"type":"number","label":"Raster-Spalten","group":"Darstellung","defaultValue":2,"advanced":true}', 50),
('element.record-form', 'submitLabel',    '{"type":"token","label":"Speichern-Beschriftung","group":"Allgemein","localizable":true,"advanced":true}', 60),
('element.record-form', 'successMessage', '{"type":"token","label":"Erfolgsmeldung","group":"Verhalten","localizable":true,"advanced":true}', 70),
('element.record-form', 'reloadRefs',     '{"type":"text","label":"Neu laden (Refs)","group":"Verhalten","placeholder":"tabelle1, kpi2","helpText":"Kommagetrennte Element-Referenzen, die nach dem Speichern neu geladen werden."}', 80),
('element.record-form', 'clearOnSuccess', '{"type":"boolean","label":"Nach Anlegen leeren","group":"Verhalten","defaultValue":true}', 90),
('element.record-form', 'allowDelete',    '{"type":"boolean","label":"Löschen erlauben (Bearbeiten)","group":"Verhalten","defaultValue":false,"advanced":true}', 100)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
