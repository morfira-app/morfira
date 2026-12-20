# Texts of scripts/enable-update-meldung.sh (catalog: scripts/lib/texte.sh).
# shellcheck shell=bash

suite_text enable_update_meldung.abgeschaltet \
  "✓ Update-Meldung abgeschaltet. Die letzte Meldung bleibt liegen und gilt nach 50 h als gestört." \
  "✓ Update report switched off. The last report stays and counts as faulty after 50 h."
suite_text enable_update_meldung.unit_service \
  "Morfira — Update-Lage an den Betriebs-Check melden" \
  "Morfira — report the update status to the operations check"
suite_text enable_update_meldung.unit_timer \
  "Morfira — tägliche Update-Meldung" \
  "Morfira — daily update report"
suite_text enable_update_meldung.eingerichtet \
  "✓ Timer %s eingerichtet (täglich gegen 06:30)." \
  "✓ Timer %s set up (daily around 06:30)."
suite_text enable_update_meldung.ohne_linger \
  "⚠ Ohne Linger läuft der Timer nur, solange %s angemeldet ist:\n    sudo loginctl enable-linger %s" \
  "⚠ Without linger the timer runs only while %s is logged in:\n    sudo loginctl enable-linger %s"
suite_text enable_update_meldung.erste_meldung \
  "== Erste Meldung ==" \
  "== First report =="
