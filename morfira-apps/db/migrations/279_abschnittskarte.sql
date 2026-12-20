-- 279_abschnittskarte.sql
-- Section card from look generation 2 (ADR 0479).
--
-- From generation 2 (newly created apps, ADR 0474) every data surface sits on the same card:
-- table, chart, tabs, tile, KPI group, form, calendar, task list,
-- approvals and the workflow building blocks. Can be switched off per element via a new field:
--
--   sectionCard  — »Als Karte zeigen« (show as card), on without a setting; off = no surface as in the previous look.
--
-- The list of types is the same as `ABSCHNITTSKARTE_TYPEN` in `@morfira/builder-shared`
-- (guard: `abschnittskarte-schema.test.ts`). Saved elements do not change.

BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order)
SELECT 'element.' || typ, 'sectionCard',
       jsonb_build_object(
         'type', 'boolean',
         'label', 'Als Karte zeigen',
         'group', 'Darstellung',
         'rank', 'normal',
         'sortOrder', 3001,
         'defaultValue', true,
         'helpText', 'In der aktuellen Optik (Optik-Generation 2) steht das Element auf einer Karte '
           || 'mit Titelzeile — derselben Fläche wie Tabellen, Diagramme, Kacheln und Formulare der '
           || 'Seite. Aus: ohne Fläche, wie in der bisherigen Optik. Steht das Element in einem '
           || 'Reiter, Dialog oder Formular-Container, trägt dieser die Karte und das Element keine '
           || 'eigene. In der bisherigen Optik ohne Wirkung.'
       ),
       3001
  FROM unnest(ARRAY[
    'table', 'chart', 'tabs', 'kpi', 'record-form', 'calendar', 'task-list', 'approval-inbox',
    'workflow-status', 'workflow-interaction', 'workflow-trigger', 'metric-group'
  ]) AS typ
ON CONFLICT (scope, field_key) DO UPDATE
  SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;
