[English](BACKUP-UPGRADE.md) · **Deutsch**

# Betrieb: Backup, Restore & Upgrade (On-Prem)

> On-Prem heißt: jemand betreibt das Bündel. Diese drei Skripte decken den Pflicht-Lebenszyklus ab
> (ROADMAP Block 3). Alle arbeiten gegen den laufenden Compose-Stack (`docker-compose.morfira.yml`)
> und brauchen die `.env` (von [`scripts/bootstrap.sh`](../scripts/bootstrap.sh) erzeugt).

## Was gesichert wird

Ein Mandant = **eine** PostgreSQL-DB (Schemas `app` + `core`) **plus** drei Dinge daneben, die kein
DB-Dump erfasst:

| Bestandteil | Wo | Im Backup |
|---|---|---|
| Konfiguration **und** Daten beider Hälften | DB `morfira`, Schemas `app`+`core` | `db.dump` (`pg_dump -Fc`) |
| Apps-Uploads/Ressourcen (Bytes auf Disk, kein DB-Cascade) | Volume `apps_resources` | `apps_resources.tgz` |
| **Cores Dateien: Notiz-Anhänge und der optionale Vault-Spiegel** | Volume `core_data` (`/app/data`) | `core_data.tgz` |
| Gewichte des Einbettungs-Dienstes | Volume `embedder_models` (`/data`) | **nicht im Backup** — reproduzierbar, der Dienst lädt sie bei Bedarf neu |
| Secrets (sonst sind verschlüsselte App-/Core-Geheimnisse **nicht entschlüsselbar**) | `.env` | `env.backup` |
| **Zertifizierungsstelle des HTTPS-Proxys** (nur ohne Domainnamen, Apps ADR 0586) | Volume `caddy_data` (`/data/caddy/pki`) | `tls_ca.tgz.gpg` — **nur mit `BACKUP_GPG_RECIPIENT`, nur verschlüsselt**, sonst gar nicht |

> ⚠️ **Metadaten und Bytes gehören zusammen.** Von einem Notiz-Anhang hält die Datenbank nur den
> Datensatz (Dateiname, MIME, Größe); die Bytes liegen in `core_data`. Käme nur der Dump zurück,
> stünde jede Notiz wieder da — und jedes eingebettete `![[bild.png]]` wäre ein 404. Dasselbe gilt
> für den Vault-Spiegel, falls er eingeschaltet ist. Beide Verzeichnisse liegen deshalb auf einem
> **benannten Volume**; ohne das überlebten sie schon das nächste `up --build` nicht. Wächter:
> [`scripts/check-compose-persistence.sh`](../scripts/check-compose-persistence.sh) (Root-CI, Job
> `bundle`).

> ⚠️ **Die eigene CA ist ein Generalschlüssel.** Ihr Wurzelzertifikat ist auf jedem Gerät
> installiert. Geht `caddy_data` verloren, erzeugt Caddy still eine neue CA, und alle Geräte sind
> ausgesperrt (der Betriebs-Check meldet „Wurzelzertifikat gewechselt“, Apps ADR 0584). Ihr privater
> Schlüssel stellt aber Zertifikate für **jede** Adresse aus, denen diese Geräte vertrauen. Darum
> sichert `backup.sh` sie nur verschlüsselt: Der Datenstrom geht aus dem Container direkt in `gpg`,
> der Schlüssel liegt nie im Klartext auf der Platte. Ohne `BACKUP_GPG_RECIPIENT` sagt das Skript,
> dass die CA nicht gesichert ist. Zurück mit `scripts/restore-ca.sh` (siehe Restore).

> ⚠️ Ohne die `.env` (Fernet-`CORE_ENCRYPTION_KEY`, Apps-`SECRETS_KEY`) lässt sich ein DB-Restore
> zwar einspielen, aber gespeicherte API-Keys/Secrets bleiben unlesbar. **Backup-Verzeichnisse
> enthalten Secrets** — wie die `.env` behandeln (nicht committen; `backups/` ist in `.gitignore`).

## Backup

```bash
scripts/backup.sh
```

Schreibt `backups/morfira-<zeitstempel>/` mit `db.dump`, `apps_resources.tgz`, `core_data.tgz`, `env.backup` und einem
`MANIFEST.txt` (Zeitpunkt + laufende Image-Stände). Für regelmäßige Backups per Cron einhängen:

### Schutz und Aufbewahrung

Eine Sicherung ist so viel wert wie die Instanz selbst: die ganze Datenbank und, in `env.backup`,
jeder Schlüssel. Bis 2026-09-24 lag sie mit `664`/`644` im Repo-Baum, die Archive gehörten `root`,
und der Ordner wuchs ohne Grenze (auf einer Produktiv-Instanz 164 Sicherungen). Seitdem gilt:

