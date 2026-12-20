[English](BACKUP-SYNOLOGY.md) · **Deutsch**

# Morfira — Datenbank-Kopie außer Haus (Beispiel: Synology-NAS)

> Beispiel-Einrichtung für den Host, auf dem das Bündel läuft. Sichert die **Datenbank**
> (`DB_NAME`, Vorgabe `morfira`, Schemas `app` + `core`) per nächtlichem `pg_dump` auf eine
> Netzwerkfreigabe — hier am Beispiel eines Synology-NAS; jedes andere NAS mit NFS oder SMB geht
> genauso. Skript: `scripts/backup-db-synology.sh`.
> Abgrenzung: das Bündel-Backup des Compose-Stacks (DB + Ressourcen + `.env`) macht
> `scripts/backup.sh`, siehe `BACKUP-UPGRADE.de.md`.

## Konzept
- **Logischer Dump** (`pg_dump -Fc`, custom-format, komprimiert) statt Volume-Kopie:
  versionssicher, restore-bar in jede PG-16+/pgvector-Instanz, einzelne Schemas/Tabellen wiederherstellbar.
- Läuft über `docker exec` + lokalen Socket → **kein Passwort** nötig.
- **Container:** der eine laufende Container des Compose-Dienstes `db` (heute `morfira-db`); laufen
  mehrere, bricht das Skript ab, statt zu raten — dann `DB_CONTAINER` setzen. Fest verdrahtet auf
  einen alten Containernamen lief das Backup nach einer Umbenennung fast drei Monate lang ins Leere.
- **Ziel:** ein eingehängtes Netzlaufwerk (per NFS/SMB), hier `/mnt/synology-backup/morfira` — nicht die
  Platte des Hosts. Das Ziel immer ausdrücklich über `BACKUP_DIR` setzen.
- **Rotation:** Dumps älter als `RETENTION_DAYS` (Default 14) werden gelöscht — die `KEEP_MIN`
  neuesten (Default 7) bleiben aber immer. Sonst nimmt der erste gelungene Lauf nach einer langen
  Lücke alle älteren Sicherungen mit.
- **Zeitplan:** systemd-User-Timer, z. B. täglich 03:00 (mit Linger läuft er ohne Anmeldung).
- **Integritätscheck:** nach jedem Dump `pg_restore --list` (Inhaltsverzeichnis lesbar?).

## Einrichtung

Die Adressen unten sind Beispiele: `192.0.2.20` steht für das NAS, `192.0.2.10` für den Host mit
dem Bündel. Die eigenen Adressen einsetzen.

### 1) NAS vorbereiten
- Freigegebenen Ordner anlegen, z. B. `backup` (auf einer Synology → `/volume1/backup`).
- **NFS (empfohlen):** Systemsteuerung → Dateidienste → NFS aktivieren; beim Ordner unter
  „NFS-Berechtigungen" die Adresse des Hosts (`192.0.2.10`) mit rw zulassen. „Squash"/Benutzerzuordnung
  so setzen, dass Schreiben erlaubt ist.
- *oder* **SMB:** Benutzer mit Zugriff auf den Ordner.
- *Bonus:* Liegt der Ordner auf einem **Btrfs**-Volume, zusätzlich Snapshots/Replikation des NAS
  aktivieren → zweite, vom Host unabhängige Sicherungsebene.

### 2) Freigabe auf dem Host einhängen (einmalig, root) — NFS
```bash
# NFS-Client installieren (Debian/Ubuntu)
sudo apt update && sudo apt install -y nfs-common

sudo mkdir -p /mnt/synology-backup
echo '192.0.2.20:/volume1/backup  /mnt/synology-backup  nfs  rw,soft,_netdev,nofail,noatime  0 0' | sudo tee -a /etc/fstab
sudo mount /mnt/synology-backup

# Schreibtest
touch /mnt/synology-backup/.t && rm /mnt/synology-backup/.t && echo "Schreibzugriff OK"
```

### 3) Timer einrichten (kein root)
Die Units liegen nicht im Repo — sie nennen den Pfad des eigenen Checkouts. Beispiel
(`<suite>` = Pfad zum Repo):

