<!-- translated from BACKUP-SYNOLOGY.de.md, sha256:a854676cb817 -->
**English** · [Deutsch](BACKUP-SYNOLOGY.de.md)

# Morfira — off-site database copy (example: Synology NAS)

> Example setup for the host on which the bundle runs. Backs up the **database**
> (`DB_NAME`, default `morfira`, schemas `app` + `core`) via a nightly `pg_dump` to a
> network share — here using a Synology NAS as the example; any other NAS with NFS or SMB works
> just the same. Script: `scripts/backup-db-synology.sh`.
> Distinction: the bundle backup of the Compose stack (DB + resources + `.env`) is done by
> `scripts/backup.sh`, see `BACKUP-UPGRADE.md`.

## Concept
- **Logical dump** (`pg_dump -Fc`, custom format, compressed) instead of a volume copy:
  version-safe, restorable into any PG 16+/pgvector instance, individual schemas/tables can be restored.
- Runs via `docker exec` + local socket → **no password** needed.
- **Container:** the one running container of the Compose service `db` (today `morfira-db`); if
  several are running, the script aborts instead of guessing — then set `DB_CONTAINER`. Hard-wired to
  an old container name, the backup ran into nothing for almost three months after a rename.
- **Target:** a mounted network drive (via NFS/SMB), here `/mnt/synology-backup/morfira` — not the
  host's disk. Always set the target explicitly via `BACKUP_DIR`.
- **Rotation:** dumps older than `RETENTION_DAYS` (default 14) are deleted — but the `KEEP_MIN`
  newest (default 7) always stay. Otherwise the first successful run after a long
  gap takes all older backups with it.
- **Schedule:** systemd user timer, e.g. daily at 03:00 (with linger it runs without a login).
- **Integrity check:** after every dump, `pg_restore --list` (is the table of contents readable?).

## Setup

The addresses below are examples: `192.0.2.20` stands for the NAS, `192.0.2.10` for the host with
the bundle. Substitute your own addresses.

### 1) Prepare the NAS
- Create a shared folder, e.g. `backup` (on a Synology → `/volume1/backup`).
- **NFS (recommended):** Control Panel → File Services → enable NFS; for the folder, under
  “NFS Permissions”, allow the host's address (`192.0.2.10`) with rw. Set “Squash”/user mapping
  so that writing is allowed.
- *or* **SMB:** a user with access to the folder.
- *Bonus:* If the folder is on a **Btrfs** volume, additionally enable the NAS's snapshots/replication
  → a second backup layer, independent of the host.

### 2) Mount the share on the host (once, root) — NFS
```bash
# Install the NFS client (Debian/Ubuntu)
sudo apt update && sudo apt install -y nfs-common

sudo mkdir -p /mnt/synology-backup
echo '192.0.2.20:/volume1/backup  /mnt/synology-backup  nfs  rw,soft,_netdev,nofail,noatime  0 0' | sudo tee -a /etc/fstab
sudo mount /mnt/synology-backup

# Write test
touch /mnt/synology-backup/.t && rm /mnt/synology-backup/.t && echo "Schreibzugriff OK"
```

### 3) Set up the timer (no root)
The units are not in the repo — they name the path of your own checkout. Example
(`<suite>` = path to the repo):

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
loginctl enable-linger "$USER"                          # timer also runs without a login
systemctl --user daemon-reload
systemctl --user enable --now morfira-db-backup.timer
systemctl --user list-timers morfira-db-backup.timer   # check the next run
```

If you move or rename the script, update the `.service` in the same step.

## Usage
```bash
# Immediate backup (e.g. before an update), from within the repo
scripts/backup-db-synology.sh
# or via systemd:
systemctl --user start morfira-db-backup.service
journalctl --user -u morfira-db-backup -f             # backup log
ls -lh /mnt/synology-backup/morfira/                  # existing dumps
```
Target/retention can be overridden via env (can also be stored in the `.service`):
`BACKUP_DIR=/path RETENTION_DAYS=30 scripts/backup-db-synology.sh`

### Feedback to Morfira (Apps ADR 0377)
Every run reports its result to the product: as `meldungen/sicherung-extern.json` in the
backup volume of the Apps backend (`docker exec -i <apps-backend> …`, as the runtime user, without
root). The **operations check** (Administration › Instance › Operations) uses it to show “Off-site copy” — and
raises an alarm (`backup-extern`) if a run fails or does not report for longer than the backup threshold
(default 50 h). Without a running `apps-backend`, the script still backs up and only says
that nothing was reported; `MELDEN=0` switches the feedback off, `APPS_CONTAINER=<name>` names
the container explicitly.

## Restore

**Into the running DB (replace objects):** first stop the services that write
(`docker compose … stop apps-backend core-backend`), then start them again afterwards.
```bash
docker exec -i morfira-db pg_restore -U morfira -d morfira --clean --if-exists \
  < /mnt/synology-backup/morfira/morfira-YYYYMMDD-HHMMSS.dump
```

**Into a fresh/empty DB** (e.g. volume lost): set up the bundle again (`README.md`),
then run the same `pg_restore` command — the dump contains `CREATE SCHEMA app/core` and the necessary
`CREATE EXTENSION` (vector, pg_trgm). Afterwards check the migration state (`pnpm db:status` in `morfira-apps`).


## Test the restore (recommended, regularly)
```bash
docker exec -i morfira-db psql -U morfira -c 'CREATE DATABASE restore_test;'
docker exec -i morfira-db pg_restore -U morfira -d restore_test < /mnt/synology-backup/morfira/<dump>
docker exec -i morfira-db psql -U morfira -d restore_test -c 'SELECT count(*) FROM app.application;'
docker exec -i morfira-db psql -U morfira -c 'DROP DATABASE restore_test;'
```

## Notes / scope
- What is backed up is the **DB**. Uploaded **file resources** (application_resource bytes) and
  Core's note attachments live in their own volumes; `scripts/backup.sh` backs those up as well
  (`BACKUP-UPGRADE.md`). If you want them off-site too, additionally place its backup folder
  on the NAS.
- A plain dump ≠ point-in-time. PITR would need WAL archiving — for most small
  instances the daily dump is adequate.
