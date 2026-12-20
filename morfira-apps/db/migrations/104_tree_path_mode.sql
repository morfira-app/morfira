-- Migration 104: `tree` element gets a path mode.
-- So far the tree needed parent references (idField/parentField). Data sets that keep their order like
-- a file system — note folders "Projekte/2026", categories, file lists — have no
-- parent row that a parentField could point to. With `pathField` the folder nodes are
-- derived from the path; the rows hang below them as leaves. Pure frontend logic
-- (build-tree.ts `buildPathTree`), here only the fields for the properties panel.
BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.tree', 'pathField', '{"type":"text","label":"Pfad-Feld","group":"Daten","helpText":"Alternative zu ID-/Eltern-Feld: Spalte mit einem Pfad wie \"Projekte/2026\". Die Ordner werden daraus abgeleitet, die Zeile haengt als Blatt darunter."}', 15),
('element.tree', 'pathSeparator', '{"type":"text","label":"Pfad-Trenner","group":"Daten","advanced":true,"helpText":"Trennzeichen des Pfads (Standard: /)."}', 16)
ON CONFLICT (scope, field_key) DO NOTHING;

COMMIT;
