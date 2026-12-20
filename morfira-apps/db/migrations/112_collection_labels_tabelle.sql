-- 112_collection_labels_tabelle.sql
-- Since #108 the UI calls the record store holdings “Tabelle” (table) (i18n, de+en). The
-- properties panels of the builder elements kept saying “Collection” — their labels are
-- data in this table, not translations. So the same thing was called two different
-- names in two places: “Tabelle” in the data area, “Collection” in the page builder.
--
-- Only **display text** is changed (label/helpText/placeholder live together in the
-- `definition` JSONB). The field key `collection` stays untouched -- it is the
-- config name that every stored element config carries; renaming it would mean touching every
-- existing app.
--
-- The replacement runs over the text of the whole `definition` instead of over individually enumerated
-- keys: that way it also reaches `helpText` and `placeholder`, and an entry added later
-- with the same word is not overlooked when this file is next read. Only the
-- **capitalized** form is replaced -- lowercase `collection` is in each of these
-- texts a technical identifier (field key, token, JSON example).
--
-- Order: from the compound to the simple form, otherwise “Tabelle-Schema” would result.

UPDATE app.config_schema
   SET definition = replace(
                      replace(
                        replace(definition::text, 'Collection-Schema', 'Datenmodell der Tabelle'),
                        'Collections', 'Tabellen'),
                      'Collection', 'Tabelle')::jsonb
 WHERE definition::text LIKE '%Collection%';

-- The same terminology correction in the out-of-the-box templates (mig. 110): the learning template “Morfira
-- entdecken” (discover Morfira) explains in its page help where the data comes from — and called it “Sammlung” (collection).
-- A template that contradicts the UI teaches exactly the people it was built for
-- something wrong. Only the **template** is changed; apps already created from it stay
-- untouched — their page texts belong to the operator, not to the migration.
--
-- Mig. 110 itself is not edited (applied migrations stay as they are); on a
-- fresh install 110 runs first and then this one.

-- `app_template` is deliberately unqualified — the table was created that way in mig. 022 and
-- therefore lives in the search path schema, not in `app` (existing data; not the place to change that).
UPDATE app_template
   SET bundle = replace(bundle::text, 'Sammlung', 'Tabelle')::jsonb
 WHERE bundle::text LIKE '%Sammlung%';

-- Counter-check for the user of this migration (no gate, only visibility in the log):
--   SELECT scope, field_key FROM app.config_schema WHERE definition::text LIKE '%Collection%';
--   SELECT name FROM app.app_template WHERE bundle::text LIKE '%Sammlung%';
--   -- expected: 0 rows each
