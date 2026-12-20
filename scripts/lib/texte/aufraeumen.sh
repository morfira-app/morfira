# Texts of scripts/lib/aufraeumen.sh (catalog: scripts/lib/texte.sh).
# shellcheck shell=bash

suite_text aufraeumen.kein_projekt \
  "   ⚠ Kein Compose-Projekt bekannt — ohne Aufräumen, damit nichts Fremdes getroffen wird." \
  "   ⚠ No Compose project known — no cleanup, so that nothing foreign is hit."
suite_text aufraeumen.abbilder_entfernt \
  "   ✓ Namenlose Abbilder von '%s' entfernt: %s" \
  "   ✓ Unnamed images of '%s' removed: %s"
suite_text aufraeumen.geholte_entfernt \
  "   ✓ Namenlose geholte Abbilder früherer Versionen entfernt: %s" \
  "   ✓ Unnamed fetched images of earlier versions removed: %s"
suite_text aufraeumen.abbilder_fehler \
  "   ⚠ Namenlose Abbilder nicht entfernt: %s" \
  "   ⚠ Unnamed images not removed: %s"
suite_text aufraeumen.cache_gekuerzt \
  "   ✓ Build-Cache auf höchstens %s gekürzt: %s" \
  "   ✓ Build cache trimmed to at most %s: %s"
suite_text aufraeumen.cache_fehler \
  "   ⚠ Build-Cache nicht gekürzt: %s" \
  "   ⚠ Build cache not trimmed: %s"
suite_text aufraeumen.frei \
  "   ℹ Frei auf der Docker-Platte: %s" \
  "   ℹ Free on the Docker disk: %s"
