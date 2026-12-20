-- 306_heute_spaeter.sql
-- “Später” (Later) on the page “Heute” (Today) (ADR 0558).
--
-- Per person and matter the calendar day on which the entry comes back (exclusive: until the
-- day before it is missing). The key is the collector's (`aufgabe:17`, `notiz:…`). A row
-- whose day has passed no longer applies; the person's next call clears it away, deleting
-- their account does too.

BEGIN;

CREATE TABLE IF NOT EXISTS app.heute_spaeter (
  person     text NOT NULL,
  schluessel text NOT NULL,
  bis        date NOT NULL,
  angelegt   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (person, schluessel)
);

COMMENT ON TABLE app.heute_spaeter IS
  'Zurückgestellte Angelegenheiten der Seite „Heute“ (ADR 0558): bis zu diesem Tag (ausschließlich) fehlt der Eintrag.';

COMMIT;
