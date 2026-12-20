# Texts of scripts/lib/db-rollen.sh (catalog: scripts/lib/texte.sh).
# shellcheck shell=bash

suite_text db_rollen.passwort_fehlt \
  "✗ %s fehlt in der .env" \
  "✗ %s is missing from the .env"
suite_text db_rollen.passwort_zeichen \
  "✗ %s enthält Zeichen außerhalb von [A-Za-z0-9._~-] — bitte neu erzeugen" \
  "✗ %s contains characters outside [A-Za-z0-9._~-] — please generate a new one"
suite_text db_rollen.ok \
  "  ✓ %s" \
  "  ✓ %s"
suite_text db_rollen.nicht_ok \
  "  ✗ %s — erwartet %s, bekommen: %s" \
  "  ✗ %s — expected %s, got: %s"
suite_text db_rollen.erwartet_ok \
  "erlaubt" \
  "allowed"
suite_text db_rollen.erwartet_verboten \
  "verboten" \
  "forbidden"
suite_text db_rollen.app_rt_liest_app \
  "app_rt liest app" \
  "app_rt reads app"
suite_text db_rollen.app_rt_kein_core \
  "app_rt liest kein core" \
  "app_rt does not read core"
suite_text db_rollen.app_rt_keine_struktur \
  "app_rt ändert keine Struktur" \
  "app_rt does not change the structure"
suite_text db_rollen.app_reader_liest_app \
  "app_reader liest app" \
  "app_reader reads app"
suite_text db_rollen.app_reader_keine_geheimnisse \
  "app_reader liest keine Geheimnisse" \
  "app_reader does not read secrets"
suite_text db_rollen.app_reader_kein_core \
  "app_reader liest kein core" \
  "app_reader does not read core"
suite_text db_rollen.app_reader_keine_dateien \
  "app_reader liest keine Server-Dateien" \
  "app_reader does not read server files"
suite_text db_rollen.app_reader_kein_rollenwechsel \
  "app_reader wechselt keine Rolle" \
  "app_reader does not switch roles"
suite_text db_rollen.core_rt_liest_core \
  "core_rt liest core" \
  "core_rt reads core"
suite_text db_rollen.core_rt_kein_app \
  "core_rt liest kein app" \
  "core_rt does not read app"
suite_text db_rollen.sicherung_liest_beide \
  "Sicherung liest beide" \
  "backup reads both"
suite_text db_rollen.app_rollen_vorab \
  "  Rollen je App vorab angelegt: %s" \
  "  Roles per app created in advance: %s"
suite_text db_rollen.probe_ohne_migration \
  "  – Rollen je App: Migration 172 fehlt in der Kopie — übersprungen" \
  "  – Roles per app: migration 172 is missing in the copy — skipped"
suite_text db_rollen.probe_zu_wenig_apps \
  "  – Rollen je App: weniger als zwei Apps — übersprungen" \
  "  – Roles per app: fewer than two apps — skipped"
suite_text db_rollen.probe_anlegen_gescheitert \
  "  ✗ Rollen je App: anlegen als app_owner gescheitert" \
  "  ✗ Roles per app: creating them as app_owner failed"
suite_text db_rollen.probe_meldet_an \
  "  ✓ %s meldet sich an" \
  "  ✓ %s signs in"
suite_text db_rollen.probe_meldet_nicht_an \
  "  ✗ %s meldet sich nicht an: %s" \
  "  ✗ %s does not sign in: %s"
suite_text db_rollen.probe_kein_app \
  "  ✓ %s liest kein app.*" \
  "  ✓ %s does not read app.*"
suite_text db_rollen.probe_liest_app \
  "  ✗ %s liest app.*: %s" \
  "  ✗ %s reads app.*: %s"
suite_text db_rollen.probe_fremdes_schema_nein \
  "  ✓ %s liest nicht im Schema von %s" \
  "  ✓ %s does not read in the schema of %s"
suite_text db_rollen.probe_fremdes_schema_ja \
  "  ✗ %s erreicht das Schema von %s: %s" \
  "  ✗ %s reaches the schema of %s: %s"
suite_text db_rollen.probe_kein_rollenwechsel \
  "  ✓ %s wechselt nicht in die Rolle von %s" \
  "  ✓ %s does not switch to the role of %s"
suite_text db_rollen.probe_rollenwechsel \
  "  ✗ Rollenwechsel möglich: %s" \
  "  ✗ Role switch possible: %s"
