[English](BETRIEBSHANDBUCH.md) · **Deutsch**

# Betriebshandbuch

Dieses Handbuch führt in einem Zug durch den Betrieb einer Morfira-Instanz: installieren, den ersten Tag
abschließen, sichern, aktualisieren, Störungen eingrenzen. Es nennt je Aufgabe den Befehl, woran Sie den Erfolg
erkennen, und die Einzelanleitung mit den Einzelheiten. Es richtet sich an die Person, die den Rechner betreut —
Grundkenntnisse in Linux und Docker genügen.

Alle Befehle laufen im Verzeichnis des Repositorys, als der Benutzer, der Docker bedienen darf.

## 1 Was läuft und wo die Daten liegen

Morfira ist ein Bündel aus Containern, gestartet mit Docker Compose:

| Dienst | Aufgabe |
|---|---|
| `db` | PostgreSQL mit allen Daten beider Hälften (Schemas `app` und `core`) |
| `apps-backend`, `apps-frontend` | die Apps: Baukasten, Daten, Abläufe, Verwaltung |
| `core-backend`, `core-frontend` | Morfira Core: KI-Modelle, Wissensbasis, Agenten |
| `solver` | Rechendienst für Optimierungsaufgaben (z. B. Planung) |
| `tls-proxy` | HTTPS-Eingang (nur nach `enable-tls.sh`) |
| `embedder` und weitere | Zusatzdienste, die Sie einzeln einschalten (`scripts/enable-*.sh`) |

Was Sie nicht verlieren dürfen:

| Was | Wo |
|---|---|
| Die Datenbank | Volume `pgdata` |
| Hochgeladene Dateien | Volumes `apps_resources` und `core_data` |
| **Die `.env`** mit allen Schlüsseln | im Verzeichnis des Repositorys |
| Die eigene Zertifizierungsstelle (nur HTTPS ohne Domainnamen) | Volume `caddy_data` |

Ohne die `.env` lässt sich eine Sicherung zwar einspielen, aber gespeicherte Zugangsdaten und Schlüssel bleiben
unlesbar. Bewahren Sie eine Kopie getrennt vom Rechner auf.

Die Dienste werden mit mehreren Compose-Dateien gestartet. Die Grundform für den Betrieb ist

```bash
docker compose -f docker-compose.morfira.yml -f docker-compose.morfira.prod.yml --env-file .env <befehl>
```

Jeder eingeschaltete Zusatz bringt eine weitere Datei mit (HTTPS: `-f docker-compose.morfira.tls.yml`). Welche
Dateien Ihre Instanz nutzt, zeigt `scripts/upgrade.sh` als „Bauform“; `install.sh` nennt den vollständigen Befehl am
Ende. In diesem Handbuch steht dafür kurz `docker compose …`.

## 2 Voraussetzungen

- Linux mit Bash ≥ 4 (Windows über WSL2; unter macOS laufen die Skripte nicht)
- Docker mit Compose ≥ 2.24, dazu `git`, `openssl`, `curl`, `python3`
- mindestens 4 Prozessorkerne und 8 GB Arbeitsspeicher; mit lokalem Sprachmodell entsprechend mehr
- rund 20 GB freier Platz dort, wo Docker seine Daten ablegt (`df -h /`), und Internet beim Bauen
- das Repository als **Klon**, nicht als ZIP — sonst lässt es sich nicht aktualisieren
- Docker startet beim Hochfahren des Rechners (`systemctl is-enabled docker` antwortet `enabled`)

## 3 Installieren

```bash
git clone https://github.com/morfira-app/morfira.git && cd morfira
./scripts/install.sh --lang de
./scripts/konto-anlegen.sh <login> --admin --superadmin
```

`install.sh` fragt der Reihe nach:

| Frage | Bedeutung |
|---|---|
| Adresse | Unter welcher Adresse rufen die Menschen Morfira auf, z. B. `http://192.168.1.20:8081` |
| Anmeldeweg | `konten` (lokale Konten, Vorgabe), `oidc` oder `ldap` |
| Sprachmodell | `local` (Modell-Server im Haus), `openai` oder `later`. Bei `local` fragt es Adresse und Namen des Modells — [`LOKALES-MODELL.de.md`](LOKALES-MODELL.de.md) |
| Tagesgrenze | Wie viele KI-Tokens die Instanz je Tag verbrauchen darf (Vorgabe 10 Millionen; `0` = nur messen) |
| Einbettung | Womit die Wissensbasis sucht: `local` (mitgelieferter Dienst), `openai`, `later` |

