-- 209_computed_formelsprache.sql
-- The `computed` element calculates with the platform's formula language instead of `expr-eval`
-- (ADR 0310).
--
-- `expr-eval` was unmaintained and had three open reports (one of them code execution) without a
-- fixed version. The new notation is that of German Excel: functions German or
-- English, arguments with `;`, decimal comma allowed, an empty field stays empty.
-- There were no stored expressions at the switchover (spike S4: 0 in live apps, templates,
-- bundles and migrations), so this migration changes only placeholder and help text.

BEGIN;

UPDATE app.config_schema
   SET definition = definition || jsonb_build_object(
         'placeholder', 'preis * menge',
         'helpText', 'Rechnet mit den Werten anderer Elemente: Referenznamen sind Variablen, z. B. preis * menge. ' ||
                     'Schreibweise wie in Excel: WENN(menge > 0; preis * menge; 0), RUNDEN(x; 2), SUMME, MIN, MAX, ' ||
                     'UND, ODER, NICHT, ISTLEER (auch englisch: IF, ROUND …). Argumente mit „;“ trennen, ' ||
                     'Dezimalkomma ist erlaubt. Ein leeres Feld bleibt leer, statt als 0 zu zählen.')
 WHERE scope = 'element.computed' AND field_key = 'expression';

COMMIT;