```ini
# ~/.config/systemd/user/morfira-db-backup.service
[Unit]
Description=Morfira: Datenbank-Dump auf das NAS

[Service]
Type=oneshot
ExecStart=<suite>/scripts/backup-db-synology.sh
Environment=BACKUP_DIR=/mnt/synology-backup/morfira RETENTION_DAYS=14

# ~/.config/systemd/user/morfira-db-backup.timer
[Unit]
Description=Morfira: Datenbank-Dump nächtlich

[Timer]
OnCalendar=*-*-* 03:00:00
Persistent=true

[Install]
WantedBy=timers.target
```

```bash
loginctl enable-linger "$USER"                          # Timer läuft auch ohne Anmeldung
systemctl --user daemon-reload
systemctl --user enable --now morfira-db-backup.timer
systemctl --user list-timers morfira-db-backup.timer   # nächste Ausführung prüfen
```

Wer das Skript verschiebt oder umbenennt, zieht die `.service` im selben Schritt nach.

## Bedienung
```bash
# Sofort-Backup (z. B. vor einem Update), aus dem Repo heraus
scripts/backup-db-synology.sh
# oder über systemd:
systemctl --user start morfira-db-backup.service
journalctl --user -u morfira-db-backup -f             # Backup-Log
ls -lh /mnt/synology-backup/morfira/                  # vorhandene Dumps
```
Ziel/Aufbewahrung überschreibbar via Env (auch in der `.service` hinterlegbar):
`BACKUP_DIR=/pfad RETENTION_DAYS=30 scripts/backup-db-synology.sh`

### Rückmeldung an Morfira (Apps ADR 0377)
Jeder Lauf meldet sein Ergebnis an das Produkt: als `meldungen/sicherung-extern.json` im
Sicherungs-Volume des Apps-Backends (`docker exec -i <apps-backend> …`, als Laufzeitnutzer, ohne
root). Der **Betriebs-Check** (Verwaltung › Instanz › Betrieb) zeigt damit „Kopie außer Haus“ — und
alarmiert (`backup-extern`), wenn ein Lauf scheitert oder sich länger als die Backup-Schwelle
(Vorgabe 50 h) nicht meldet. Ohne laufenden `apps-backend` sichert das Skript trotzdem und sagt nur,
dass nichts gemeldet wurde; `MELDEN=0` schaltet die Rückmeldung ab, `APPS_CONTAINER=<name>` nennt
den Container ausdrücklich.

## Restore

**In die laufende DB (Objekte ersetzen):** vorher die Dienste anhalten, die schreiben
(`docker compose … stop apps-backend core-backend`), danach wieder starten.
```bash
docker exec -i morfira-db pg_restore -U morfira -d morfira --clean --if-exists \
  < /mnt/synology-backup/morfira/morfira-YYYYMMDD-HHMMSS.dump
```

**In eine frische/leere DB** (z. B. Volume verloren): das Bündel neu aufsetzen (`README.de.md`),
dann denselben `pg_restore`-Befehl — der Dump enthält `CREATE SCHEMA app/core` und die nötigen
`CREATE EXTENSION` (vector, pg_trgm). Danach Migrationsstand prüfen (`pnpm db:status` in `morfira-apps`).


## Wiederherstellung testen (empfohlen, regelmäßig)
```bash
docker exec -i morfira-db psql -U morfira -c 'CREATE DATABASE restore_test;'
docker exec -i morfira-db pg_restore -U morfira -d restore_test < /mnt/synology-backup/morfira/<dump>
docker exec -i morfira-db psql -U morfira -d restore_test -c 'SELECT count(*) FROM app.application;'
docker exec -i morfira-db psql -U morfira -c 'DROP DATABASE restore_test;'
```

## Hinweise / Scope
- Gesichert wird die **DB**. Hochgeladene **Datei-Ressourcen** (application_resource-Bytes) und
  Cores Notiz-Anhänge liegen in eigenen Volumes; die sichert `scripts/backup.sh` mit
  (`BACKUP-UPGRADE.de.md`). Wer sie ebenfalls außer Haus haben will, legt dessen Sicherungsordner
  zusätzlich auf das NAS.
- Reiner Dump ≠ Point-in-time. Für PITR bräuchte es WAL-Archivierung — für die meisten kleinen
  Instanzen ist der tägliche Dump angemessen.
