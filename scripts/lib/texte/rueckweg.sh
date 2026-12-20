# Texts of scripts/rueckweg.sh (catalog: scripts/lib/texte.sh). The job results reach the operations
# check in the product.
# shellcheck shell=bash

suite_text rueckweg.kein_container \
  "kein apps-backend-Container — kein Lebenszeichen, kein Auftrag" \
  "no apps-backend container — no heartbeat, no job"
suite_text rueckweg.lebenszeichen_fehler \
  "Lebenszeichen konnte nicht geschrieben werden" \
  "The heartbeat could not be written"
suite_text rueckweg.ergebnis_fehler \
  "Ergebnis für %s nicht geschrieben" \
  "Result for %s not written"
suite_text rueckweg.projekt_unbekannt \
  "Compose-Projekt des Bündels unbekannt" \
  "Compose project of the bundle unknown"
suite_text rueckweg.keine_container \
  "keine laufenden Container im Projekt %s" \
  "no running containers in project %s"
suite_text rueckweg.restart_gescheitert \
  "docker restart scheiterte" \
  "docker restart failed"
suite_text rueckweg.neustart_gesund \
  "%s Container neu gestartet und gesund" \
  "%s containers restarted and healthy"
suite_text rueckweg.nicht_gesund \
  "nach %s s nicht gesund:%s" \
  "not healthy after %s s:%s"
suite_text rueckweg.auftrag \
  "Auftrag %s (%s)" \
  "Job %s (%s)"
suite_text rueckweg.ohne_kennung \
  "ohne Kennung" \
  "no identifier"
suite_text rueckweg.auftrag_erledigt \
  "Auftrag %s erledigt: %s" \
  "Job %s done: %s"
suite_text rueckweg.auftrag_gescheitert \
  "Auftrag %s gescheitert: %s" \
  "Job %s failed: %s"
