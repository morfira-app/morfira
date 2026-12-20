# Texts of scripts/enable-rueckweg.sh (catalog: scripts/lib/texte.sh).
# shellcheck shell=bash

suite_text enable_rueckweg.abgeschaltet \
  "✓ Rückweg abgeschaltet. Die Instanz nimmt keine Aufträge mehr an; das Lebenszeichen gilt nach 10 min als ausgeblieben." \
  "✓ Return path switched off. The instance accepts no more jobs; after 10 min the heartbeat counts as missing."
suite_text enable_rueckweg.unit_service \
  "Morfira — Rückweg: Lebenszeichen melden, Aufträge abholen" \
  "Morfira — return path: report a heartbeat, pick up jobs"
suite_text enable_rueckweg.unit_timer \
  "Morfira — Rückweg jede Minute" \
  "Morfira — return path every minute"
suite_text enable_rueckweg.eingerichtet \
  "✓ Timer %s eingerichtet (jede Minute)." \
  "✓ Timer %s set up (every minute)."
suite_text enable_rueckweg.ohne_linger \
  "⚠ Ohne Linger läuft der Timer nur, solange %s angemeldet ist:\n    sudo loginctl enable-linger %s" \
  "⚠ Without linger the timer runs only while %s is logged in:\n    sudo loginctl enable-linger %s"
suite_text enable_rueckweg.erster_lauf \
  "== Erster Lauf ==" \
  "== First run =="