| Was | Wie |
|---|---|
| **Rechte** | `backup.sh` läuft mit `umask 077`: jede Datei `600`, jeder Ordner `700`, auch `backups/` selbst — damit sind auch ältere, breiter lesbare Sicherungen darin abgeschlossen, ohne dass das Skript sie anfasst. |
| **Besitz** | Die Archive entstehen auf dem Host (Datenstrom aus dem Container), nicht im Container als `root`. Sie gehören dem Betreiber; `restore.sh` reicht sie ebenfalls als Datenstrom zurück. |
| **Aufbewahrung** | Die jüngsten `BACKUP_KEEP` Sicherungen bleiben (Vorgabe **14**, `0` = alle behalten; in der `.env` oder als Umgebungsvariable). Gelöscht wird erst **nach** einer vollständigen neuen Sicherung und nur, was `morfira-JJJJMMTT-HHMMSS` heißt — ein umbenannter Ordner (etwa `morfira-vor-migration`) bleibt stehen. Die eben geschriebene zählt immer mit, der Rollback-Punkt von `upgrade.sh` geht also nie verloren. Ein ungültiger Wert bricht **vor** dem Sichern ab. |
| **Verschlüsselung (optional)** | `BACKUP_GPG_RECIPIENT=<schlüssel-id oder e-mail>` legt die `.env` nur verschlüsselt ab (`env.backup.gpg`, `gpg --decrypt` zum Zurückholen). Der öffentliche Schlüssel muss im gpg-Schlüsselbund des Betreibers liegen, sonst bricht das Skript vor dem Sichern ab. **Bewusst nur die `.env`:** Dump und Archive braucht der Auto-Rollback von `upgrade.sh` ohne menschliches Zutun, und die Geheimnisse **in** der Datenbank sind mit Schlüsseln aus der `.env` verschlüsselt — ohne sie sind sie wertlos. Wer die ganze Sicherung außer Haus gibt, verschlüsselt die Kopie dort. |

> **Beim ersten Lauf nach dem Update** räumt `backup.sh` (auch der aus `upgrade.sh`) alles bis auf
> die jüngsten 14 weg. Wer ältere Stände behalten will, setzt vorher `BACKUP_KEEP` höher oder
> verschiebt sie. Wächter: [`scripts/__tests__/backup.test.sh`](../scripts/__tests__/backup.test.sh)
> (Root-CI, Job `bundle`).

```cron
30 2 * * *  cd /pfad/zu/morfira && scripts/backup.sh >> /var/log/morfira-backup.log 2>&1
```

### Automatisch ab Werk: der Backup-Scheduler in der Software (Apps-ADR 0046)

