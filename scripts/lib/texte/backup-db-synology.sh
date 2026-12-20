# Texts of scripts/backup-db-synology.sh (catalog: scripts/lib/texte.sh).
# shellcheck shell=bash

suite_text backup_db_synology.kein_apps_backend \
  "WARN: kein apps-backend-Container — Ergebnis nicht an Morfira gemeldet" \
  "WARN: no apps-backend container — result not reported to Morfira"
suite_text backup_db_synology.melden_gescheitert \
  "WARN: Ergebnis konnte nicht an Morfira gemeldet werden" \
  "WARN: the result could not be reported to Morfira"
suite_text backup_db_synology.fehler \
  "FEHLER: %s" \
  "ERROR: %s"
suite_text backup_db_synology.ziel_nicht_beschreibbar \
  "Backup-Ziel '%s' nicht beschreibbar — ist die Synology gemountet?" \
  "Backup target '%s' is not writable — is the Synology mounted?"
suite_text backup_db_synology.kein_container \
  "kein laufender DB-Container (Compose-Dienst 'db') gefunden" \
  "no running database container (Compose service 'db') found"
suite_text backup_db_synology.mehrere_container \
  "mehrere DB-Container laufen (%s) — DB_CONTAINER setzen" \
  "several database containers are running (%s) — set DB_CONTAINER"
suite_text backup_db_synology.nicht_bereit \
  "DB-Container '%s' nicht bereit" \
  "database container '%s' not ready"
suite_text backup_db_synology.pg_dump_fehlgeschlagen \
  "pg_dump fehlgeschlagen" \
  "pg_dump failed"
suite_text backup_db_synology.ok \
  "OK — %s, %s Bytes" \
  "OK — %s, %s bytes"
suite_text backup_db_synology.ergebnis_ok \
  "%s, %s, geprüft" \
  "%s, %s, verified"
suite_text backup_db_synology.liste_fehlgeschlagen \
  "WARN: Dump geschrieben, aber pg_restore --list schlug fehl — bitte prüfen" \
  "WARN: dump written, but pg_restore --list failed — please check"
suite_text backup_db_synology.ergebnis_liste_fehlgeschlagen \
  "%s: pg_restore --list schlug fehl" \
  "%s: pg_restore --list failed"
suite_text backup_db_synology.bestand \
  "Bestand: %s Dump(s) (Aufbewahrung %sd, mindestens %s)" \
  "On hand: %s dump(s) (retention %sd, at least %s)"
