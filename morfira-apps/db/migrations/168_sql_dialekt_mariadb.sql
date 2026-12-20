-- 168_sql_dialekt_mariadb.sql
-- MariaDB as a selectable SQL dialect of the `sql-editor` and `sql-builder` elements.
--
-- The element schema (`sqlDialectSchema`) and the dialect bridge (`dialect.ts`) have known `mariadb`
-- since ADR 0205 — but the choice in the properties panel still came from migration 014 and did not
-- offer it. Only the option list is replaced; label, slot and rank (migration 125) stay as they are.

BEGIN;

UPDATE app.config_schema
   SET definition = jsonb_set(
         definition,
         '{options}',
         '[{"value":"postgres","label":"PostgreSQL"},{"value":"mysql","label":"MySQL"},{"value":"mariadb","label":"MariaDB"},{"value":"mssql","label":"SQL Server"}]'::jsonb
       )
 WHERE scope IN ('element.sql-editor', 'element.sql-builder') AND field_key = 'dialect';

COMMIT;
