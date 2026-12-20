# Texts of scripts/db-rollen-umstellen.sh (catalog: scripts/lib/texte.sh).
# shellcheck shell=bash

suite_text db_rollen_umstellen.option_unbekannt \
  "✗ Unbekannte Option: %s" \
  "✗ Unknown option: %s"
suite_text db_rollen_umstellen.env_fehlt \
  "✗ %s fehlt." \
  "✗ %s is missing."
suite_text db_rollen_umstellen.probe_db_laeuft_nicht \
  "✗ DB-Container läuft nicht — das Abbild für den Probelauf kommt von ihm." \
  "✗ The database container is not running — the test run takes its image from it."
suite_text db_rollen_umstellen.keine_sicherung \
  "✗ Keine Sicherung unter backups/ — erst scripts/backup.sh." \
  "✗ No backup under backups/ — run scripts/backup.sh first."
suite_text db_rollen_umstellen.probe_titel \
  "== Probelauf an einer Kopie von %s (Container %s, eigenes Volume) ==" \
  "== Test run on a copy of %s (container %s, its own volume) =="
suite_text db_rollen_umstellen.probe_rollen_anlegen \
  "== Rollen anlegen (vor dem Einspielen) ==" \
  "== Create the roles (before the restore) =="
suite_text db_rollen_umstellen.probe_einspielen \
  "== Sicherung einspielen ==" \
  "== Restore the backup =="
suite_text db_rollen_umstellen.probe_rollen_anwenden \
  "== Rollen anwenden ==" \
  "== Apply the roles =="
suite_text db_rollen_umstellen.probe_pruefen \
  "== Prüfen: als jede Rolle das Erlaubte und das Verbotene ==" \
  "== Check: what each role may and may not do =="
suite_text db_rollen_umstellen.probe_bestanden \
  "== Probelauf bestanden — die Instanz ist unverändert. Echt: scripts/db-rollen-umstellen.sh ==" \
  "== Test run passed — the instance is unchanged. For real: scripts/db-rollen-umstellen.sh =="
suite_text db_rollen_umstellen.probe_gescheitert \
  "✗ Probelauf gescheitert — nichts an der Instanz geändert." \
  "✗ Test run failed — nothing on the instance was changed."
suite_text db_rollen_umstellen.db_laeuft_nicht \
  "✗ DB-Container läuft nicht." \
  "✗ The database container is not running."
suite_text db_rollen_umstellen.hinweis \
  "Stellt die laufende Instanz auf getrennte Datenbank-Rollen um (Sicherung vorher).\nEmpfohlen vorher: scripts/db-rollen-umstellen.sh --probelauf" \
  "Switches the running instance to separate database roles (with a backup first).\nRecommended first: scripts/db-rollen-umstellen.sh --probelauf"
suite_text db_rollen_umstellen.frage \
  "Fortfahren? Tippe '%s':" \
  "Continue? Type '%s':"
suite_text db_rollen_umstellen.wort \
  "umstellen" \
  "switch"
suite_text db_rollen_umstellen.abgebrochen \
  "Abgebrochen." \
  "Canceled."
suite_text db_rollen_umstellen.schritt_sicherung \
  "== 1/5 Sicherung ==" \
  "== 1/5 Backup =="
suite_text db_rollen_umstellen.schritt_anwenden \
  "== 2/5 Rollen anwenden (eine Transaktion) ==" \
  "== 2/5 Apply the roles (one transaction) =="
suite_text db_rollen_umstellen.schritt_pruefen \
  "== 3/5 Prüfen ==" \
  "== 3/5 Check =="
suite_text db_rollen_umstellen.pruefung_gescheitert \
  "✗ Prüfung gescheitert — .env unverändert, Dienste laufen weiter als %s." \
  "✗ Check failed — .env unchanged, the services keep running as %s."
suite_text db_rollen_umstellen.schritt_env \
  "== 4/5 .env ergänzen (Kopie: %s) ==" \
  "== 4/5 Extend the .env (copy: %s) =="
suite_text db_rollen_umstellen.env_kommentar \
  "# ── Getrennte Datenbank-Rollen (scripts/db-rollen-umstellen.sh, %s) ──" \
  "# ── Separate database roles (scripts/db-rollen-umstellen.sh, %s) ──"
suite_text db_rollen_umstellen.schritt_starten \
  "== 5/5 Dienste mit den neuen Anmeldungen starten ==" \
  "== 5/5 Start the services with the new logins =="
suite_text db_rollen_umstellen.zurueck \
  "✗ %s — die alte .env kommt zurück, die Dienste melden sich wieder als %s an." \
  "✗ %s — the old .env comes back, the services sign in as %s again."
suite_text db_rollen_umstellen.grund_migration \
  "Migrationsdienste starten nicht" \
  "The migration services do not start"
suite_text db_rollen_umstellen.grund_backends \
  "Backends starten nicht" \
  "The backends do not start"
suite_text db_rollen_umstellen.grund_nicht_gesund \
  "Apps wurde nicht gesund" \
  "Apps did not become healthy"
suite_text db_rollen_umstellen.rollen_je_app \
  "   Rollen je App: %s für %s Apps (erwartet %s)." \
  "   Roles per app: %s for %s apps (expected %s)."
suite_text db_rollen_umstellen.fertig \
  "== Umgestellt — die Dienste melden sich mit eigenen Rollen an. Die alte .env liegt unter %s. ==" \
  "== Switched — the services sign in with their own roles. The old .env is at %s. =="