Das Bündel sichert sich zusätzlich **selbst**: das Apps-Backend schreibt täglich (2 Uhr,
`instance_setting` `backup.runHour`) ein layout-identisches Backup nach `BACKUP_DIR` (Volume
`apps_backups`; für externe Ablage das Volume per Bind-Mount auf ein NAS legen), Rotation über
`backup.keep` (Default: 14 jüngste). Status, Backup-Alter und Protokoll: Admin → Monitoring →
Tab **Backups** (dort auch „Jetzt sichern"). `scripts/restore.sh` stellt diese Backups identisch
wieder her. **Einziger Unterschied zu `backup.sh`:** die `.env` ist nicht enthalten (liegt nicht
im Container) — sie **einmalig separat sichern**, sonst sind verschlüsselte Geheimnisse nach
einem Restore nicht entschlüsselbar. Der Host-Cron oben bleibt als Riemen-und-Hosenträger-Option
sinnvoll, ist aber nicht mehr Voraussetzung für regelmäßige Sicherungen.

## Restore (destruktiv)

```bash
# Bei Restore auf eine FRISCHE Maschine zuerst die passenden Secrets aktivieren:
cp backups/morfira-<zeitstempel>/env.backup .env
#   verschlüsselt gesichert:  gpg --decrypt backups/morfira-<zeitstempel>/env.backup.gpg > .env && chmod 600 .env
docker compose -f docker-compose.morfira.yml --env-file .env up -d db   # DB-Container hochfahren

scripts/restore.sh backups/morfira-<zeitstempel>          # fragt nach Bestätigung ('restore')
# nicht-interaktiv: scripts/restore.sh backups/morfira-<zeitstempel> --yes
```

Stoppt die schreibenden Backends, spielt DB (`pg_restore --clean --if-exists`) + Ressourcen zurück,
startet die Backends neu und wartet auf `GET /api/health`.

**Die Zertifizierungsstelle des HTTPS-Proxys** spielt `restore.sh` bewusst nicht zurück: Der
Auto-Rollback von `upgrade.sh` braucht sie nie (das Volume bleibt), und das Entschlüsseln braucht
einen Menschen. Ging `caddy_data` verloren:

```bash
scripts/restore-ca.sh backups/morfira-<zeitstempel>     # gpg fragt nach der Passphrase; Bestätigung 'ca'
```

Das Skript hält den Proxy an, spielt die CA zurück, **verwirft die ausgestellten Serverzertifikate**
(sonst legte Caddy weiter das der neuen CA vor) und startet ihn wieder. Danach vertrauen alle
Geräte der Instanz wie vorher. Belegt mit einem Wegwerf-Caddy (Spike V3, 2026-12-03): Ohne die
Sicherung entsteht eine neue CA, und die alte Wurzel wird abgewiesen. Mit ihr kommt dieselbe CA
zurück, und die alte Wurzel trägt wieder. Wächter: `scripts/__tests__/backup.test.sh`.

**Nur eine Tabelle zurück?** Dafür braucht es kein Skript: Admin → Daten → Datenbank → Tabelle →
„Aus Sicherung …“ holt sie aus einer Sicherung der Software (Volume `/data/backups`) in den Papierkorb,
vergleicht mit heute und spielt ausgewählte Zeilen zurück (Apps ADR 0240). Sicherungen von
`scripts/backup.sh` auf dem Host sieht der Container nicht.

## Getrennte Datenbank-Rollen

Jeder Dienst meldet sich mit eigener Rolle an: `app_owner`/`core_owner` migrieren, `app_rt`/`core_rt`
arbeiten mit den Daten, `app_reader` führt verfasstes SQL aus (ohne Geheimnisse, ohne `core`),
`morfira_backup` sichert. `DB_USER` (Superuser) bleibt für den ersten Start und diese Skripte. Rollen,
Eigentümer, Rechte und Suchpfade stehen in **einer** Datei: `scripts/db/rollen.sql` (idempotent).

- **Neue Installation:** `bootstrap.sh`/`install.sh` erzeugen die sechs Anmeldungen in der `.env`;
  beim ersten Start legt `scripts/db/init-rollen.sh` die Rollen an — vor den Migrationen.
- **Bestehende Installation** (ohne `APPS_DB_USER` in der `.env` melden sich alle Dienste wie bisher als
  `DB_USER` an; `upgrade.sh` weist darauf hin, stellt aber nicht selbst um):

  ```bash
  scripts/db-rollen-umstellen.sh --probelauf   # an einer Wegwerf-Kopie der jüngsten Sicherung
  scripts/db-rollen-umstellen.sh               # echt: Sicherung → Rollen → Prüfung → .env → Neustart
  ```

  Der Probelauf berührt die Instanz nicht (eigener Container, eigenes Volume, danach entfernt). Echt
  prüft das Skript vor dem Umschalten als jede Rolle das Erlaubte und das Verbotene, legt die alte
  `.env` als `.env.vor-rollen` ab und kehrt zu ihr zurück, wenn die Dienste danach nicht gesund werden.
  **Rückweg von Hand:** `.env.vor-rollen` zurückkopieren und `docker compose … up -d` — die Rollen in
  der Datenbank stören dann nicht.
- **Restore mit Rollen:** `restore.sh` legt die Rollen **vor** `pg_restore` an (sie stehen nicht im
  Dump), spielt **mit** Eigentümern ein (ohne `--no-owner`) und wendet `rollen.sql` danach erneut an —
  das stellt auch eine Sicherung von vor der Trennung auf die Rollen um.

### Überwachung der Datenbank (Apps ADR 0239)

Betrieb → „Datenbank-Zustand“ zeigt laufende Abfragen (ohne Werte), Sperren und Verbindungen und kann
Abfragen der Plattform abbrechen. Dafür besitzt die Rolle `morfira_monitor` (ohne Anmeldung) im Schema
`monitor` einige Funktionen. Sie stehen im Abschnitt „ueberwachung“ von `scripts/db/rollen.sql`, also
bekommen neue Installationen, das Umstellen und jede Wiederherstellung sie mit. **Bestehende Instanz**
mit getrennten Rollen — einmal (idempotent, als Superuser):

```bash
scripts/db-ueberwachung.sh
```

`upgrade.sh` legt die Rolle nicht selbst an (es ändert keine Rollen); fehlt sie, sagt die Oberfläche
das.

### Festschreiben und Aufbewahren aufheben (Apps ADR 0320)

Tabellen mit Festschreiben oder Aufbewahrungspflicht (Reiter „Struktur") und aufbewahrte Dateien
(`save_resource` mit `retainYears`) hält die Datenbank für jeden Weg der Plattform — eine App mit
solchen Datensätzen lässt sich nicht löschen. Für eine Demo- oder Test-App gibt es den Ausweg nur auf
dem Server, mit Grund (er steht im Audit-Log als `retention_release`):

```bash
scripts/aufbewahrung-aufheben.sh <app-kürzel> --grund "Demo-App wird entfernt" [--tabelle <name>]
```

Das Skript zeigt, was geschützt ist, und fragt nach dem Kürzel, bevor es etwas ändert. **Echte Belege
so aufzuheben verletzt die Aufbewahrungspflicht.** Historie und Audit-Log darf die Laufzeitrolle seit
Migration 211 nur noch anhängen; `rollen.sql` hält das bei jedem Lauf fest.

### Rollen je App (Apps ADR 0216–0218)

Auf den getrennten Rollen sitzt eine zweite Stufe: Verfasstes SQL einer App läuft als **ihre**
Anmeldung `<db_schema>__lesen` bzw. `__schreiben` — sie sieht nur ihr Schema plus Freigaben (Admin →
Zugriff → „Datenzugriff"), unqualifizierte Namen lösen sich dort auf.

- **Einschalten** = `APP_DB_ROLE_SECRET` in der `.env` (≥ 32 Zeichen). Neue Installationen bekommen es
  von `bootstrap.sh`/`install.sh`; `db-rollen-umstellen.sh` ergänzt es, wenn es fehlt, und prüft im
  Probelauf die Rollen zweier Apps. Ohne das Geheimnis bleibt verfasstes SQL bei `app_reader`.
- **Anlegen** macht das Apps-Backend bei jedem Start für alle Apps (`app_owner` hat dafür `CREATEROLE`
  aus `rollen.sql`); Passwörter werden aus dem Geheimnis abgeleitet, nicht gespeichert. Prüfen:
  `SELECT count(*) FROM pg_roles WHERE rolname LIKE '%\_\_lesen'` = Zahl der Apps.
- **Vor dem Einschalten** im Tab „Datenzugriff" je App die **Bestandsprüfung** ansehen: Sie nennt
  gespeichertes SQL, das ein fremdes Schema (`app.*`, andere App) liest oder eine Tabelle, die es im
  eigenen Schema nicht gibt — das bricht mit den Rollen.
- **Restore:** Die Rollen je App stehen nicht im Dump. `restore.sh` legt sie vor `pg_restore` an
  (`suite_db_app_rollen_vorab`, als `app_owner`, ohne Passwort); der nächste Start des Backends setzt
  die Passwörter. Ohne diesen Schritt endete ein Restore auf einem frischen Server mit
  „role … does not exist" (gemessen: 164 Fehler, Exit 1).
- **Verbindungen:** höchstens `APP_DB_ROLE_CONNECTIONS` (Standard 20) zugleich über alle Apps; wer
  darüber kommt, wartet bis 15 s. Log-Warnung `App role connection limit reached` = Grenze erreicht —
  erst `max_connections` prüfen, dann anheben.

Wächter: `morfira-core/backend/tests/test_db_rollen_postgres.py` (als jede Rolle das Verbotene, gegen
echtes Postgres), `scripts/__tests__/db-rollen.test.sh` (jeder Dienst seine Anmeldung, Rückfall ohne
Rollen).

## Upgrade (low-downtime, mit eingebautem Rückweg)

```bash
git pull                 # neuen Suite-Stand holen
scripts/upgrade.sh       # Backup → Rollback-Punkt → Images bauen → hochfahren → Health + Selbsttest
```

Reihenfolge bewusst: **erst Backup** (Daten-Rollback-Punkt) und **Image-Tags** (`:pre-upgrade`,
Code-Rollback-Punkt), **dann bauen** (ohne Downtime), **dann** `up -d` — dabei laufen die
Migrationen automatisch (`apps-migrate` als One-Shot vor `apps-backend`, `core-migrate` als One-Shot
vor `core-backend`, Core ADR-045). Zum Gate gehört der **Post-Upgrade-Selbsttest**
(`scripts/post-upgrade-smoke.sh` — unauthentifizierte Prüfungen beider Hälften, „N/N bestanden").
Das Gate wartet auf **beide** Hälften (`scripts/lib/health-gate.sh`): Der Core startet nach seiner
Migration und damit oft später als Apps — ein Gate nur auf Apps ließ den Selbsttest am 2026-10-06 einen
hochfahrenden Core treffen und löste einen Rollback ohne echten Fehler aus. Dieselbe Prüfung gilt für
den Rollback und für `restore.sh`.

**Auto-Rollback:** Schlägt Health-Gate, Selbsttest **oder das Hochfahren
selbst** fehl, rollt `upgrade.sh` **automatisch** zurück — alte Images re-taggen +
`restore.sh <Schritt-1-Backup> --yes` — und prüft erneut. Das Skript endet dann mit Exit 1 (das
Upgrade schlug fehl), aber das Bündel läuft wieder auf dem alten Stand.

> **Warum „oder das Hochfahren selbst" dasteht:** Am 2026-08-10 brach der Migrations-Container ab,
> und der Rollback lief **nicht** an — `set -e` beendete das Skript am nackten `dc up -d`, lange
> bevor das Health-Gate ihn hätte auslösen können. Das Bündel blieb halb unten liegen. Seither wird
> der Fehlschlag weitergereicht statt abzubrechen, und der Rollback-Block läuft ohne `set -e`: Der
> Rettungsweg darf nicht an derselben Mechanik scheitern wie der Hinweg. Wächter:
> `scripts/check-upgrade-rollback.sh` (Root-CI, Job `bundle`).
>
> Scheitert der **Build**, wird nichts zurückgerollt — dann ist auch nichts getauscht; nur der
> Versions-Stempel in der `.env` geht auf den alten Wert zurück.
>
> Kommt der Restore selbst nicht durch (beschädigter Katalog: schon das `DROP` von
> `pg_restore --clean` scheitert), nennt das Skript den nächsten Schritt — Datenbank neu anlegen und
> den Dump einspielen. Genau dieser Fall trat am 2026-08-10 ein.

Flags:

- `--skip-backup` überspringt das Sicherheits-Backup (nur, wenn unmittelbar zuvor eines lief) —
  dann ist **kein Daten-Rollback** möglich (nur Images).
- `--no-rollback` stellt das alte Verhalten her (nur warnen); manueller Rollback:
  `scripts/restore.sh backups/<jüngstes-vor-dem-upgrade> --yes`.
- `--no-prune` lässt das Aufräumen nach dem Upgrade aus (Abschnitt „Aufräumen nach dem Upgrade“).

### Sprache und Region der Instanz

Die Instanz hat eine Sprache (`MORFIRA_DEFAULT_LOCALE`, `de` oder `en`) und eine Region
(`MORFIRA_REGION`, Ländercode, leer = `DE`) in der `.env`. Die Sprache gilt für alle, die im Kontomenü keine
eigene gewählt haben und deren Browser keine unterstützte Sprache spricht, für Benachrichtigungen und E-Mail —
und für die Ausgaben der Betriebsskripte (`upgrade.sh`, `backup.sh`, `restore.sh` …). Die Region bestimmt,
wie Datum, Zahlen und Beträge aussehen; die Währung steht in `MORFIRA_CURRENCY` (leer = `EUR`).

**Bestandsschutz:** Eine `.env` von vor der Sprachwahl hat keinen Eintrag. `upgrade.sh` trägt dann einmal
`MORFIRA_DEFAULT_LOCALE=de` nach und sagt das in der Ausgabe — jede Instanz war bis dahin deutsch, und so bleibt
sie es, auch wenn sich die Vorgabe einer späteren Version ändert.

**Später ändern:** den Wert in der `.env` setzen, dann das Apps-Backend mit denselben Compose-Dateien neu
erstellen, mit denen das Bündel läuft (`install.sh` nennt den Befehl am Ende, `upgrade.sh` zeigt die Dateien als
„Bauform“; mit HTTPS kommt `-f docker-compose.morfira.tls.yml` dazu):

```bash
docker compose -f docker-compose.morfira.yml -f docker-compose.morfira.prod.yml --env-file .env up -d
```

Die Skripte sprechen die neue Sprache sofort — sie lesen die `.env` bei jedem Lauf. Für einen einzelnen Aufruf
geht auch `MORFIRA_LANG=en scripts/backup.sh`.

### Abbilder holen statt bauen (Apps ADR 0614)

Steht der Klon **genau auf einer veröffentlichten Version** (ein Tag wie `v1.2.3` auf dem ausgecheckten Commit),
holen `install.sh` und `upgrade.sh` die fertigen Abbilder dieser Version aus der Registry, statt sie zu bauen. Jedes
Abbild wird vor der Verwendung geprüft: Es muss die Signatur des Release-Workflows **genau dieser Version** tragen
(cosign, schlüssellos; das Zertifikat nennt die Workflow-Datei und den Tag). Die Prüfung läuft als Container — auf
dem Rechner muss dafür nichts installiert sein, er braucht aber Zugang zu `ghcr.io` und zum Sigstore-Dienst.

Fehlt ein Abbild, ist die Registry nicht erreichbar oder stimmt eine Signatur nicht, wird **keines** der geholten
Abbilder verwendet, und das Skript baut wie bisher. Ein Entwicklungsstand (kein Tag auf dem Commit) baut immer.

Ein geholtes Abbild bekommt den Namen, den Compose seinem eigenen Bau gibt (`<projekt>-<dienst>:latest`). Der
Rückweg über `:pre-upgrade` und das Aufräumen arbeiten deshalb unverändert, und keine Compose-Datei nennt eine
Registry.

| Variable (`.env`) | Bedeutung |
|---|---|
| `MORFIRA_IMAGES` | `auto` (Vorgabe): holen, sonst bauen · `pull`: holen oder abbrechen, nie bauen · `build`: immer bauen |
| `MORFIRA_IMAGE_REPO` | Registry und Namensraum, Vorgabe `ghcr.io/morfira-app` — für einen eigenen Spiegel |
| `MORFIRA_IMAGE_SIGNER` | Repository, dessen Release-Workflow signiert hat, Vorgabe `https://github.com/morfira-app/morfira` |
| `MORFIRA_IMAGES_UNSIGNED=1` | Signaturprüfung auslassen — nur für eine eigene Registry, deren Abbilder Sie selbst gebaut haben (`scripts/release-images.sh <registry> <version> --no-sign`) |

Fertige Abbilder gibt es für x86-64. Auf anderen Prozessoren lässt sich ein geholtes Abbild nicht starten; setzen
Sie dort `MORFIRA_IMAGES=build`. Wächter: `scripts/__tests__/images.test.sh` (Root-CI, Job `bundle`).

### Aufräumen nach dem Upgrade

Jedes Upgrade bringt neue Abbilder — gebaut oder geholt. Ohne Aufräumen bleiben die Abbilder älterer Stände und der
Build-Cache jedes Laufs liegen; am 2026-11-26 lief so die Platte des Betriebsrechners voll, und der
Build brach ab. Nach einem **bestandenen** Gate räumt `upgrade.sh` darum auf (`scripts/lib/aufraeumen.sh`):

| Was | Was bleibt |
|---|---|
| **Namenlose Abbilder dieses Compose-Projekts** (`docker image prune` mit `dangling=true` und dem Projekt-Label). Das sind die Abbilder von vor zwei Upgrades: Bei Schritt 2 verlieren sie ihr `:pre-upgrade`. | Das `:pre-upgrade` des eben gelaufenen Upgrades (Rückweg bis zum nächsten), jedes Abbild eines anderen Projekts, jedes Abbild, das ein Container nutzt. |
| **Namenlose geholte Abbilder** (dasselbe mit dem Etikett `app.morfira.release`, das jedes veröffentlichte Abbild trägt). | Wie oben: `:latest` und `:pre-upgrade` jedes Projekts. |
| **Build-Cache über `UPGRADE_CACHE_MAX`** (Vorgabe **6GB**, ältester Eintrag zuerst; `docker builder prune --max-used-space`). | Der zuletzt benutzte Cache bis zur Grenze, damit der nächste Build die Paket-Installationen nicht neu ausführt. |

**Nie** angefasst werden Volumes (dort liegen die Daten) und benannte Abbilder: Das Skript ruft weder
`volume prune` noch `system prune` noch `--all` auf. Vor dem Gate räumt es nichts weg, denn ein
gescheitertes Upgrade braucht für den Rückweg jedes alte Abbild. Ein Fehlschlag beim Aufräumen ist
nur eine Warnung, das Upgrade bleibt gültig. Am Ende nennt das Skript die freigegebenen Mengen und den
freien Platz.

> **Warum `docker system df` danach mehr Build-Cache zeigt als die Grenze:** Docker misst die Grenze
> nur am Teil des Caches, den es nicht mit den Abbildern teilt. Beim ersten Lauf am 2026-11-27 blieben
> 11,5 GB stehen, davon 5,6 GB eigener Cache; die übrigen knapp 6 GB sind Schichten, die ohnehin in den
> Abbildern liegen, und belegen die Platte nicht ein zweites Mal. Maßgeblich ist die Spalte
> RECLAIMABLE, nicht SIZE.

`UPGRADE_CACHE_MAX` steht in der `.env` oder als Umgebungsvariable, als Größe mit Einheit (`6GB`,
`500MB`). Ein ungültiger Wert bricht **vor** dem Backup ab. Eine `0` ist nicht erlaubt, weil Docker sie
als „ohne Grenze“ liest; wer gar nicht aufräumen will, nimmt `--no-prune`. Wächter:
`scripts/__tests__/aufraeumen.test.sh` (Root-CI, Job `bundle`).

`upgrade.sh` pflegt außerdem `SUITE_VERSION` in der `.env` (`git describe`) — das Betriebs-Panel
zeigt die laufende Version und prüft gegen den Release-Feed (Apps-ADR 0048).

### Update-Meldung des Hosts (Apps ADR 0378)

Der Release-Feed ist bei einem privaten Repository nicht erreichbar, und Pakete, Sicherheitsupdates und
Neustart-Bedarf des Hosts sieht der Container nicht. Beides meldet der Host selbst:

```bash
scripts/enable-update-meldung.sh        # systemd-User-Timer, täglich gegen 06:30, + erste Meldung
scripts/meldung-updates.sh              # einmal von Hand melden
scripts/enable-update-meldung.sh --aus  # Timer entfernen
```

`scripts/meldung-updates.sh` holt die Update-Quelle (`git fetch origin master` — nur die
Remote-Referenzen, der Arbeitsstand bleibt), vergleicht sie mit der Version, die im `apps-backend`
**läuft**, liest `apt list --upgradable`, `/var/run/reboot-required` und die Einstellung der
automatischen Sicherheitsupdates und legt das Ergebnis als Host-Meldung `updates` ab
(`scripts/lib/host-meldung.sh`, ADR 0377). Es ändert nichts am System. Der Betriebs-Check zeigt daraus
„Morfira ist aktuell“ und „Betriebssystem ist aktuell“. Nach einem gelungenen `upgrade.sh` läuft die
Meldung von selbst, wenn der Timer eingerichtet ist — sonst stünde neben dem neuen Stand bis zum
nächsten Morgen „Änderungen verfügbar“. Ohne Linger (`sudo loginctl enable-linger <name>`) läuft der
Timer nur in einer angemeldeten Sitzung. Wächter: `scripts/__tests__/meldung-updates.test.sh`.

### Rückweg zum Host für Eingriffe (Apps ADR 0519)

Ein Betreuer mit Wartungsfenster (Apps ADR 0518) kann einen **Neustart des Bündels** anfragen. Das
Backend legt dafür einen Auftrag ab; ausgeführt wird er auf dem Host von einem Timer:

```bash
scripts/enable-rueckweg.sh        # systemd-User-Timer, jede Minute, + erster Lauf
scripts/rueckweg.sh               # einmal von Hand
scripts/enable-rueckweg.sh --aus  # Timer entfernen — die Instanz nimmt dann keine Aufträge mehr an
```

`scripts/rueckweg.sh` schreibt bei jedem Lauf ein Lebenszeichen (Host-Meldung `rueckweg`), holt einen
Auftrag `<BACKUP_DIR>/auftraege/<job>.json` per `docker exec` ab, löscht ihn dabei und führt nur Jobs der
festen Liste aus — heute `neustart`: alle laufenden Container des Compose-Projekts neu starten und bis
zu 5 Minuten auf Gesundheit warten. Das Ergebnis steht als Host-Meldung `auftrag-neustart` bereit.
Ohne Lebenszeichen der letzten 10 Minuten nimmt das Backend keinen Auftrag an, und der Betriebs-Check
meldet „Rückweg für Eingriffe“, sobald ein Betreuer eingreifen darf oder der Timer einmal lief und
verstummt ist. **Update aus der Ferne** gibt es bewusst nicht: Es braucht die Release-Kette (T1).
Wächter: `scripts/__tests__/rueckweg.test.sh`.

### Die `.env` wird gelesen, nicht ausgeführt

Alle Betriebsskripte laden die `.env` über `scripts/lib/env-file.sh` (`suite_load_env`) statt mit
`set -a; . ./.env`. Bis 2026-09-24 lief die Datei als Shell-Code: Ein Wert mit `$(…)` führte beim
nächsten Upgrade einen Befehl aus, einer mit Leerzeichen brach das Laden ab. Jetzt gilt:
`NAME=Wert` je Zeile, Werte in `'…'` wörtlich, in `"…"` mit `\"`, ohne Anführungszeichen bis zu
einem ` #`-Kommentar. **Verweise wie `$HOME` werden nicht aufgelöst, sondern brechen mit Zeilenangabe
ab** — die alte Art hätte sie aufgelöst, und still einen anderen Wert zu laden wäre schlimmer.
`install.sh`, `enable-tls.sh` und `suite_env_set` schreiben Eingaben so, dass Skripte und Docker
Compose sie wörtlich zurücklesen (Sonderzeichen in `'…'`; ein Wert mit `'` wird abgelehnt). Wächter:
[`scripts/__tests__/env-file.test.sh`](../scripts/__tests__/env-file.test.sh).

### Nachgang: der Apps→Core-Schlüssel

Nach einem gesunden Upgrade prüft `upgrade.sh`, ob Apps Core mit einem Schlüssel mit `act_as`
anspricht (`scripts/lib/core-provision.sh`). Fehlt er, legt es ihn an, schreibt ihn als
`APPS_AI_BACKEND_KEY` in die `.env`, erstellt `apps-backend` neu und widerruft ältere Schlüssel
gleichen Namens. Der Nachgang läuft **nach** dem Health-Gate und hat keinen Einfluss auf dessen
Ausgang — scheitert er, ist das Upgrade trotzdem gültig, und der Inbetriebnahme-Status meldet den
offenen Punkt. In die Core-Verwaltung und Wissen schreibt das neu erstellte `apps-backend` den
Schlüssel beim Start selbst (als App-Geheimnis `CORE_API_KEY`, **vor** `listen` — erst danach wird
der alte widerrufen; Apps ADR 0451). Läuft die KI über einen
fremden Anbieter (`APPS_AI_BACKEND_BASE_URL` gesetzt), bleibt der Schlüssel unberührt.

### Nachgang: Core-Verwaltung und Wissen

Beide Apps kommen **mit der Version** (Apps ADR 0451): Ihre Bündel liegen im Abbild des
Apps-Backends, und das Backend gleicht sie nach jedem Start ab — fehlt eine, legt es sie an; weicht das
Bündel vom zuletzt angewandten ab (Prüfsumme in `app.bestandteil_abgleich`), hebt es sie, mit einer
Sicherungs-Fassung davor. Rollen, Seiten- und Element-Rechte, Variablenwerte, Geheimnisse, Daten und die
persönlichen Tabellen-Layouts der Nutzer bleiben; die Lauf-Historie der Aktionen dieser Apps nicht.

`upgrade.sh` wartet nach dem Gate bis zu zwei Minuten auf dieses Ergebnis (`scripts/lib/bestandteile.sh`,
liest die Zeile über die Datenbank, ohne Token) und nennt es in der Schlusszeile. **Ein gescheiterter
Abgleich löst keinen Rückweg aus:** Das Bündel ist gesund, die App bleibt auf ihrem Stand, und der
Betriebs-Check („Core-Verwaltung und Wissen auf dem Stand der Version“) nennt den Grund. Ein Neustart
von `apps-backend` versucht es erneut. Die frühere Handarbeit (`seed-core-console.sh --update`,
`seed-wissen.sh --update` mit Admin-Token) entfällt; beide Skripte sind nur noch Wegweiser.

### Nachgang: die Zeitzone der Tagesnotiz

Steht Cores `notes_daily_timezone` noch auf dem Werkswert `UTC`, setzt der Nachgang (und
`core-einrichten.sh`) sie auf die Zeitzone des Rechners — läuft der auf UTC, wie Server fast
immer, auf `Europe/Berlin`. Sonst stempelt die Schnellerfassung in UTC, und zwischen 0 und 2 Uhr
landet ein Eintrag in der Notiz des Vortags (Core ADR-043). Ein von Hand gesetzter Wert bleibt;
wer ausdrücklich UTC will, setzt `SUITE_TIMEZONE=UTC` in der `.env` (jede andere IANA-Zone dort
geht ebenso). Core weist einen unbekannten Namen ab, statt ihn zu speichern.

## Verifikation

Der Backup-Kern ist gegen die echten Daten geprüft: `pg_dump -Fc` der DB `morfira` erfasst beide
Schemas (`app` + `core`) vollständig; `pg_restore --list` weist sie nach. Nach einem Restore prüft
[`validation/smoke.mjs`](../validation/smoke.mjs) das Bündel end-to-end (beide Hälften + die
Apps→Core-Naht).

### Anhänge: die Probe, die man selbst machen sollte

Ein Backup ist erst geprüft, wenn der Weg zurück einmal gegangen wurde. Für den Teil, der am
leisesten kaputtgeht — die Bytes neben der Datenbank — genügt diese Probe:

```bash
# 1. Eine Notiz mit Anhang anlegen (oder eine vorhandene nehmen) und die Kennung merken.
curl -s -X POST "$CORE/api/v1/notes" -H "X-API-Key: $KEY" -H 'Content-Type: application/json' \
     -d '{"collection":"wissen","title":"Sicherungsprobe","body_md":"![[probe.png]]\n"}'
curl -s -X POST "$CORE/api/v1/notes/<id>/attachments?filename=probe.png" \
     -H "X-API-Key: $KEY" -H 'Content-Type: image/png' --data-binary @probe.png

# 2. Sichern, dann den Container **neu bauen** (der Fall, der die Bytes früher gefressen hat):
scripts/backup.sh
docker compose -f docker-compose.morfira.yml up -d --build core-backend

# 3. Die Bytes müssen noch da sein — dank Volume, ohne Restore:
curl -s -o /dev/null -w '%{http_code}\n' "$CORE/api/v1/notes/attachments/<anhang-id>/content"   # 200

# 4. Erst dann den Restore proben (destruktiv, auf einer Testinstanz):
scripts/restore.sh backups/morfira-<zeitstempel> --yes
curl -s -o /dev/null -w '%{http_code}\n' "$CORE/api/v1/notes/attachments/<anhang-id>/content"   # 200
```

Schritt 3 ist der eigentliche Punkt: Er scheitert, sobald jemand das Volume aus dem Compose
entfernt — und zwar **bevor** ein Upgrade die Dateien mitnimmt.