Das Skript erzeugt die `.env` mit zufälligen Schlüsseln, holt die signierten Abbilder der Version (oder baut sie,
wenn der Klon auf keiner veröffentlichten Version steht), startet das Bündel und wartet, bis alle
Dienste gesund sind. **„Installation abgeschlossen“ erscheint nur dann.** Davor trägt es das Sprachmodell ein und
fragt es einmal, ob es antwortet; das Ergebnis steht in der Ausgabe.

**Eine Installation je Rechner.** Findet `install.sh` schon Daten einer Morfira-Installation — Volumes `morfira_*`
oder den Container `morfira-db` —, bricht es vor der ersten Frage ab und ändert nichts. Eine neue `.env` bringt neue
Passwörter mit, die eine vorhandene Datenbank nicht kennt. Die Meldung nennt beide Wege: die vorhandene Installation
in ihrem Ordner weiter nutzen (aktualisieren mit `scripts/upgrade.sh`) oder sie nach einer Sicherung entfernen.

`konto-anlegen.sh` legt das erste Konto an und fragt das Passwort verdeckt ab. Weitere Konten entstehen in der
Verwaltung.

**Erfolg prüfen:** Die Adresse im Browser öffnen, anmelden, dann **Verwaltung › Betrieb › Betriebs-Check** — dort
steht je Punkt, was in Ordnung ist und was noch fehlt.

## 4 Der erste Tag

In dieser Reihenfolge; jeder Punkt ist unabhängig von den folgenden.

1. **HTTPS einschalten** — `scripts/enable-tls.sh`. Mit Domainnamen holt der Proxy ein Zertifikat von Let's
   Encrypt, ohne Domainnamen stellt eine eigene Zertifizierungsstelle es aus; deren Wurzelzertifikat installieren
   Sie einmal auf jedem Gerät. Ohne HTTPS gehen Passwörter im Klartext durchs Netz. → [`HTTPS.de.md`](HTTPS.de.md)
2. **Die `.env` wegsichern** — eine Kopie an einen Ort außerhalb des Rechners (Passwort-Tresor, verschlüsselter
   Datenträger).
3. **E-Mail für Betriebsmeldungen** — `APPS_SMTP_*` in der `.env` setzen (Vorlage:
   [`.env.morfira.example`](../.env.morfira.example)), das Bündel neu erstellen (`docker compose … up -d`) und in
   der Verwaltung unter **Benachrichtigungen › Empfänger & Alarme** die Empfänger eintragen. Ohne Mail erreicht Sie keine Meldung, wenn die Sicherung ausfällt oder
   die Platte voll läuft. Microsoft 365: [`MAIL-OAUTH2-M365.de.md`](MAIL-OAUTH2-M365.de.md)
4. **Sicherung außer Haus** — die tägliche Sicherung liegt ab Werk auf demselben Rechner. Legen Sie eine Kopie
   auf ein anderes Gerät, z. B. ein NAS: [`BACKUP-SYNOLOGY.de.md`](BACKUP-SYNOLOGY.de.md)
5. **Meldung über Updates** — `scripts/enable-update-meldung.sh` richtet einen täglichen Timer ein; der
   Betriebs-Check zeigt dann, ob Morfira und das Betriebssystem aktuell sind.
6. **Sprachmodell und Einbettung prüfen** — hat das Modell bei der Installation nicht geantwortet, steht in der
   Ausgabe, was zu prüfen ist. Später: **Verwaltung › KI & Wissen › KI-Modelle › Modelle im Core › Testen**.
7. **Betriebs-Check noch einmal ansehen** — er sollte jetzt ohne offene Punkte sein.

## 5 Was von selbst läuft und was Sie ansehen sollten

Von selbst, ohne Ihr Zutun:

| Was | Wann |
|---|---|
| Sicherung von Datenbank und Dateien in das Volume `apps_backups`; die jüngsten 14 bleiben | täglich, 2 Uhr |
| Aufbewahrungsregeln, Leeren des Papierkorbs (30 Tage) | täglich |
| Prüfung von Plattenplatz, Alter der Sicherung, Dokument-Eingang; Meldung per E-Mail | alle 15 Minuten |
| Erneuerung der Zertifikate | durch den Proxy |
| Neustart der Dienste nach einem Absturz oder Neustart des Rechners | sofort |

Regelmäßig ansehen — einmal in der Woche genügen fünf Minuten:

- **Verwaltung › Betrieb › Betriebs-Check:** alle Punkte grün?
- **Sicherungen:** Ist die jüngste von heute? Ist die Kopie außer Haus angekommen?
- **KI-Verbrauch:** Wie nah liegt der Tag an der Grenze?
- **Plattenplatz:** `df -h /` — unter 10 GB frei wird ein Update eng.

Einmal im Vierteljahr: **eine Rücksicherung proben** (Abschnitt 6). Eine Sicherung, die nie zurückgespielt wurde,
ist eine Vermutung.

## 6 Sichern und wiederherstellen

