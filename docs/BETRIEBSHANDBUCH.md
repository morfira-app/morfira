<!-- translated from BETRIEBSHANDBUCH.de.md, sha256:b5f527293e39 -->
**English** · [Deutsch](BETRIEBSHANDBUCH.de.md)

# Operations manual

This manual leads through the operation of a Morfira instance in one go: installing, completing the first day,
backing up, updating, narrowing down faults. For each task it names the command, how you recognize success, and the
individual guide with the details. It is written for the person who looks after the machine — basic knowledge of
Linux and Docker is enough.

All commands run in the directory of the repository, as the user who may operate Docker.

## 1 What runs and where the data lives

Morfira is a bundle of containers, started with Docker Compose:

| Service | Task |
|---|---|
| `db` | PostgreSQL with all data of both halves (schemas `app` and `core`) |
| `apps-backend`, `apps-frontend` | the apps: builder, data, workflows, administration |
| `core-backend`, `core-frontend` | Morfira Core: AI models, knowledge base, agents |
| `solver` | computing service for optimization tasks (e.g. planning) |
| `tls-proxy` | HTTPS entrance (only after `enable-tls.sh`) |
| `embedder` and others | additional services that you switch on individually (`scripts/enable-*.sh`) |

What you must not lose:

| What | Where |
|---|---|
| The database | volume `pgdata` |
| Uploaded files | volumes `apps_resources` and `core_data` |
| **The `.env`** with all keys | in the directory of the repository |
| Your own certificate authority (only HTTPS without a domain name) | volume `caddy_data` |

Without the `.env` a backup can be restored, but stored credentials and keys stay unreadable. Keep a copy
separate from the machine.

The services are started with several Compose files. The basic form for operation is

```bash
docker compose -f docker-compose.morfira.yml -f docker-compose.morfira.prod.yml --env-file .env <command>
```

Every addition that is switched on brings another file along (HTTPS: `-f docker-compose.morfira.tls.yml`). Which
files your instance uses is shown by `scripts/upgrade.sh` as the “build form”; `install.sh` names the complete
command at the end. This manual writes `docker compose …` for it.

## 2 Prerequisites

- Linux with Bash ≥ 4 (Windows via WSL2; the scripts do not run on macOS)
- Docker with Compose ≥ 2.24, plus `git`, `openssl`, `curl`, `python3`
- at least 4 processor cores and 8 GB of memory; correspondingly more with a local language model
- about 20 GB of free space where Docker keeps its data (`df -h /`), and internet access when building
- the repository as a **clone**, not as a ZIP — otherwise it cannot be updated
- Docker starts when the machine boots (`systemctl is-enabled docker` answers `enabled`)

## 3 Installing

```bash
git clone https://github.com/morfira-app/morfira.git && cd morfira
./scripts/install.sh --lang en
./scripts/konto-anlegen.sh <login> --admin --superadmin
```

`install.sh` asks in turn:

| Question | Meaning |
|---|---|
| Address | The address under which people call up Morfira, e.g. `http://192.168.1.20:8081` |
| Sign-in | `konten` (local accounts, default), `oidc` or `ldap` |
| Language model | `local` (model server in the house), `openai` or `later`. For `local` it asks for the address and the name of the model — [`LOKALES-MODELL.md`](LOKALES-MODELL.md) |
| Daily limit | How many AI tokens the instance may use per day (default 10 million; `0` = measure only) |
| Embedding | What the knowledge base searches with: `local` (bundled service), `openai`, `later` |

The script creates the `.env` with random keys, fetches the signed images of the version (or builds them if the
clone does not stand on a released version), starts the bundle and waits until all services
are healthy. **“Installation complete” appears only then.** Before that it registers the language model and asks it
once whether it answers; the result is in the output.

**One installation per machine.** If `install.sh` finds data of a Morfira installation already — volumes `morfira_*`
or the container `morfira-db` —, it stops before the first question and changes nothing. A new `.env` brings new
passwords that an existing database does not know. The message names both ways: keep using the existing installation
in its folder (update with `scripts/upgrade.sh`) or remove it after a backup.

`konto-anlegen.sh` creates the first account and asks for the password without showing it. Further accounts are
created in the administration.

**Checking success:** open the address in the browser, sign in, then **Administration › Operations › Operations
check** — it states for each item what is in order and what is still missing.

## 4 The first day

In this order; each item is independent of the following ones.

