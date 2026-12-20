# Texts of scripts/enable-blick.sh (catalog: scripts/lib/texte.sh).
# shellcheck shell=bash

suite_text enable_blick.argument_unbekannt \
  "✗ Unbekanntes Argument: %s (bekannt: --mem, --no-up)" \
  "✗ Unknown argument: %s (known: --mem, --no-up)"
suite_text enable_blick.env_fehlt \
  "✗ %s fehlt — kein laufendes Bündel." \
  "✗ %s is missing — no running bundle."
suite_text enable_blick.overlay_fehlt \
  "✗ %s fehlt." \
  "✗ %s is missing."
suite_text enable_blick.mem_gesetzt \
  "  ✓ BLICK_MEM=%s" \
  "  ✓ BLICK_MEM=%s"
suite_text enable_blick.start_uebersprungen \
  "→ Start übersprungen (--no-up). Von Hand:\n    %s" \
  "→ Start skipped (--no-up). By hand:\n    %s"
suite_text enable_blick.titel_hochfahren \
  "== Stack mit dem Dienst „Blick“ hochfahren (der erste Bau lädt den Browser, ≈ 1–2 min) ==" \
  "== Start the stack with the “Blick” service (the first build downloads the browser, ≈ 1–2 min) =="
suite_text enable_blick.titel_gesundheit \
  "== Auf Gesundheit warten ==" \
  "== Waiting for the service to become healthy =="
suite_text enable_blick.neustartschleife \
  "✗ Der Dienst startet immer wieder neu:" \
  "✗ The service keeps restarting:"
suite_text enable_blick.warte \
  "warte… (%s/%s) %s" \
  "waiting… (%s/%s) %s"
suite_text enable_blick.nicht_gesund \
  "⚠  Der Dienst „Blick“ ist nicht gesund geworden.\n   Logs: %s" \
  "⚠  The “Blick” service did not become healthy.\n   Logs: %s"
suite_text enable_blick.aktiv \
  "✅ Dienst „Blick“ aktiv. Der Bau-Assistent sieht seine Seiten jetzt mit look_at_page." \
  "✅ “Blick” service active. The build assistant now sees its pages with look_at_page."
