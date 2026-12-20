# Texts of scripts/enable-einvoice.sh (catalog: scripts/lib/texte.sh).
# shellcheck shell=bash

suite_text enable_einvoice.argument_unbekannt \
  "✗ Unbekanntes Argument: %s (bekannt: --mem, --no-up)" \
  "✗ Unknown argument: %s (known: --mem, --no-up)"
suite_text enable_einvoice.env_fehlt \
  "✗ %s fehlt — kein laufendes Bündel." \
  "✗ %s is missing — no running bundle."
suite_text enable_einvoice.overlay_fehlt \
  "✗ %s fehlt." \
  "✗ %s is missing."
suite_text enable_einvoice.mem_gesetzt \
  "  ✓ EINVOICE_VALIDATOR_MEM=%s" \
  "  ✓ EINVOICE_VALIDATOR_MEM=%s"
suite_text enable_einvoice.start_uebersprungen \
  "→ Start übersprungen (--no-up). Von Hand:\n    %s" \
  "→ Start skipped (--no-up). By hand:\n    %s"
suite_text enable_einvoice.titel_hochfahren \
  "== Stack mit dem Prüfdienst hochfahren ==" \
  "== Start the stack with the validation service =="
suite_text enable_einvoice.titel_gesundheit \
  "== Auf Gesundheit warten (der Start lädt die Regelwerke, ≈ 15 s) ==" \
  "== Waiting for the service to become healthy (the start loads the rule sets, ≈ 15 s) =="
suite_text enable_einvoice.neustartschleife \
  "✗ Der Dienst startet immer wieder neu:" \
  "✗ The service keeps restarting:"
suite_text enable_einvoice.warte \
  "warte… (%s/%s) %s" \
  "waiting… (%s/%s) %s"
suite_text enable_einvoice.nicht_gesund \
  "⚠  Der Prüfdienst ist nicht gesund geworden.\n   Logs: %s" \
  "⚠  The validation service did not become healthy.\n   Logs: %s"
suite_text enable_einvoice.aktiv \
  "✅ Prüfdienst aktiv. Der Schritt e_invoice prüft jetzt jede Rechnung und bewahrt den Bericht auf." \
  "✅ Validation service active. The e_invoice step now validates every invoice and keeps the report."
