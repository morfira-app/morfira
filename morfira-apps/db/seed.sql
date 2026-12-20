-- Optional demo seed: a sample app with a dashboard page.
-- Idempotent — safe to re-run. Apply with:
--   PGPASSWORD=morfira_dev psql -h localhost -U morfira -d morfira -f db/seed.sql
BEGIN;

-- ── App ────────────────────────────────────────────────────────────────────
INSERT INTO app.application (slug, name, meta)
VALUES ('demo', 'Demo', '{"icon":"layout-dashboard","color":"#6366f1","description":"Beispiel-App zur Demonstration"}')
ON CONFLICT (slug) DO UPDATE SET name = EXCLUDED.name, meta = EXCLUDED.meta;

-- ── Page ───────────────────────────────────────────────────────────────────
INSERT INTO app.application_page (app_id, slug, meta, sort_order)
SELECT a.id, 'dashboard',
       '{"title":"Dashboard","pageType":"dashboard","heading":"Demo-Dashboard","headingVisible":true}',
       0
FROM app.application a WHERE a.slug = 'demo'
ON CONFLICT (app_id, slug) DO UPDATE SET meta = EXCLUDED.meta;

-- Clean prior demo elements so the seed stays deterministic
DELETE FROM app.application_page_element
WHERE page_id = (SELECT p.id FROM app.application_page p JOIN app.application a ON a.id = p.app_id
                 WHERE a.slug = 'demo' AND p.slug = 'dashboard');

-- ── Elements ───────────────────────────────────────────────────────────────
-- Helper CTE to resolve app_id + page_id
WITH ctx AS (
  SELECT a.id AS app_id, p.id AS page_id
  FROM app.application a
  JOIN app.application_page p ON p.app_id = a.id
  WHERE a.slug = 'demo' AND p.slug = 'dashboard'
)
INSERT INTO app.application_page_element (app_id, page_id, element_type, ref_name, config, data_source, sort_order)
SELECT ctx.app_id, ctx.page_id, e.element_type, e.ref_name, e.config::jsonb, e.data_source, e.sort_order
FROM ctx, (VALUES
  -- Intro text
  ('text', 'intro',
   '{"content":"Willkommen im **Morfira Demo-Dashboard**. Diese Seite wurde per Seed angelegt.","renderMode":"markdown"}',
   NULL::jsonb, 0),
  -- KPI driven by a SQL data source
  ('kpi', 'kpi_zeilen',
   '{"label":"Tabellen im app-Schema","valueColumn":"anzahl"}',
   '{"type":"sql","query":"SELECT COUNT(*)::int AS anzahl FROM information_schema.tables WHERE table_schema = ''app''"}'::jsonb, 1),
  -- KPI with a numeric value (price), referenced by the computed field below
  ('kpi', 'preis',
   '{"label":"Stückpreis","valueColumn":"value","prefix":"€"}',
   '{"type":"sql","query":"SELECT 19.99 AS value"}'::jsonb, 2),
  ('kpi', 'menge',
   '{"label":"Menge","valueColumn":"value"}',
   '{"type":"sql","query":"SELECT 7 AS value"}'::jsonb, 3),
  -- Phase-5 computed field: multiplies the two KPI values client-side
  ('computed', 'gesamt',
   '{"label":"Gesamtsumme","expression":"preis * menge","format":"currency","decimals":2,"currencySymbol":"€"}',
   NULL::jsonb, 4)
) AS e(element_type, ref_name, config, data_source, sort_order);

-- ── Layout (default breakpoint) ───────────────────────────────────────────────
WITH ctx AS (
  SELECT a.id AS app_id, p.id AS page_id
  FROM app.application a JOIN app.application_page p ON p.app_id = a.id
  WHERE a.slug = 'demo' AND p.slug = 'dashboard'
),
ids AS (
  SELECT ref_name, id FROM app.application_page_element
  WHERE page_id = (SELECT page_id FROM ctx)
)
INSERT INTO app.application_page_layout (app_id, page_id, layout, breakpoint)
SELECT ctx.app_id, ctx.page_id,
  jsonb_build_object(
    'version', 3, 'gridCols', 12, 'rowHeight', 60, 'gap', 8,
    'items', jsonb_build_array(
      jsonb_build_object('elementId', (SELECT id FROM ids WHERE ref_name='intro'),      'x', 0, 'y', 0, 'w', 12, 'h', 2),
      jsonb_build_object('elementId', (SELECT id FROM ids WHERE ref_name='kpi_zeilen'),  'x', 0, 'y', 2, 'w', 3,  'h', 2),
      jsonb_build_object('elementId', (SELECT id FROM ids WHERE ref_name='preis'),       'x', 3, 'y', 2, 'w', 3,  'h', 2),
      jsonb_build_object('elementId', (SELECT id FROM ids WHERE ref_name='menge'),       'x', 6, 'y', 2, 'w', 3,  'h', 2),
      jsonb_build_object('elementId', (SELECT id FROM ids WHERE ref_name='gesamt'),      'x', 9, 'y', 2, 'w', 3,  'h', 2)
    )
  ),
  'default'
FROM ctx
ON CONFLICT (page_id, breakpoint) DO UPDATE SET layout = EXCLUDED.layout, updated_at = NOW();

COMMIT;
