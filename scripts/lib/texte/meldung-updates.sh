# Texts of scripts/meldung-updates.sh (catalog: scripts/lib/texte.sh). The report texts reach the
# operations check in the product.
# shellcheck shell=bash

suite_text meldung_updates.kein_container \
  "kein apps-backend-Container — nichts zu melden" \
  "no apps-backend container — nothing to report"
suite_text meldung_updates.version_unbekannt \
  "Version des laufenden Morfira unbekannt (SUITE_VERSION fehlt)" \
  "Version of the running Morfira unknown (SUITE_VERSION is missing)"
suite_text meldung_updates.fetch_gescheitert \
  "git fetch scheiterte: %s" \
  "git fetch failed: %s"
suite_text meldung_updates.stand_unbekannt \
  "Stand %s ist in der Update-Quelle unbekannt" \
  "Version %s is unknown in the update source"
suite_text meldung_updates.kein_apt \
  "kein apt — nur Debian/Ubuntu werden geprüft" \
  "no apt — only Debian/Ubuntu are checked"
suite_text meldung_updates.gemeldet \
  "Update-Lage an Morfira gemeldet" \
  "Update status reported to Morfira"
suite_text meldung_updates.nicht_gemeldet \
  "FEHLER: Update-Lage konnte nicht gemeldet werden" \
  "ERROR: the update status could not be reported"
