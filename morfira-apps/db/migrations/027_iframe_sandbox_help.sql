-- Migration 027: Help texts of the iframe element adapted to the sandbox hard block (2026-06-12).
-- Since the hardening in `buildSandbox` (IframeElement.tsx) the combination allow-scripts +
-- allow-same-origin is no longer emitted (sandbox escape: the embedded document could remove its
-- own sandbox attribute) — scripts win, same-origin is dropped. A pure
-- data change (helpText), no behavior in the editor code.
BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.iframe', 'allowScripts',   '{"type":"boolean","label":"Skripte erlauben","group":"Sicherheit","defaultValue":false,"advanced":true,"helpText":"Sicherheit: zusammen mit Same-Origin nicht möglich — bei beiden aktiv gewinnen Skripte, Same-Origin wird ignoriert."}', 40),
('element.iframe', 'allowSameOrigin','{"type":"boolean","label":"Same-Origin erlauben","group":"Sicherheit","defaultValue":false,"advanced":true,"helpText":"Sicherheit: wird ignoriert, wenn zugleich Skripte erlaubt sind (Sandbox-Escape-Schutz)."}', 50)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