1. **Switch on HTTPS** — `scripts/enable-tls.sh`. With a domain name the proxy fetches a certificate from Let's
   Encrypt; without one, a certificate authority of your own issues it, and you install its root certificate once
   on every device. Without HTTPS, passwords travel through the network in plain text. → [`HTTPS.md`](HTTPS.md)
2. **Put the `.env` in a safe place** — a copy somewhere outside the machine (password vault, encrypted medium).
3. **Email for operations alerts** — set `APPS_SMTP_*` in the `.env` (template:
   [`.env.morfira.example`](../.env.morfira.example)), recreate the bundle (`docker compose … up -d`) and enter the
   recipients in the administration under **Notifications › Recipients & alerts**. Without mail, no alert reaches
   you when the backup fails or the disk fills up. Microsoft 365: [`MAIL-OAUTH2-M365.md`](MAIL-OAUTH2-M365.md)
4. **Backup off the machine** — out of the box the daily backup lies on the same machine. Put a copy on another
   device, e.g. a NAS: [`BACKUP-SYNOLOGY.md`](BACKUP-SYNOLOGY.md)
5. **Update notice** — `scripts/enable-update-meldung.sh` sets up a daily timer; the operations check then shows
   whether Morfira and the operating system are up to date.
6. **Check language model and embedding** — if the model did not answer at installation, the output states what
   to check. Later: **Administration › AI & Knowledge › AI models › Models in Core › Test**.
7. **Look at the operations check once more** — it should now be without open items.

## 5 What runs by itself and what you should look at

By itself, without your doing:

| What | When |
|---|---|
| Backup of database and files into the volume `apps_backups`; the latest 14 stay | daily, 2 a.m. |
| Retention rules, emptying the recycle bin (30 days) | daily |
| Check of disk space, age of the backup, document intake; alert by email | every 15 minutes |
| Renewal of the certificates | by the proxy |
| Restart of the services after a crash or a reboot of the machine | immediately |

Look at regularly — five minutes once a week are enough:

- **Administration › Operations › Operations check:** all items green?
- **Backups:** is the latest one from today? Has the copy off the machine arrived?
- **AI usage:** how close is the day to the limit?
- **Disk space:** `df -h /` — with less than 10 GB free an update gets tight.

Once a quarter: **rehearse a restore** (section 6). A backup that has never been restored is an assumption.

## 6 Backing up and restoring

```bash
scripts/backup.sh                                   # backup now, into backups/morfira-<timestamp>/
scripts/restore.sh backups/morfira-<timestamp>      # restore — overwrites today's state
```

`backup.sh` backs up the database, the files and the `.env`; the backup made by the software (daily, 2 a.m.) does
not contain the `.env`. `restore.sh` asks for confirmation, stops the services, restores everything and waits
until they are healthy again.

**On a new machine:** clone the repository, put `env.backup` from the backup in place as `.env`, start the
database (`docker compose … up -d db`), then `scripts/restore.sh`.

**Only one table or single records back:** deleted records stay in the app's recycle bin for 30 days. A whole
table is fetched by **Administration › Data › Database › table › “From backup …”** from a backup made by the
software.

**Rehearsing a restore:** on a second machine or a virtual machine as under “on a new machine”, then sign in and
open records and file attachments at random.

→ Details, encryption, retention: [`BACKUP-UPGRADE.md`](BACKUP-UPGRADE.md)

## 7 Updating

```bash
git pull
scripts/upgrade.sh
```

`upgrade.sh` backs up first, fetches or builds the new images, starts them and checks whether all services are healthy. The
database is brought to the new state by itself in the process. **If the bundle does not become healthy, the script
returns to the old state by itself** (old images, backup from before the update) and ends with an error; the
instance then keeps running as before. After a successful update it clears out old images and build cache.

Before the update: `df -h /` — the build needs space. During the update the instance is unreachable for a few
minutes; running workflows are aborted and are afterwards listed with the reason in the run overview.

