# Texts of scripts/enable-embedder.sh (catalog: scripts/lib/texte.sh).
# shellcheck shell=bash

suite_text enable_embedder.argument_unbekannt \
  "✗ Unbekanntes Argument: %s (bekannt: --model, --mem, --no-up)" \
  "✗ Unknown argument: %s (known: --model, --mem, --no-up)"
suite_text enable_embedder.env_fehlt \
  "✗ %s fehlt — kein laufendes Bündel." \
  "✗ %s is missing — no running bundle."
suite_text enable_embedder.overlay_fehlt \
  "✗ %s fehlt." \
  "✗ %s is missing."
suite_text enable_embedder.einstellungen \
  "→ Einstellungen in %s…" \
  "→ Settings in %s…"
suite_text enable_embedder.gesetzt \
  "  ✓ CORE_EMBEDDER=local · CORE_EMBED_MODEL=%s" \
  "  ✓ CORE_EMBEDDER=local · CORE_EMBED_MODEL=%s"
suite_text enable_embedder.start_uebersprungen \
  "→ Start übersprungen (--no-up). Von Hand:\n    %s" \
  "→ Start skipped (--no-up). By hand:\n    %s"
suite_text enable_embedder.titel_hochfahren \
  "== Stack mit dem Dienst hochfahren ==" \
  "== Start the stack with the service =="
suite_text enable_embedder.titel_gesundheit \
  "== Auf Gesundheit warten (der erste Start lädt die Gewichte) ==" \
  "== Waiting for the service to become healthy (the first start downloads the weights) =="
suite_text enable_embedder.neustartschleife \
  "✗ Der Dienst startet immer wieder neu:" \
  "✗ The service keeps restarting:"
suite_text enable_embedder.warte \
  "warte… (%s/%s) %s" \
  "waiting… (%s/%s) %s"
suite_text enable_embedder.nicht_gesund \
  "⚠  Der Dienst ist nicht gesund geworden.\n   Logs: %s" \
  "⚠  The service did not become healthy.\n   Logs: %s"
suite_text enable_embedder.gesund \
  "✓ Embedder gesund." \
  "✓ Embedder healthy."
suite_text enable_embedder.titel_wissensbasis \
  "== Wissensbasis ==" \
  "== Knowledge base =="
suite_text enable_embedder.aktiv \
  "✅ Lokale Einbettung aktiv (%s).\n   Eine **gefüllte** Wissensbasis wechselt ihren Embedder nur über den Umzug:\n   Core Console → Collections → Zeilenaktion „Umzug“ (Vorschau zeigt Abschnitte und Kosten)." \
  "✅ Local embedding active (%s).\n   A **filled** knowledge base switches its embedder only through a move:\n   Core console → Collections → row action “Move” (the preview shows sections and costs)."
