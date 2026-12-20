-- Stored bundles carry the format marker under the product name "Morfira".
--
-- Until 2026-10-31 an app bundle was marked `autarkiExport`; reading translated the old key into
-- `morfiraExport`. That translation is gone, so the bundles that the database still holds under the
-- old key are renamed once here: saved app versions (including factory states and build
-- checkpoints, all in `app.application_version`) and templates (`app.app_template`, which the older
-- seed migrations wrote with the old key). The value stays; only the top-level key changes.
--
-- Nothing compares a checksum over these rows: the reconciliation of the built-in parts hashes the
-- bundle file in the image, not a stored version. Running the migration twice changes nothing.

UPDATE app.application_version
   SET snapshot = jsonb_build_object('morfiraExport', snapshot -> 'autarkiExport')
                  || (snapshot - 'autarkiExport')
 WHERE snapshot ? 'autarkiExport';

UPDATE app.app_template
   SET bundle = jsonb_build_object('morfiraExport', bundle -> 'autarkiExport')
                || (bundle - 'autarkiExport')
 WHERE bundle ? 'autarkiExport';
