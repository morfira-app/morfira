# Texts of scripts/db-ueberwachung.sh (catalog: scripts/lib/texte.sh).
# shellcheck shell=bash

suite_text db_ueberwachung.env_fehlt \
  "✗ %s fehlt." \
  "✗ %s is missing."
suite_text db_ueberwachung.keine_rollen \
  "✗ Die Dienste nutzen noch keine getrennten Rollen — zuerst scripts/db-rollen-umstellen.sh." \
  "✗ The services do not use separate roles yet — run scripts/db-rollen-umstellen.sh first."
suite_text db_ueberwachung.db_laeuft_nicht \
  "✗ Datenbank-Container läuft nicht." \
  "✗ The database container is not running."
suite_text db_ueberwachung.abschnitt_fehlt \
  "✗ Abschnitt „ueberwachung“ fehlt in scripts/db/rollen.sql" \
  "✗ Section “ueberwachung” is missing in scripts/db/rollen.sql"
suite_text db_ueberwachung.eingerichtet \
  "✓ Überwachung eingerichtet (Rolle morfira_monitor, Schema monitor)." \
  "✓ Monitoring set up (role morfira_monitor, schema monitor)."
