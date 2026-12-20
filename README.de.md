[English](README.md) · **Deutsch**

# Morfira

**Morfira ist eine Plattform, auf der ein Betrieb seine eigene Software baut — Apps, Abläufe, Berichte und
KI-Assistenten — ohne zu programmieren und auf eigener Hardware.** Gedacht für kleine und mittlere Betriebe und für
die, die sie betreuen.

> **Vorschau.** Dieser Stand ist zum Ausprobieren und Weiterentwickeln gedacht, nicht für den Betrieb ohne
> Betreuung. Es gibt keine Update-Garantie, und einige Funktionen sind unfertig — siehe
> [Bekannte Einschränkungen](#bekannte-einschränkungen-dieser-vorschau).
> Bitte keine Daten hineinlegen, von denen es keine zweite Kopie gibt. Morfira wird unentgeltlich und ohne
> Gewährleistung überlassen — siehe [Lizenz](#lizenz). Morfira ist das freie Projekt einer Privatperson: Es wird
> nichts verkauft, keine Software, keine Dienstleistung, kein Support.

Morfira besteht aus zwei Teilen, die als ein Bündel laufen:

- **Morfira (Apps)** — der No-Code-Baukasten: Seiten, Tabellen, Formulare, Abläufe, Berichte, Rollen und Rechte.
- **Morfira Core** — die KI-Plattform dahinter: Modelle (lokal oder aus der Cloud), Wissensbasis, Agenten,
  Freigaben. Apps spricht Core über eine OpenAI-kompatible Schnittstelle an.

Wie die Teile zusammenspielen: [`docs/ARCHITEKTUR.de.md`](./docs/ARCHITEKTUR.de.md).

![Startseite der Vorlage „Architekturbüro“: Kennzahlen zu Mängeln, Rechnungen, Fristen und Budgets, darunter die Projektliste](./docs/bilder/app-wochenstart.png)

<p align="center"><em>Eine App aus der Vorlage „Architekturbüro“, so wie sie nach dem Anlegen mit Beispieldaten dasteht.</em></p>

| Vorlagen als Startpunkt | Seiten bauen ohne Code |
|---|---|
| ![Galerie der Vorlagen mit Skizze, Bausteinen, Tabellen und Beispieldaten je Karte](./docs/bilder/vorlagen-galerie.png) | ![Seiten-Editor mit Seitenliste, Raster und Baustein-Auswahl](./docs/bilder/seiten-editor.png) |

## In 15 Minuten ausprobieren

**Voraussetzungen**

- Linux mit Bash ≥ 4 und den üblichen GNU-Werkzeugen (unter macOS laufen die Skripte nicht; Windows über WSL2)
- Docker mit Compose ≥ 2.24
- `git`, `openssl`, `curl`, `python3`
- Mindestens 4 Prozessorkerne und 8 GB Arbeitsspeicher — damit dauert der erste Bau rund 6 Minuten
- Internetzugang beim Bauen und rund 20 GB freier Platz für Abbilder und Zwischenstände, und zwar dort, wo Docker
  seine Daten ablegt (meist `/`, zu prüfen mit `df -h /`). Der Ubuntu-Server-Installer richtet `/` oft nur auf der
  halben Platte ein; den Rest nimmt `sudo lvextend -r -l +100%FREE /dev/ubuntu-vg/ubuntu-lv` dazu
- Das Repository als **Klon**, nicht als ZIP — sonst lässt es sich später nicht aktualisieren

**Starten**

```bash
git clone https://github.com/morfira-app/morfira.git
cd morfira
./scripts/bootstrap.sh                                    # erzeugt die .env mit zufälligen Schlüsseln
docker compose -f docker-compose.morfira.yml up -d --build
./scripts/core-einrichten.sh                              # verbindet Apps mit Core
```

`bootstrap.sh` nimmt die Sprache der Instanz aus der Spracheinstellung der Shell (`de_…` → Deutsch, sonst
Englisch); vorab wählen mit `MORFIRA_LANG=de ./scripts/bootstrap.sh` bzw. `MORFIRA_LANG=en …`.

Der erste Bau dauert einige Minuten. Danach:

| Was | Adresse | Anmeldung |
|---|---|---|
| **Morfira** | http://localhost:8081 | Benutzer `admin`, Passwort aus der `.env` (`APPS_DEV_LOGIN_PASSWORD`) |
| **Morfira Core** | http://localhost:8091/core/ | mit `CORE_ADMIN_KEY` aus der `.env` |

Dieser Schnellstart läuft im **Entwicklungsmodus**: eine gemeinsame Anmeldung, nur von diesem Rechner aus erreichbar
(127.0.0.1). Für mehr als einen Rechner siehe [Betrieb](#betrieb).

**Erste Schritte**

- Eine App aus einer **Vorlage** übernehmen oder eine neue App anlegen und ihre Seiten im Editor bauen.
- **Ohne KI-Modell** funktioniert der ganze Baukasten: Seiten, Tabellen, Formulare, Abläufe, Berichte, Rechte.
- **Mit KI-Modell** kommen Assistent, Wissen, Agenten und KI-Schritte in Abläufen dazu. Ein Modell trägt man in der
  Verwaltung ein (Ebene Instanz, Abschnitt **KI & Wissen**). Ein lokales Modell (Ollama, vLLM …) einbinden:
  [`docs/LOKALES-MODELL.de.md`](./docs/LOKALES-MODELL.de.md).

Stoppen: `docker compose -f docker-compose.morfira.yml down` (mit allen Daten: `… down -v`).

## Bekannte Einschränkungen dieser Vorschau

Die folgenden Punkte sind bekannt und bewusst noch offen.

**Bauen (Editor und Elemente)**

- **Einige Einstellungen sind noch technische Textfelder (JSON)** statt Formulare: im Seiten-Editor vier
  verschachtelte oder freie Felder (Metriken einer Kachelgruppe, vordefinierte Blätter der Tabellenkalkulation,
  Standardwert des JSON-Felds, Abfrage-Modell), in den Masken für Aktionen, Abläufe und Connectoren rund 25 Felder
  (etwa Kopfzeilen einer HTTP-Anfrage oder die Fälle einer Verzweigung). Die übrigen Felder des Seiten-Editors
  haben ein Formular mit dem Ausweg „Als JSON bearbeiten“; ungültiges JSON wird dort am Feld gemeldet.

**Betrieb**

- **Fertige, signierte Abbilder gibt es nur für veröffentlichte Versionen und nur für x86-64.** Ein
  Entwicklungsstand und andere Prozessoren (z. B. ARM) bauen die Software weiter auf dem eigenen Rechner; das braucht
  Zeit, Internet und Platz. Die Abbilder enthalten neben Morfira unveränderte Pakete ihrer Linux-Distribution
  (Fundstellen und Lizenzen: [`THIRD-PARTY-SOURCES.de.md`](./THIRD-PARTY-SOURCES.de.md)). Sie werden einmal zur
  Veröffentlichung gebaut und danach nicht nachgebaut: Sicherheitskorrekturen der Distribution kommen erst mit der
  nächsten Version. Unterstützt wird nur die neueste.
- **Ein Ablauf, der beim Neustart lief, wird abgebrochen** und nicht von selbst wiederholt; Schritte vor dem Abbruch
  können gewirkt haben. In der Lauf-Übersicht steht er mit Grund.

**Benutzer, Rechte und Sitzung**

- Rechte gibt es **je App, Seite und Element** und **je Zeile** über eine Regel am Datenmodell (jede Person sieht
  nur ihre Zeilen; die Datenbank setzt das durch). **Nicht je Feld.** Besucher einer öffentlichen App sehen eine
  Tabelle mit Zeilenregel leer.
- Die **Auskunft zu einer Person** (Verwaltung › Einstellungen) nennt Fundstellen über alle Apps, keine Inhalte,
  und beruht auf einer Textsuche: Andere Schreibweisen, Verweise auf einen Personen-Datensatz und frühere Werte in
  Historie, Papierkorb und Archiv findet sie nicht; Notizen und Agenten im Core sind nicht enthalten.
- Die Anmeldung liegt **im Speicher des Browsers** (nicht in einem Cookie) und gilt höchstens 24 Stunden. Nach
  60 Minuten Untätigkeit wird abgemeldet (einstellbar); die Untätigkeit misst der Browser, nicht der Server.
- Ein **zweiter Faktor** (Code aus einer Authenticator-App) lässt sich für lokale Konten einrichten, ist aber
  freiwillig: Erzwingen lässt er sich nicht, und Wiederherstellungscodes gibt es nicht — ein verlorenes Telefon setzt
  ein Administrator zurück. Bei OIDC und LDAP liegt der zweite Faktor beim Anmeldedienst.
- Weitere Sicherheitsgrenzen: [`SECURITY.de.md`](./SECURITY.de.md#bekannte-grenzen-dieser-vorschau).

**KI und Agenten**

- **KI-Antworten können falsch sein.** Die Chat-Oberflächen sagen das in einem festen Hinweis. Was ein Assistent
  oder ein fremder Agent in einen Datensatz schreibt, trägt in Tabelle und Historie das Etikett „KI“, bis ein Mensch
  den Datensatz bearbeitet; E-Mails mit KI-Anteil bekommen einen Vermerk (abschaltbar). Eine Notiz, in die Text aus
  der Schreibhilfe oder aus einem KI-Vorschlag übernommen wurde, trägt dauerhaft „mit KI-Hilfe“. **Nicht
  gekennzeichnet** sind: Werte, die ein KI-Schritt innerhalb einer Aktion oder eines Ablaufs schreibt (sie gelten
  als vom Auslöser geschrieben), einzelne Feldwerte, und Text, den jemand aus einem anderen Programm einfügt.
- **Ab Werk fragt der Assistent einer neuen App vor jeder Aktion nach.** In den Einstellungen der App lässt sich
  das ausschalten; dann führt er einfache Aktionen sofort aus, und nur Löschen und Aktionen mit Außenwirkung
  verlangen eine Bestätigung. Apps, die vor dieser Werkseinstellung angelegt wurden, behalten ihre. Er steht jeder Person mit Bearbeiter-Rolle zur Verfügung, sobald eine Seite der App Aktionen
  anbietet. Seine Datenänderungen lassen sich je Lauf zurücknehmen. Dasselbe gilt für den Bau-Assistenten der Admins
  und für fremde Agenten mit dem Recht, Aktionen auszulösen.
- **Abläufe schreiben ohne Freigabe**, wenn ihr Autor keinen Freigabe-Schritt davorsetzt; der Editor weist nur vor
  Schritten mit Außenwirkung darauf hin. Die Datenänderungen eines Laufs lassen sich in der Verwaltung zurücknehmen
  (Betrieb › Läufe) — nicht aber, was der Lauf nach außen getan hat (E-Mail, Aufruf einer Schnittstelle).
- **Belege im Core sind befristet:** Agentenläufe, Werkzeugaufrufe und entschiedene Freigaben werden nach 90 Tagen
  gelöscht. Wer eine Freigabe entschieden hat, hält Morfira dauerhaft im Audit-Log fest — ohne den Inhalt der Aktion,
  und nicht für Freigaben, die verfallen sind. Die Fristen lassen sich in den Core-Einstellungen ändern
  (`approval_retention_days`, `agent_run_retention_days`, `log_retention_days`).
- **Kosten:** Die Tagesgrenze der Instanz (ab Werk 10 Millionen Tokens, sperrt bei Erreichen) zählt Tokens, keine
  Beträge. Eine Grenze in Geld setzen Sie in der Verwaltung unter Betrieb › KI-Verbrauch.
- Freigaben und ihre Grenzen: [`SECURITY.de.md`](./SECURITY.de.md#was-morfira-absichert--und-wie-weit).

**Sprache und Barrierefreiheit**

- **Deutsch und Englisch.** Oberfläche, Meldungen, Einstellungen der Elemente, Hilfe, Vorlagen, diese Doku,
  Installer und Betriebsskripte gibt es in beiden Sprachen; die Sprache wählt jede Person selbst, die Vorgabe setzt
  die Instanz (`install.sh --lang de|en`). Diktat und Vorlesen folgen der Sprache der Person (je eine Stimme für
  Deutsch und Englisch).
- **Barrierefreiheit ist nur automatisch geprüft.** Ein Regelsatz hält im Quelltext fest, dass keine neuen
  Befunde hinzukommen (171 bestehende sind erfasst und noch offen), und eine automatische Prüfung läuft über
  Anmeldung, Bestätigungsdialog, Formular, Tabelle und Navigations-Einstieg. **Nicht geprüft** sind: die Bedienung
  mit einem Vorleseprogramm, die vollständige Bedienung mit der Tastatur, der Kontrast der fertigen Oberfläche,
  Zoom, und Apps, die Sie selbst bauen.

## Was nach außen geht

Vollständig für das Bündel ab Werk. Die fest im Quelltext stehenden Adressen halten zwei Wächter fest
(`morfira-apps/apps/backend/src/__tests__/aussenaufrufe-ab-werk.test.ts`,
`morfira-core/backend/tests/test_aussenaufrufe_ab_werk.py`); kommt eine dazu, gehört sie hierher.

**Im laufenden Betrieb, ohne dass jemand etwas einrichtet:**

- **Update-Prüfung** — Apps und Core fragen `UPDATE_FEED_URL` (Vorgabe: die GitHub-Releases dieses Repositorys)
  für die Betriebsübersicht und den Betriebs-Check — solange die Verwaltung offen ist, höchstens alle fünf Minuten.
  Übertragen wird nur die Anfrage selbst, keine Daten der Instanz. **Abschalten:** `UPDATE_FEED_URL=off` in der
  `.env` — dann fragt niemand, und die Übersicht sagt „abgeschaltet“.

**Nur, wenn es eingerichtet oder benutzt wird:**

- **Sprachmodelle aus der Cloud** — nur über eine KI-Verbindung, die ein Admin anlegt (OpenAI, Anthropic,
  OpenRouter …). Verbindungen werden als lokal oder extern eingestuft.
- **Texterkennung in anderen Sprachen als Deutsch und Englisch** — deren Sprachdaten lädt tesseract.js beim ersten
  Gebrauch vom CDN (jsdelivr). Deutsch und Englisch liegen bei; eigene Ablage über `TESSERACT_LANG_PATH`.
- **Zusatzdienste laden beim ersten Start ihr Modell von Hugging Face:** der Einbettungs-Dienst
  (`docker-compose.morfira.embedder.yml`, Vorgabe `intfloat/multilingual-e5-small`, 471 MB) und die Transkription
  (`docker-compose.morfira.diktat.yml`, Vorgabe `Systran/faster-whisper-small`, 464 MB, dazu die beiden Stimmen
  zum Vorlesen, Deutsch und Englisch, zusammen 127 MB; danach offline über `HF_HUB_OFFLINE`).
- **Was eine App selbst anspricht** — HTTP-Connectoren, Datenquellen, E-Mail-Postfächer, Web-Push, Webhooks: nur
  die Adressen, die ein Admin einträgt.

**Beim Bau aus dem Quelltext** (`docker compose … up --build`, `scripts/install.sh`, `scripts/upgrade.sh`):
Basis-Abbilder (Docker Hub, ghcr.io), Pakete (npm, PyPI) und für den E-Rechnungs-Prüfdienst die KoSIT-Dateien von
GitHub.

Mit einem lokalen Modell verlassen die **Nutzdaten** das Haus nicht. Cloud-Modelle lassen sich je Anwendungsfall
wählen: [`docs/ABGESTUFTE-SOUVERAENITAET.de.md`](./docs/ABGESTUFTE-SOUVERAENITAET.de.md).

## Betrieb

> Der Produktionsweg funktioniert, ist aber **noch nicht für Betriebe ohne Betreuung** gedacht (siehe
> Einschränkungen).

**Installation für den Betrieb** mit lokalen Konten (ohne externen Anmeldedienst):

```bash
./scripts/install.sh --lang de                         # fragt Adresse, Anmeldeweg (Vorgabe: konten), Modell,
                                                       # Tagesgrenze und Einbettung; baut und startet
./scripts/konto-anlegen.sh <login> --admin --superadmin  # das erste Konto, Passwort wird verdeckt abgefragt
```

Der ganze Weg in einem Zug — installieren, erster Tag, sichern, aktualisieren, Störungen — steht im
[**Betriebshandbuch**](./docs/BETRIEBSHANDBUCH.de.md).

`install.sh` nutzt das Produktions-Overlay (`docker-compose.morfira.prod.yml`): echte Anmeldung, harte
Start-Wächter, Dev-Login gesperrt. Es meldet „abgeschlossen“ nur, wenn alle Dienste gesund sind. Als Anmeldeweg
gehen auch OIDC und LDAP (`APPS_AUTH_PROVIDER`).

**Sprache und Region:** `--lang de|en` wählt die Sprache der Instanz — die Vorgabe für alle, die keine eigene
gewählt haben, und die Sprache der Betriebsskripte. Ohne die Option entscheidet die Spracheinstellung der Shell
(`de_…` → Deutsch, sonst Englisch). `--region XX` setzt das Land für Datum, Zahlen und Beträge (z. B. `AT`,
`US`); ohne die Option nimmt `install.sh` das Land aus der Spracheinstellung. Beides steht danach in der `.env`
(`MORFIRA_DEFAULT_LOCALE`, `MORFIRA_REGION`) und lässt sich dort später ändern —
[`docs/BACKUP-UPGRADE.de.md`](./docs/BACKUP-UPGRADE.de.md#sprache-und-region-der-instanz).

- **HTTPS:** `./scripts/enable-tls.sh` stellt eine laufende Instanz auf TLS um (Caddy davor; Domain ⇒ Let's
  Encrypt, IP oder interner Name ⇒ eigene CA) — [`docs/HTTPS.de.md`](./docs/HTTPS.de.md).
- **Sicherung, Wiederherstellung, Update:** `scripts/backup.sh`, `scripts/restore.sh`, `scripts/upgrade.sh`
  (mit automatischem Rückweg, wenn die neuen Dienste nicht gesund werden) —
  [`docs/BACKUP-UPGRADE.de.md`](./docs/BACKUP-UPGRADE.de.md). Schlüsselwechsel:
  [`docs/SECRETS-ROTATION.de.md`](./docs/SECRETS-ROTATION.de.md).
- **Eigene Einbettung für die Wissensbasis:** `./scripts/enable-embedder.sh` — ohne ihn zählt der Test-Embedder
  nur Buchstaben. Modellwahl: [`docs/LOKALES-MODELL.de.md`](./docs/LOKALES-MODELL.de.md).
- **E-Mail mit Microsoft 365** (OAuth2 für IMAP und SMTP): [`docs/MAIL-OAUTH2-M365.de.md`](./docs/MAIL-OAUTH2-M365.de.md).
- **REST-APIs mit verbundenem Konto und aus Vorlagen** (Jira Cloud, Microsoft Graph — ungeprüft gegen die
  Dienste): [`docs/CONNECTOR-OAUTH2-KONTO.de.md`](./docs/CONNECTOR-OAUTH2-KONTO.de.md),
  [`docs/CONNECTOR-VORLAGEN.de.md`](./docs/CONNECTOR-VORLAGEN.de.md).

**Konfiguration:** Alle Werte stehen in der `.env` (Vorlage: [`.env.morfira.example`](./.env.morfira.example)).
Wichtig: `APPS_HTTP_PORT`/`CORE_HTTP_PORT` (Vorgabe 8081/8091), `APPS_HTTP_BIND`/`CORE_HTTP_BIND` (ohne
Produktions-Overlay `127.0.0.1`), `APPS_AI_BACKEND_MODEL` (Ersatzmodell, solange kein Standardmodell eingestellt
ist), `UPDATE_FEED_URL`. Die Datenbank ist nur im internen Netz des Bündels erreichbar.

## Mitmachen

- **Beitragen:** [`CONTRIBUTING.de.md`](./CONTRIBUTING.de.md) — Entwicklungsumgebung, Gates, Regeln und wie Beiträge
  übernommen werden.
- **Sicherheitslücken** bitte vertraulich melden: [`SECURITY.de.md`](./SECURITY.de.md).
- **Verhaltenskodex:** [`CODE_OF_CONDUCT.de.md`](./CODE_OF_CONDUCT.de.md).
- Manche technischen Kennungen (Exportformat, Datenbankfunktionen, Variablen) tragen aus Kompatibilitätsgründen
  einen älteren Namen.
- **„ADR 0311“, „Core ADR-018“ und ähnliche Angaben** in Kommentaren und Dokumenten sind Kennungen interner
  Entscheidungsnotizen. Diese Notizen sind nicht veröffentlicht; die Kennung hilft nur, zusammengehörige Stellen im
  Quelltext wiederzufinden. Was eine Regel verlangt, steht jeweils an der Stelle selbst oder in
  [`docs/ARCHITEKTUR.de.md`](./docs/ARCHITEKTUR.de.md).
- **„Spike V3“, „E8“, „B6“, „F2“ und ähnliche Kürzel** stammen aus derselben internen Planung: Spikes sind
  Messungen oder Versuche vor einer Entscheidung, die Buchstaben-Kennungen nummerieren Entscheidungen, Befunde und
  Lücken. Sie sind wie die ADR-Nummern nur Kennungen; was gemessen oder entschieden wurde, steht an der Stelle selbst.

## Lizenz

Apache License 2.0 — [`LICENSE`](./LICENSE), [`NOTICE`](./NOTICE). Lizenzen der Abhängigkeiten:
[`morfira-apps/docs/LICENSES.de.md`](./morfira-apps/docs/LICENSES.de.md).

**Gewährleistung und Haftung.** Morfira wird unentgeltlich überlassen, so wie es ist. Die Apache-Lizenz schließt
Gewährleistung (Abschnitt 7) und Haftung (Abschnitt 8) aus, soweit das Gesetz es zulässt; zwingende gesetzliche
Haftung, etwa für Vorsatz und grobe Fahrlässigkeit, bleibt unberührt. Maßgeblich ist der englische Lizenztext in
[`LICENSE`](./LICENSE); dieser Absatz fasst ihn nur zusammen. Was an dieser Vorschau bekannt unfertig ist, steht unter
[Bekannte Einschränkungen](#bekannte-einschränkungen-dieser-vorschau) und in
[`SECURITY.de.md`](./SECURITY.de.md#bekannte-grenzen-dieser-vorschau).

### Name und Marke

„Morfira“ ist als Marke beim Deutschen Patent- und Markenamt angemeldet. Die Apache-Lizenz erlaubt, den Code zu
nutzen, zu ändern und weiterzugeben. Rechte am Namen „Morfira“ räumt sie nicht ein (Abschnitt 6 der Lizenz). Das
Logo steht gar nicht unter der Apache-Lizenz; seine Bedingungen stehen in der [`NOTICE`](./NOTICE). Geänderte
Fassungen dürfen nicht unter dem Namen „Morfira“ oder einem verwechselbaren Namen verbreitet werden; unveränderte
dürfen ihn tragen. Den Namen beschreibend zu nennen, etwa „beruht auf Morfira“ oder „für Morfira“, ist ausdrücklich
in Ordnung.

### Unterstützen

Wer das Projekt unterstützen möchte, kann über [Ko-fi](https://ko-fi.com/morfira) etwas geben. Das ist freiwillig
und ohne Gegenleistung: Software, Updates und Sicherheitskorrekturen sind für alle gleich und zur selben Zeit da,
und eine Unterstützung bringt keinen Vorrang bei Fragen oder Wünschen. Sie ist keine steuerlich absetzbare Spende;
eine Zuwendungsbestätigung gibt es nicht.

### Impressum

Impressum / Legal notice: <https://morfira.de/impressum.html>