→ [`BACKUP-UPGRADE.md`](BACKUP-UPGRADE.md#upgrade-low-downtime-with-a-built-in-return-path)

## 8 Changing settings

All settings of the bundle are in the `.env`. After a change, recreate the affected services:

```bash
docker compose … up -d
```

| What | Variable |
|---|---|
| Language and region of the instance | `MORFIRA_DEFAULT_LOCALE`, `MORFIRA_REGION`, `MORFIRA_CURRENCY` |
| Daily limit of AI tokens | `APPS_AI_DAILY_TOKEN_LIMIT` — applies until someone changes the rule in the administration |
| Sign-in | `APPS_AUTH_PROVIDER`, for OIDC `OIDC_*` |
| Email delivery | `APPS_SMTP_*` |
| How many backups of `backup.sh` stay | `BACKUP_KEEP` |
| Fetch the images or build them yourself | `MORFIRA_IMAGES` (`auto`, `pull`, `build`) — [`BACKUP-UPGRADE.md`](BACKUP-UPGRADE.md#fetching-images-instead-of-building-them-apps-adr-0614) |
| Proxy for outgoing connections | `scripts/enable-proxy.sh` |

Not in the `.env` but in the Administration, under the instance settings, is the **limit for signing out after
inactivity** (default 60 minutes, 0 = off). Every person with a local account sets up a **second factor** themselves
under “My account”; if they have lost the phone, an administrator resets it in the account administration.

What people set in the interface — accounts, permissions, models, quota rules, retention — is in the database and
part of every backup.

**Rotating keys** (after a change of staff or a suspicion): [`SECRETS-ROTATION.md`](SECRETS-ROTATION.md). Back up
first.

## 9 When something does not work

Always first:

```bash
docker compose … ps                               # which services run, which are “unhealthy”?
docker compose … logs --tail 100 apps-backend     # or core-backend, db, tls-proxy
scripts/post-upgrade-smoke.sh                     # self-test of both halves: “N/N passed”
df -h /                                           # is the disk full?
```

| Sign | Likely cause | What to do |
|---|---|---|
| The page does not load | Services are not running, or the address is wrong | `docker compose … ps`; `docker compose … up -d`. After `enable-tls.sh` only the HTTPS address applies |
| The page loads, sign-in fails for everyone | `APPS_CORS_ORIGIN` does not match the address called up | correct the value in the `.env`, `docker compose … up -d` |
| Admin password forgotten | — | create another account with `scripts/konto-anlegen.sh <new-login> --admin --superadmin` and reset the old one in the administration |
| “Root certificate changed”, all devices warn | The volume `caddy_data` was lost | `scripts/restore-ca.sh` — [`BACKUP-UPGRADE.md`](BACKUP-UPGRADE.md#restore-destructive) |
| AI does not answer | Model server unreachable, model not loaded or key rejected | **AI models › Models in Core › Test** names the reason — [`LOKALES-MODELL.md`](LOKALES-MODELL.md) |
| “AI quota used up” | The daily limit is reached | it continues tomorrow; raise it under **Operations › AI usage** |
| The knowledge base finds nothing fitting | The test embedder is active (it only counts letters) | `scripts/enable-embedder.sh` |
| A service keeps restarting | Error at startup — it is in the log | `docker compose … logs --tail 100 <service>` |
| The disk is full | Images and build cache, backups | `docker system df`; `docker builder prune`; lower `BACKUP_KEEP`. **Never** `docker volume prune` or `docker system prune --volumes` — that is where the data lives |
| The update failed | — | The instance runs on the old state. The output of `upgrade.sh` names the reason; start again after the correction |
| The machine was rebooted, Morfira is not there | Docker does not start at boot | `sudo systemctl enable --now docker`, then `docker compose … up -d` |

None of this helps: take a backup (`scripts/backup.sh`) before you intervene further — and put the output of the
four commands above next to the error message.

## 10 Moving and decommissioning

**Moving to another machine:** on the old one `scripts/backup.sh`, copy the backup folder to the new one, restore
there as in section 6 “on a new machine”. If the address changes, adjust `APPS_CORS_ORIGIN` afterwards (with
HTTPS: run `scripts/enable-tls.sh` again).

**Decommissioning:** take a last backup and keep it separately, then

```bash
docker compose … down        # stop the services, data stays
docker compose … down -v     # remove the services and ALL data — cannot be undone
```

Personal data is also in the backups: delete them too when the instance ends for good.

## 11 The commands at a glance

| Task | Command |
|---|---|
| Install | `scripts/install.sh --lang en` |
| First account, another admin account | `scripts/konto-anlegen.sh <login> --admin --superadmin` |
| Switch on HTTPS | `scripts/enable-tls.sh` |
| Back up | `scripts/backup.sh` |
| Restore | `scripts/restore.sh backups/morfira-<timestamp>` |
| Update | `git pull && scripts/upgrade.sh` |
| Reconnect Core (after rotating keys) | `scripts/core-einrichten.sh` |
| Switch on the embedding service | `scripts/enable-embedder.sh` |
| Update notice | `scripts/enable-update-meldung.sh` |
| Self-test | `scripts/post-upgrade-smoke.sh` |
| State of the services | `docker compose … ps` |
| Log of a service | `docker compose … logs --tail 100 <service>` |