```bash
scripts/backup.sh                                   # Sicherung jetzt, nach backups/morfira-<zeitstempel>/
scripts/restore.sh backups/morfira-<zeitstempel>    # zurückspielen — überschreibt den heutigen Stand
```

`backup.sh` sichert Datenbank, Dateien und die `.env`; die Sicherung der Software (täglich, 2 Uhr) enthält die
`.env` nicht. `restore.sh` fragt nach einer Bestätigung, hält die Dienste an, spielt alles zurück und wartet, bis
sie wieder gesund sind.

**Auf einem neuen Rechner:** Repository klonen, `env.backup` aus der Sicherung als `.env` ablegen, die Datenbank
starten (`docker compose … up -d db`), dann `scripts/restore.sh`.

**Nur eine Tabelle oder einzelne Datensätze zurück:** Gelöschte Datensätze liegen 30 Tage im Papierkorb der App.
Eine ganze Tabelle holt **Verwaltung › Daten › Datenbank › Tabelle › „Aus Sicherung …“** aus einer Sicherung der
Software.

**Rücksicherung proben:** auf einem zweiten Rechner oder einer virtuellen Maschine wie „auf einem neuen Rechner“,
dann anmelden und stichprobenartig Datensätze und Dateianhänge öffnen.

→ Einzelheiten, Verschlüsselung, Aufbewahrung: [`BACKUP-UPGRADE.de.md`](BACKUP-UPGRADE.de.md)

## 7 Aktualisieren

```bash
git pull
scripts/upgrade.sh
```

`upgrade.sh` sichert zuerst, holt oder baut die neuen Abbilder, startet sie und prüft, ob alle Dienste gesund sind. Die
Datenbank wird dabei von selbst auf den neuen Stand gebracht. **Wird das Bündel nicht gesund, kehrt das Skript von
selbst zum alten Stand zurück** (alte Abbilder, Sicherung von vor dem Update) und endet mit einem Fehler; die
Instanz läuft dann weiter wie zuvor. Nach einem gelungenen Update räumt es alte Abbilder und Build-Cache auf.

Vor dem Update: `df -h /` — der Bau braucht Platz. Während des Updates ist die Instanz für wenige Minuten nicht
erreichbar; laufende Abläufe werden abgebrochen und stehen danach mit Grund in der Lauf-Übersicht.

