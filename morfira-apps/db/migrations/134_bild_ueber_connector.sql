-- 134_bild_ueber_connector.sql
-- Fetch images from third-party services through the server (ADR 0118).
--
-- The CSP allows images only from `self`, `data:` and `blob:` (ADR 0096) — a movie poster from
-- `image.tmdb.org` is silently blocked by the browser: the element shows its address, and nothing
-- appears. Opening the CSP for this would mean opening it again for every further service; so
-- the server fetches the bytes and serves them under its own origin.
--
-- The connector supplies the **base address** (and thereby the host that the operator has approved);
-- `src`/`sourceColumn` is then only the path on it. Without the setting everything stays as it
-- was.
--
-- Classification per rule 15l: slot “Daten” (data) like `src`/`sourceColumn`, `sort_order` 2015 in between —
-- it visibly belongs with the two fields whose meaning it changes.

BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.image', 'imageConnectorId',
 '{"type":"number","label":"Über HTTP-Connector laden","group":"Daten","rank":"normal","sortOrder":2015,"helpText":"Kennung eines HTTP-Connectors. Ist sie gesetzt, holt der Server das Bild über diesen Connector und die Adresse oben gilt als Pfad an dessen Basis-Adresse — der Weg für Bilder fremder Dienste, die der Browser sonst nicht laden darf."}', 2015)
ON CONFLICT (scope, field_key) DO UPDATE
  SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
