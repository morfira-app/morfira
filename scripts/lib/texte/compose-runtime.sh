# Texts of scripts/lib/compose-runtime.sh (catalog: scripts/lib/texte.sh).
# shellcheck shell=bash

suite_text compose_runtime.bauform_uneins \
  "⚠ Kein laufender Container trägt alle diese Compose-Dateien zugleich: %s. Verwendet wird die Vereinigung — prüfen, ob sie gemeint ist. Ein Overlay abschalten heißt, seine Dienste zu entfernen (docker compose … up -d --remove-orphans ohne das Overlay)." \
  "⚠ No running container carries all of these Compose files at once: %s. The union is used — check that it is what you meant. Switching an overlay off means removing its services (docker compose … up -d --remove-orphans without the overlay)."
suite_text compose_runtime.frontends_neu \
  "   ✓ Frontends neu gestartet — sie lösen ihre Backends wieder auf." \
  "   ✓ Frontends restarted — they resolve their backends again."
suite_text compose_runtime.frontends_fehler \
  "   ⚠ Frontends konnten nicht neu gestartet werden — bei 502 hier ansetzen." \
  "   ⚠ The frontends could not be restarted — on a 502, start here."