→ [`BACKUP-UPGRADE.de.md`](BACKUP-UPGRADE.de.md#upgrade-low-downtime-mit-eingebautem-rückweg)

## 8 Einstellungen ändern

Alle Einstellungen des Bündels stehen in der `.env`. Nach einer Änderung die betroffenen Dienste neu erstellen:

```bash
docker compose … up -d
```

| Was | Variable |
|---|---|
| Sprache und Region der Instanz | `MORFIRA_DEFAULT_LOCALE`, `MORFIRA_REGION`, `MORFIRA_CURRENCY` |
| Tagesgrenze für KI-Tokens | `APPS_AI_DAILY_TOKEN_LIMIT` — gilt, bis jemand die Regel in der Verwaltung ändert |
| Anmeldeweg | `APPS_AUTH_PROVIDER`, bei OIDC `OIDC_*` |
| E-Mail-Versand | `APPS_SMTP_*` |
| Wie viele Sicherungen von `backup.sh` bleiben | `BACKUP_KEEP` |
| Abbilder holen oder selbst bauen | `MORFIRA_IMAGES` (`auto`, `pull`, `build`) — [`BACKUP-UPGRADE.de.md`](BACKUP-UPGRADE.de.md#abbilder-holen-statt-bauen-apps-adr-0614) |
| Proxy für ausgehende Verbindungen | `scripts/enable-proxy.sh` |

Nicht in der `.env`, sondern in der Verwaltung unter den Instanz-Einstellungen steht die **Frist für das Abmelden bei
Untätigkeit** (Vorgabe 60 Minuten, 0 = aus). Einen **zweiten Faktor** richtet jede Person mit lokalem Konto selbst
unter „Mein Konto“ ein; hat sie das Telefon verloren, setzt ein Administrator ihn in der Konten-Verwaltung zurück.

Was die Menschen in der Oberfläche einstellen — Konten, Rechte, Modelle, Kontingent-Regeln, Aufbewahrung —, steht
in der Datenbank und ist Teil jeder Sicherung.

**Schlüssel wechseln** (nach einem Personalwechsel oder einem Verdacht): [`SECRETS-ROTATION.de.md`](SECRETS-ROTATION.de.md).
Vorher sichern.

## 9 Wenn etwas nicht geht

Zuerst immer:

```bash
docker compose … ps                               # welche Dienste laufen, welche sind „unhealthy“?
docker compose … logs --tail 100 apps-backend     # bzw. core-backend, db, tls-proxy
scripts/post-upgrade-smoke.sh                     # Selbsttest beider Hälften: „N/N bestanden“
df -h /                                           # ist die Platte voll?
```

| Zeichen | Wahrscheinliche Ursache | Was tun |
|---|---|---|
| Die Seite lädt nicht | Dienste laufen nicht, oder die Adresse stimmt nicht | `docker compose … ps`; `docker compose … up -d`. Nach `enable-tls.sh` gilt nur noch die HTTPS-Adresse |
| Die Seite lädt, die Anmeldung scheitert bei allen | `APPS_CORS_ORIGIN` passt nicht zur aufgerufenen Adresse | Wert in der `.env` berichtigen, `docker compose … up -d` |
| Admin-Passwort vergessen | — | mit `scripts/konto-anlegen.sh <neuer-login> --admin --superadmin` ein weiteres Konto anlegen und das alte in der Verwaltung zurücksetzen |
| „Wurzelzertifikat gewechselt“, alle Geräte warnen | Das Volume `caddy_data` ging verloren | `scripts/restore-ca.sh` — [`BACKUP-UPGRADE.de.md`](BACKUP-UPGRADE.de.md#restore-destruktiv) |
| KI antwortet nicht | Modell-Server nicht erreichbar, Modell nicht geladen oder Schlüssel abgelehnt | **KI-Modelle › Modelle im Core › Testen** nennt den Grund — [`LOKALES-MODELL.de.md`](LOKALES-MODELL.de.md) |
| „KI-Kontingent erschöpft“ | Die Tagesgrenze ist erreicht | morgen geht es weiter; anheben unter **Betrieb › KI-Verbrauch** |
| Die Wissensbasis findet nichts Passendes | Der Test-Embedder ist aktiv (er zählt nur Buchstaben) | `scripts/enable-embedder.sh` |
| Ein Dienst startet immer wieder neu | Fehler beim Start — steht im Protokoll | `docker compose … logs --tail 100 <dienst>` |
| Die Platte ist voll | Abbilder und Build-Cache, Sicherungen | `docker system df`; `docker builder prune`; `BACKUP_KEEP` senken. **Nie** `docker volume prune` oder `docker system prune --volumes` — dort liegen die Daten |
| Das Update ist gescheitert | — | Die Instanz läuft auf dem alten Stand. Die Ausgabe von `upgrade.sh` nennt den Grund; nach der Korrektur erneut starten |
| Der Rechner wurde neu gestartet, Morfira ist nicht da | Docker startet nicht beim Hochfahren | `sudo systemctl enable --now docker`, dann `docker compose … up -d` |

Nichts davon hilft: eine Sicherung ziehen (`scripts/backup.sh`), bevor Sie weiter eingreifen — und die Ausgabe der
vier Befehle oben zur Fehlermeldung legen.

## 10 Umziehen und außer Betrieb nehmen

**Umzug auf einen anderen Rechner:** auf dem alten `scripts/backup.sh`, den Ordner der Sicherung auf den neuen
kopieren, dort wie in Abschnitt 6 „auf einem neuen Rechner“ wiederherstellen. Ändert sich die Adresse, danach
`APPS_CORS_ORIGIN` anpassen (mit HTTPS: `scripts/enable-tls.sh` erneut ausführen).

**Außer Betrieb nehmen:** eine letzte Sicherung ziehen und getrennt aufbewahren, dann

```bash
docker compose … down        # Dienste anhalten, Daten bleiben
docker compose … down -v     # Dienste und ALLE Daten entfernen — nicht umkehrbar
```

Personenbezogene Daten stehen auch in den Sicherungen: Löschen Sie sie mit, wenn die Instanz endgültig endet.

## 11 Die Befehle auf einen Blick

| Aufgabe | Befehl |
|---|---|
| Installieren | `scripts/install.sh --lang de` |
| Erstes Konto, weiteres Admin-Konto | `scripts/konto-anlegen.sh <login> --admin --superadmin` |
| HTTPS einschalten | `scripts/enable-tls.sh` |
| Sichern | `scripts/backup.sh` |
| Wiederherstellen | `scripts/restore.sh backups/morfira-<zeitstempel>` |
| Aktualisieren | `git pull && scripts/upgrade.sh` |
| Core neu anschließen (nach Schlüsselwechsel) | `scripts/core-einrichten.sh` |
| Einbettungs-Dienst einschalten | `scripts/enable-embedder.sh` |
| Meldung über Updates | `scripts/enable-update-meldung.sh` |
| Selbsttest | `scripts/post-upgrade-smoke.sh` |
| Zustand der Dienste | `docker compose … ps` |
| Protokoll eines Dienstes | `docker compose … logs --tail 100 <dienst>` |
