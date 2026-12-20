# Texts of scripts/core-einrichten.sh (catalog: scripts/lib/texte.sh).
# shellcheck shell=bash

suite_text core_einrichten.update_unnoetig \
  "ℹ --update ist nicht mehr nötig: Die Core-Verwaltung und Wissen kommen mit der Version —\n  das Apps-Backend hebt sie beim Start selbst. Es folgt nur die Core-Einrichtung." \
  "ℹ --update is no longer needed: Core administration and Knowledge come with the version —\n  the Apps backend upgrades them itself at startup. Only the Core setup follows."
suite_text core_einrichten.option_unbekannt \
  "✗ Unbekannte Option: %s" \
  "✗ Unknown option: %s"
suite_text core_einrichten.env_fehlt \
  "✗ %s fehlt (Keys für die Core-Anbindung)." \
  "✗ %s is missing (keys for the connection to Core)."
suite_text core_einrichten.schluessel_fehlt \
  "✗ %s fehlt in %s." \
  "✗ %s is missing in %s."
suite_text core_einrichten.noch_nicht_bereit \
  "⚠ Apps oder Core antworten noch nicht — versucht wird es trotzdem." \
  "⚠ Apps or Core do not answer yet — trying anyway."
suite_text core_einrichten.anschliessen \
  "→ Apps an Morfira Core anschließen (%s)…" \
  "→ Connecting Apps to Morfira Core (%s)…"
suite_text core_einrichten.neu_erstellen \
  "  → apps-backend mit dem neuen Schlüssel neu erstellen…" \
  "  → Recreating apps-backend with the new key…"
suite_text core_einrichten.nicht_neu_erstellt \
  "  ⚠ apps-backend nicht neu erstellt — erst ein Neustart lässt APPS_AI_BACKEND_KEY wirken." \
  "  ⚠ apps-backend not recreated — APPS_AI_BACKEND_KEY takes effect only after a restart."
suite_text core_einrichten.abgleich_abwarten \
  "→ Abgleich der Bestandteile (Core-Verwaltung, Wissen) abwarten…" \
  "→ Waiting for the reconciliation of the built-in parts (Core administration, Knowledge)…"
suite_text core_einrichten.keine_datenbank \
  "  ⚠ Datenbank-Container nicht gefunden — das Ergebnis zeigt der Betriebs-Check." \
  "  ⚠ Database container not found — the operations check shows the result."
suite_text core_einrichten.ergebnis_ok \
  "  ✓ %s" \
  "  ✓ %s"
suite_text core_einrichten.ergebnis_warnung \
  "  ⚠ %s" \
  "  ⚠ %s"
suite_text core_einrichten.fertig \
  "✅ Core eingerichtet — die Core-Verwaltung liegt unter %s/core-console, Wissen unter %s/wissen." \
  "✅ Core set up — Core administration is at %s/core-console, Knowledge at %s/wissen."
