# Texts of scripts/backup.sh (catalog: scripts/lib/texte.sh).
# shellcheck shell=bash

suite_text backup.env_fehlt \
  "✗ %s fehlt — kein laufendes Bündel zu sichern." \
  "✗ %s is missing — no running bundle to back up."
suite_text backup.keep_ungueltig \
  "✗ BACKUP_KEEP muss eine Zahl sein (0 = alle behalten), ist: '%s'." \
  "✗ BACKUP_KEEP must be a number (0 = keep all), is: '%s'."
suite_text backup.gpg_fehlt \
  "✗ BACKUP_GPG_RECIPIENT ist gesetzt, aber gpg fehlt." \
  "✗ BACKUP_GPG_RECIPIENT is set, but gpg is missing."
suite_text backup.gpg_schluessel_fehlt \
  "✗ Kein öffentlicher gpg-Schlüssel für '%s' — erst importieren (gpg --import)." \
  "✗ No public gpg key for '%s' — import it first (gpg --import)."
suite_text backup.db_laeuft_nicht \
  "✗ DB-Container läuft nicht — Stack zuerst starten (docker compose … up -d)." \
  "✗ The database container is not running — start the stack first (docker compose … up -d)."
suite_text backup.titel \
  "== Backup nach %s ==" \
  "== Backup to %s =="
suite_text backup.datenbank \
  "  → Datenbank (%s)…" \
  "  → Database (%s)…"
suite_text backup.ressourcen \
  "  → Ressourcen (apps_resources)…" \
  "  → Resources (apps_resources)…"
suite_text backup.ressourcen_leer \
  "    (keine Ressourcen vorhanden — übersprungen)" \
  "    (no resources — skipped)"
suite_text backup.ressourcen_uebersprungen \
  "  → Ressourcen übersprungen (apps-backend läuft nicht)." \
  "  → Resources skipped (apps-backend is not running)."
suite_text backup.core_dateien \
  "  → Cores Dateien (core_data)…" \
  "  → Core's files (core_data)…"
suite_text backup.core_dateien_leer \
  "    (noch keine Anhänge/Spiegel — übersprungen)" \
  "    (no attachments/mirror yet — skipped)"
suite_text backup.core_dateien_uebersprungen \
  "  → Cores Dateien übersprungen (core-backend läuft nicht)." \
  "  → Core's files skipped (core-backend is not running)."
suite_text backup.env_verschluesselt \
  "  → .env (Secrets, verschlüsselt für %s)…" \
  "  → .env (secrets, encrypted for %s)…"
suite_text backup.env \
  "  → .env (Secrets)…" \
  "  → .env (secrets)…"
suite_text backup.ca_verschluesselt \
  "  → Zertifizierungsstelle des HTTPS-Proxys (verschlüsselt für %s)…" \
  "  → Certificate authority of the HTTPS proxy (encrypted for %s)…"
suite_text backup.ca_keine \
  "    (keine eigene Zertifizierungsstelle gefunden — übersprungen)" \
  "    (no own certificate authority found — skipped)"
suite_text backup.ca_nicht_gesichert \
  "  → Zertifizierungsstelle des HTTPS-Proxys NICHT gesichert: Ihr privater Schlüssel kommt nur\n    verschlüsselt in eine Sicherung (BACKUP_GPG_RECIPIENT setzen). Geht das Volume caddy_data\n    verloren, müssen alle Geräte das Wurzelzertifikat neu installieren." \
  "  → Certificate authority of the HTTPS proxy NOT backed up: its private key goes into a backup\n    only encrypted (set BACKUP_GPG_RECIPIENT). If the volume caddy_data is lost,\n    every device has to install the root certificate again."
suite_text backup.manifest_titel \
  "Morfira Backup" \
  "Morfira backup"
suite_text backup.manifest_erstellt \
  "erstellt:   %s" \
  "created:    %s"
suite_text backup.manifest_db \
  "db:         %s (Schemas app + core)" \
  "db:         %s (schemas app + core)"
suite_text backup.manifest_env \
  "env:        env.backup.gpg (gpg, Empfänger %s)" \
  "env:        env.backup.gpg (gpg, recipient %s)"
suite_text backup.manifest_ca \
  "tls-ca:     tls_ca.tgz.gpg (gpg, zurück mit scripts/restore-ca.sh)" \
  "tls-ca:     tls_ca.tgz.gpg (gpg, restore with scripts/restore-ca.sh)"
suite_text backup.manifest_images \
  "Laufende Images:" \
  "Running images:"
suite_text backup.fertig \
  "== Backup fertig (%s): %s ==" \
  "== Backup complete (%s): %s =="
suite_text backup.aufbewahrung_entfernt \
  "   Aufbewahrung (%s): %s entfernt" \
  "   Retention (%s): %s removed"
suite_text backup.aufbewahrung_fehler \
  "   ⚠ Aufbewahrung: %s ließ sich nicht entfernen — Rechte prüfen." \
  "   ⚠ Retention: %s could not be removed — check the permissions."
suite_text backup.wiederherstellen \
  "   Wiederherstellen: scripts/restore.sh %s" \
  "   Restore: scripts/restore.sh %s"
