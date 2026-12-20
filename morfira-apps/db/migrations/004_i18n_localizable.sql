BEGIN;

-- i18n: mark the user-facing text fields as localizable so the editor offers
-- per-locale inputs and stores `$i18n` content objects. Read path flattens
-- these to the active locale (Accept-Language) in page-service.loadPage.
UPDATE app.config_schema
SET definition = jsonb_set(definition, '{localizable}', 'true'::jsonb, true)
WHERE (scope, field_key) IN (
  ('element.text', 'content'),
  ('element.kpi', 'label'),
  ('element.button', 'label'),
  ('element.datepicker', 'label'),
  ('element.datepicker', 'helpText'),
  ('element.dropdown', 'label'),
  ('element.dropdown', 'helpText'),
  ('element.dropdown', 'placeholder'),
  ('element.multiselect', 'label'),
  ('element.multiselect', 'helpText'),
  ('element.computed', 'label')
);

COMMIT;
