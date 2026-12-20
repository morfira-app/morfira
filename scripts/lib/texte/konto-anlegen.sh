# Texts of scripts/konto-anlegen.sh (catalog: scripts/lib/texte.sh).
# shellcheck shell=bash

suite_text konto_anlegen.aufruf \
  "Aufruf: scripts/konto-anlegen.sh <login> [--admin] [--superadmin] [--name \"Anzeigename\"]" \
  "Usage: scripts/konto-anlegen.sh <login> [--admin] [--superadmin] [--name \"display name\"]"
suite_text konto_anlegen.passwort \
  "Erstes Passwort für %s (mind. 10 Zeichen): " \
  "First password for %s (at least 10 characters): "
suite_text konto_anlegen.passwort_wiederholen \
  "Passwort wiederholen: " \
  "Repeat the password: "
suite_text konto_anlegen.ungleich \
  "✗ Die Passwörter stimmen nicht überein." \
  "✗ The passwords do not match."
