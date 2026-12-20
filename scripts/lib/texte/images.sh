# Texts of scripts/lib/images.sh (catalog: scripts/lib/texte.sh).
# shellcheck shell=bash

suite_text images.modus_unbekannt \
  "✗ MORFIRA_IMAGES=%s ist unbekannt (auto | pull | build)." \
  "✗ MORFIRA_IMAGES=%s is unknown (auto | pull | build)."
suite_text images.keine_version \
  "✗ MORFIRA_IMAGES=pull, aber dieser Stand ist keine veröffentlichte Version (kein Versions-Tag auf diesem Commit)." \
  "✗ MORFIRA_IMAGES=pull, but this state is not a released version (no version tag on this commit)."
suite_text images.entwicklungsstand \
  "   Dieser Stand ist keine veröffentlichte Version — die Abbilder werden hier gebaut." \
  "   This state is not a released version — the images are built here."
suite_text images.keine_dienste \
  "   ⚠ Die Dienste dieser Bauform ließen sich nicht ermitteln." \
  "   ⚠ The services of this build form could not be determined."
suite_text images.hole \
  "   Hole %s …" \
  "   Fetching %s …"
suite_text images.nicht_geholt \
  "   ⚠ %s ließ sich nicht holen (Registry nicht erreichbar, Version nicht veröffentlicht oder keine Anmeldung)." \
  "   ⚠ %s could not be fetched (registry unreachable, version not published, or not signed in)."
suite_text images.signatur_ungueltig \
  "   ⚠ %s trägt keine gültige Signatur des Release-Workflows dieser Version — es wird nicht verwendet." \
  "   ⚠ %s carries no valid signature of this version's release workflow — it is not used."
suite_text images.geholt_ungeprueft \
  "   ⚠ %s Abbilder der Version %s geholt — die Signaturen wurden NICHT geprüft (MORFIRA_IMAGES_UNSIGNED=1)." \
  "   ⚠ %s images of version %s fetched — the signatures were NOT checked (MORFIRA_IMAGES_UNSIGNED=1)."
suite_text images.nicht_benannt \
  "   ⚠ Das Abbild für %s ließ sich nicht unter seinem lokalen Namen ablegen." \
  "   ⚠ The image for %s could not be stored under its local name."
suite_text images.geholt \
  "   ✓ %s Abbilder der Version %s geholt, Signaturen geprüft." \
  "   ✓ %s images of version %s fetched, signatures checked."
suite_text images.pull_verlangt \
  "✗ MORFIRA_IMAGES=pull: Die Abbilder ließen sich nicht holen — es wird nicht gebaut und nichts getauscht." \
  "✗ MORFIRA_IMAGES=pull: the images could not be fetched — nothing is built and nothing swapped."
suite_text images.rueckfall_bauen \
  "   Die Abbilder werden stattdessen hier gebaut." \
  "   The images are built here instead."
