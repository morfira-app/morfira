# Texts of scripts/aufbewahrung-aufheben.sh (catalog: scripts/lib/texte.sh).
# shellcheck shell=bash

suite_text aufbewahrung_aufheben.aufruf \
  "Aufruf: scripts/aufbewahrung-aufheben.sh <app-kürzel> --grund \"<warum>\" [--tabelle <name>] [--ja]" \
  "Usage: scripts/aufbewahrung-aufheben.sh <app-slug> --grund \"<why>\" [--tabelle <name>] [--ja]"
suite_text aufbewahrung_aufheben.kuerzel_ungueltig \
  "✗ Kein gültiges App-Kürzel: %s" \
  "✗ Not a valid app slug: %s"
suite_text aufbewahrung_aufheben.tabelle_ungueltig \
  "✗ Kein gültiger Tabellenname: %s" \
  "✗ Not a valid table name: %s"
suite_text aufbewahrung_aufheben.grund_zu_kurz \
  "✗ --grund braucht mindestens 10 Zeichen — er steht im Audit-Log." \
  "✗ --grund needs at least 10 characters — it is written to the audit log."
suite_text aufbewahrung_aufheben.env_fehlt \
  "✗ %s fehlt." \
  "✗ %s is missing."
suite_text aufbewahrung_aufheben.db_laeuft_nicht \
  "✗ Datenbank-Container läuft nicht." \
  "✗ The database container is not running."
suite_text aufbewahrung_aufheben.keine_app \
  "✗ Keine App mit dem Kürzel %s." \
  "✗ No app with the slug %s."
suite_text aufbewahrung_aufheben.geschuetzt \
  "Geschützt in %s:" \
  "Protected in %s:"
suite_text aufbewahrung_aufheben.geschuetzt_tabelle \
  "Geschützt in %s (Tabelle %s):" \
  "Protected in %s (table %s):"
suite_text aufbewahrung_aufheben.dateien \
  "Dateien" \
  "Files"
suite_text aufbewahrung_aufheben.nichts \
  "  (nichts — die Regeln werden trotzdem entfernt)" \
  "  (nothing — the rules are removed anyway)"
suite_text aufbewahrung_aufheben.rueckfrage \
  "Zum Aufheben das Kürzel der App eingeben (%s): " \
  "To lift it, enter the slug of the app (%s): "
suite_text aufbewahrung_aufheben.abgebrochen \
  "✗ Abgebrochen — nichts geändert." \
  "✗ Canceled — nothing changed."
suite_text aufbewahrung_aufheben.aufgehoben \
  "✓ Aufgehoben (Audit-Log: retention_release). Die App bzw. Tabelle lässt sich jetzt löschen." \
  "✓ Lifted (audit log: retention_release). The app or table can be deleted now."
