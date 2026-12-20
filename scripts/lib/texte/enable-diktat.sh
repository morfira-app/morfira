# Texts of scripts/enable-diktat.sh (catalog: scripts/lib/texte.sh).
# shellcheck shell=bash

suite_text enable_diktat.argument_unbekannt \
  "✗ Unbekanntes Argument: %s (bekannt: --model, --mem, --ohne-vorlesen, --no-up)" \
  "✗ Unknown argument: %s (known: --model, --mem, --ohne-vorlesen, --no-up)"
suite_text enable_diktat.env_fehlt \
  "✗ %s fehlt — kein laufendes Bündel." \
  "✗ %s is missing — no running bundle."
suite_text enable_diktat.overlay_fehlt \
  "✗ %s fehlt." \
  "✗ %s is missing."
suite_text enable_diktat.gesetzt \
  "  ✓ %s=%s" \
  "  ✓ %s=%s"
suite_text enable_diktat.ohne_vorlesen \
  "  ✓ DIKTAT_VORLESEN=%s (ohne Stimmen zum Vorlesen)" \
  "  ✓ DIKTAT_VORLESEN=%s (no voices for reading aloud)"
suite_text enable_diktat.start_uebersprungen \
  "→ Start übersprungen (--no-up). Von Hand:\n    %s\n    %s" \
  "→ Start skipped (--no-up). By hand:\n    %s\n    %s"
suite_text enable_diktat.titel_modell \
  "== Modell und Stimmen holen (einmalig, Modell small 464 MB + Stimmen 127 MB; braucht Internet oder den eingerichteten Proxy) ==" \
  "== Fetch the model and the voices (once, model small 464 MB + voices 127 MB; needs internet or the configured proxy) =="
suite_text enable_diktat.modell_fehlgeschlagen \
  "✗ Modell oder Stimmen ließen sich nicht laden — ohne Modell antwortet das Diktat mit „Modell\n   fehlt“, ohne Stimme seiner Sprache fehlt in der Leiste der Lautsprecher.\n   Netz oder Proxy prüfen (scripts/enable-proxy.sh) und dieses Skript noch einmal starten." \
  "✗ The model or the voices could not be loaded — without the model, dictation answers “model\n   missing”; without the voice of their language, the bar has no speaker button.\n   Check the network or the proxy (scripts/enable-proxy.sh) and run this script again."
suite_text enable_diktat.titel_hochfahren \
  "== Stack mit dem Diktat-Dienst hochfahren ==" \
  "== Start the stack with the dictation service =="
suite_text enable_diktat.titel_gesundheit \
  "== Auf Gesundheit warten ==" \
  "== Waiting for the service to become healthy =="
suite_text enable_diktat.neustartschleife \
  "✗ Der Dienst startet immer wieder neu:" \
  "✗ The service keeps restarting:"
suite_text enable_diktat.warte \
  "warte… (%s/%s) %s" \
  "waiting… (%s/%s) %s"
suite_text enable_diktat.nicht_gesund \
  "⚠  Der Diktat-Dienst ist nicht gesund geworden.\n   Logs: %s" \
  "⚠  The dictation service did not become healthy.\n   Logs: %s"
suite_text enable_diktat.aktiv \
  "✅ Diktat aktiv. Im Notizbuch steht in der Leiste über dem Text das Mikrofon —\n   an jedem Notizbuch mit „KI-Hilfe im Text“ (in der App Wissen ab Werk)." \
  "✅ Dictation active. In the notebook, the microphone sits in the bar above the text —\n   in every notebook with “AI help in text” (the Knowledge app has it out of the box)."
suite_text enable_diktat.vorlesen_aktiv \
  "   In der Leiste „Mein Assistent“ hat jede Antwort einen Lautsprecher zum Vorlesen —\n   auf Deutsch oder Englisch, in der Sprache der Person." \
  "   In the “My assistant” bar, every answer has a speaker button to read it aloud —\n   in German or English, in the person's language."
