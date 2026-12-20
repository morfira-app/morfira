# Texts of scripts/upgrade.sh (catalog: scripts/lib/texte.sh).
# shellcheck shell=bash

suite_text upgrade.env_fehlt \
  "✗ %s fehlt — kein laufendes Bündel." \
  "✗ %s is missing — no running bundle."
suite_text upgrade.sprache_nachgetragen \
  "ℹ MORFIRA_DEFAULT_LOCALE=de in %s nachgetragen — die Instanz bleibt deutsch (ändern: Wert auf en setzen)." \
  "ℹ Added MORFIRA_DEFAULT_LOCALE=de to %s — the instance stays German (to change it, set the value to en)."
suite_text upgrade.sprache_kommentar \
  "Standardsprache der Instanz (de | en) — von upgrade.sh nachgetragen: vor der Sprachwahl war jede Instanz deutsch." \
  "Default language of the instance (de | en) — added by upgrade.sh: before the language choice every instance was German."
suite_text upgrade.bauform \
  "== Bauform: %s ==" \
  "== Compose files: %s =="
suite_text upgrade.https_aktiv \
  "   HTTPS aktiv — geprüft wird über %s" \
  "   HTTPS active — checking via %s"
suite_text upgrade.argument_unbekannt \
  "✗ Unbekanntes Argument: %s (Aufruf: scripts/upgrade.sh [--skip-backup] [--no-rollback] [--no-prune])" \
  "✗ Unknown argument: %s (usage: scripts/upgrade.sh [--skip-backup] [--no-rollback] [--no-prune])"
suite_text upgrade.cache_max_ungueltig \
  "✗ UPGRADE_CACHE_MAX='%s' ist keine Größe wie 6GB oder 500MB (0 ist nicht erlaubt;\n  wer gar nicht aufräumen will, nimmt --no-prune)." \
  "✗ UPGRADE_CACHE_MAX='%s' is not a size like 6GB or 500MB (0 is not allowed;\n  to skip the cleanup entirely, use --no-prune)."
suite_text upgrade.schritt_backup \
  "== 1/5 Backup (Rollback-Punkt für Daten) ==" \
  "== 1/5 Backup (rollback point for the data) =="
suite_text upgrade.rollback_backup \
  "   Rollback-Backup: %s" \
  "   Rollback backup: %s"
suite_text upgrade.backup_uebersprungen \
  "== 1/5 Backup übersprungen (--skip-backup) — Daten-Rollback nicht möglich ==" \
  "== 1/5 Backup skipped (--skip-backup) — no rollback of the data possible =="
suite_text upgrade.schritt_tags \
  "== 2/5 Rollback-Punkt: laufende Images als :pre-upgrade taggen ==" \
  "== 2/5 Rollback point: tag the running images as :pre-upgrade =="
suite_text upgrade.kein_container \
  "   ⚠ %s: kein Container gefunden — ohne Rollback-Tag." \
  "   ⚠ %s: no container found — no rollback tag."
suite_text upgrade.getaggt \
  "   ✓ %s → %s" \
  "   ✓ %s → %s"
suite_text upgrade.tag_fehlgeschlagen \
  "   ⚠ %s: Tagging fehlgeschlagen — ohne Rollback-Tag." \
  "   ⚠ %s: tagging failed — no rollback tag."
suite_text upgrade.version_unbekannt \
  "unbekannt" \
  "unknown"
suite_text upgrade.schritt_bauen \
  "== 3/5 Neue Images holen oder bauen (ohne Downtime) ==" \
  "== 3/5 Fetch or build new images (no downtime) =="
suite_text upgrade.build_fehlgeschlagen \
  "✗ Image-Build fehlgeschlagen — es wurde nichts getauscht, das Bündel läuft unverändert." \
  "✗ Image build failed — nothing was swapped, the bundle keeps running unchanged."
suite_text upgrade.schritt_hochfahren \
  "== 4/5 Hochfahren + Migrationen (apps-migrate und core-migrate als One-Shots) ==" \
  "== 4/5 Start up + migrations (apps-migrate and core-migrate as one-off services) =="
suite_text upgrade.proxy_neu \
  "   ✓ Proxy hat seine Konfiguration neu eingelesen." \
  "   ✓ The proxy reloaded its configuration."
suite_text upgrade.proxy_alt \
  "   ⚠ Proxy konnte seine Konfiguration nicht neu einlesen — er läuft mit der alten weiter." \
  "   ⚠ The proxy could not reload its configuration — it keeps running with the old one."
suite_text upgrade.schritt_gate \
  "== 5/5 Health-Gate + Post-Upgrade-Selbsttest ==" \
  "== 5/5 Health gate + post-upgrade self-test =="
suite_text upgrade.hochfahren_fehlgeschlagen_kurz \
  "   ✗ Hochfahren/Migration fehlgeschlagen — Gesundheit wird nicht mehr abgewartet." \
  "   ✗ Start-up/migration failed — no longer waiting for the bundle to become healthy."
suite_text upgrade.nachgang_identitaet \
  "== Nachgang: Apps→Core-Identität ==" \
  "== Follow-up: Apps→Core identity =="
suite_text upgrade.apps_nicht_neu \
  "   ⚠ apps-backend nicht neu erstellt — erst ein Neustart lässt den Schlüssel wirken." \
  "   ⚠ apps-backend not recreated — the key takes effect only after a restart."
suite_text upgrade.nachgang_meldung \
  "== Nachgang: Update-Meldung ==" \
  "== Follow-up: update report =="
suite_text upgrade.meldung_gescheitert \
  "   ⚠ Update-Meldung gescheitert — der tägliche Lauf holt sie nach." \
  "   ⚠ Update report failed — the daily run will catch up."
