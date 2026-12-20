# Texts of scripts/restore.sh (catalog: scripts/lib/texte.sh).
# shellcheck shell=bash

suite_text restore.aufruf \
  "Aufruf: scripts/restore.sh <backup-verzeichnis> [--yes]" \
  "Usage: scripts/restore.sh <backup-directory> [--yes]"
suite_text restore.dump_fehlt \
  "✗ %s/db.dump fehlt — kein gültiges Backup." \
  "✗ %s/db.dump is missing — not a valid backup."
suite_text restore.env_fehlt \
  "✗ %s fehlt. Vor dem Restore die zu %s passende env.backup nach .env kopieren (Secret-Übereinstimmung!) — bei env.backup.gpg: gpg --decrypt %s/env.backup.gpg > .env" \
  "✗ %s is missing. Before the restore, copy the env.backup that belongs to %s to .env (the secrets must match!) — for env.backup.gpg: gpg --decrypt %s/env.backup.gpg > .env"
suite_text restore.db_laeuft_nicht \
  "✗ DB-Container läuft nicht — Stack starten (docker compose … up -d db)." \
  "✗ The database container is not running — start the stack (docker compose … up -d db)."
suite_text restore.warnung \
  "⚠  Das überschreibt die laufende DB '%s' (Schemas app+core) UND die Ressourcen aus %s." \
  "⚠  This overwrites the running database '%s' (schemas app+core) AND the resources from %s."
suite_text restore.frage \
  "   Fortfahren? Tippe 'restore':" \
  "   Continue? Type 'restore':"
suite_text restore.abgebrochen \
  "Abgebrochen." \
  "Canceled."
suite_text restore.backends_stoppen \
  "== Schreibende Backends stoppen (DB bleibt oben) ==" \
  "== Stop the writing backends (the database stays up) =="
suite_text restore.datenbank \
  "== Datenbank wiederherstellen ==" \
  "== Restore the database =="
suite_text restore.ressourcen \
  "== Ressourcen wiederherstellen ==" \
  "== Restore the resources =="
suite_text restore.core_dateien \
  "== Cores Dateien wiederherstellen (Anhänge, Spiegel) ==" \
  "== Restore Core's files (attachments, mirror) =="
suite_text restore.backends_starten \
  "== Backends neu starten ==" \
  "== Restart the backends =="
suite_text restore.gesundheit \
  "== Auf Gesundheit warten ==" \
  "== Waiting for the bundle to become healthy =="
suite_text restore.fertig \
  "== Restore fertig — Bündel ist gesund. ==" \
  "== Restore complete — the bundle is healthy. =="
suite_text restore.ca_hinweis \
  "   Ging das Volume caddy_data verloren? Die Zertifizierungsstelle liegt verschlüsselt bei:\n   scripts/restore-ca.sh %s" \
  "   Was the volume caddy_data lost? The certificate authority is in the backup, encrypted:\n   scripts/restore-ca.sh %s"
suite_text restore.nicht_gesund \
  "⚠  Restore eingespielt, aber das Bündel wurde nicht rechtzeitig gesund — Logs prüfen (docker compose … logs)." \
  "⚠  Restore applied, but the bundle did not become healthy in time — check the logs (docker compose … logs)."