suite_text upgrade.nachgang_bestandteile \
  "== Nachgang: Bestandteile (Core-Verwaltung, Wissen) ==" \
  "== Follow-up: built-in parts (Core administration, Knowledge) =="
suite_text upgrade.bestandteile_ergebnis_offen \
  "Bestandteile: Ergebnis im Betriebs-Check" \
  "Built-in parts: see the operations check"
suite_text upgrade.nachgang_aufraeumen \
  "== Nachgang: Aufräumen (namenlose Abbilder, Build-Cache über %s) ==" \
  "== Follow-up: cleanup (unnamed images, build cache above %s) =="
suite_text upgrade.fertig \
  "== Upgrade fertig — Bündel ist gesund (Version: %s). %s ==" \
  "== Upgrade complete — the bundle is healthy (version: %s). %s =="
suite_text upgrade.rollen_superuser \
  "   ℹ Die Dienste melden sich noch als Superuser (%s) an. Getrennte Rollen:\n     scripts/db-rollen-umstellen.sh --probelauf   (an einer Kopie), danach ohne --probelauf." \
  "   ℹ The services still sign in as superuser (%s). Separate roles:\n     scripts/db-rollen-umstellen.sh --probelauf   (on a copy), then without --probelauf."
suite_text upgrade.sicherung_zeilenregeln_gescheitert \
  "   ⚠ Die Sicherungsrolle morfira_backup bekam BYPASSRLS nicht. Solange sie fehlt, lassen sich keine\n     Zeilenregeln einschalten (die Sicherung bräche ab). Erneut: scripts/upgrade.sh" \
  "   ⚠ The backup role morfira_backup did not get BYPASSRLS. Until it has it, no row rules can be\n     switched on (the backup would stop). Again: scripts/upgrade.sh"
suite_text upgrade.hochfahren_fehlgeschlagen \
  "⚠  Hochfahren/Migrationen fehlgeschlagen." \
  "⚠  Start-up/migrations failed."
suite_text upgrade.gate_fehlgeschlagen \
  "⚠  Health-Gate/Selbsttest fehlgeschlagen." \
  "⚠  Health gate/self-test failed."
suite_text upgrade.logs \
  "   Logs: %s" \
  "   Logs: %s"
suite_text upgrade.rollback_uebersprungen \
  "   Rollback übersprungen (--no-rollback). Manuell: scripts/restore.sh %s --yes" \
  "   Rollback skipped (--no-rollback). By hand: scripts/restore.sh %s --yes"
suite_text upgrade.juengstes \
  "backups/<jüngstes>" \
  "backups/<latest>"
suite_text upgrade.kein_rollback_punkt \
  "   ✗ Kein Rollback-Punkt vorhanden (keine pre-upgrade-Tags) — manuell wiederherstellen." \
  "   ✗ No rollback point (no pre-upgrade tags) — restore by hand."
suite_text upgrade.auto_rollback \
  "== AUTO-ROLLBACK: alte Images zurück + Daten aus dem Backup ==" \
  "== AUTO-ROLLBACK: old images back + data from the backup =="
suite_text upgrade.zurueckgetaggt \
  "   ✓ %s ← %s" \
  "   ✓ %s ← %s"
suite_text upgrade.zuruecktaggen_fehlgeschlagen \
  "   ⚠ %s: Zurück-Taggen fehlgeschlagen — dieser Dienst bleibt auf dem neuen Image." \
  "   ⚠ %s: tagging back failed — this service stays on the new image."
suite_text upgrade.alte_images_fehler \
  "   ⚠ Hochfahren der alten Images meldete einen Fehler — Logs prüfen." \
  "   ⚠ Starting the old images reported an error — check the logs."
suite_text upgrade.daten_wiederherstellen \
  "   → Daten wiederherstellen aus %s (Migrationen könnten gelaufen sein)…" \
  "   → Restoring the data from %s (migrations may have run)…"
suite_text upgrade.restore_fehlgeschlagen \
  "   ✗ Restore fehlgeschlagen. Häufigste Ursache: beschädigte Katalog-Einträge, an denen\n     bereits das DROP von pg_restore --clean scheitert. Dann die Datenbank komplett neu\n     aufbauen (die Sicherung liegt in %s):" \
  "   ✗ Restore failed. Most common cause: damaged catalog entries on which\n     the DROP of pg_restore --clean already fails. Then rebuild the database completely\n     (the backup is in %s):"
suite_text upgrade.restore_rollen \
  "     Mit getrennten Rollen danach: scripts/db-rollen-umstellen.sh --yes (zieht Eigentümer und Rechte nach)." \
  "     With separate roles, afterwards: scripts/db-rollen-umstellen.sh --yes (restores owners and permissions)."
suite_text upgrade.kein_backup_rollback \
  "   ⚠ Kein Schritt-1-Backup (--skip-backup) — nur Images zurückgedreht; DB-Schema ggf. neuer als der Code!" \
  "   ⚠ No step 1 backup (--skip-backup) — only the images were turned back; the database schema may be newer than the code!"
suite_text upgrade.rollback_erfolgreich \
  "== Rollback erfolgreich — Bündel läuft wieder auf dem alten Stand. Upgrade bitte analysieren. ==" \
  "== Rollback successful — the bundle runs on the old version again. Please analyze the upgrade. =="
suite_text upgrade.rollback_nicht_gesund \
  "✗ Rollback wurde eingespielt, aber das Bündel wurde nicht gesund — manuell eingreifen (restore.sh / Logs)." \
  "✗ The rollback was applied, but the bundle did not become healthy — intervene by hand (restore.sh / logs)."
