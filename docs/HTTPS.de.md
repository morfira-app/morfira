[English](HTTPS.md) · **Deutsch**

# HTTPS für Morfira

> **Kurzfassung:** `scripts/enable-tls.sh` ausführen, Namen angeben, fertig. Im LAN einmalig das
> Wurzelzertifikat auf den Arbeitsplätzen importieren.

## Warum das nicht optional ist

Ohne TLS kostet der Betrieb zweierlei:

**1. Alles reist im Klartext.** Anmeldedaten, Session-Token, Datensätze — wer im selben Netz
mitliest, liest mit. Im Heimnetz mag das tragbar erscheinen; auf einer Kundeninstanz ist es ein
Befund, und nach DSGVO Art. 32 (Verschlüsselung als Stand der Technik) ein schwer zu
verteidigender.

**2. Der Browser sperrt Funktionen.** Eine Reihe von Web-APIs ist auf **Secure Contexts**
beschränkt — HTTPS oder `localhost`, sonst existieren sie schlicht nicht. Am 2026-08-12 fiel das
in dieser Suite auf: Unter einer LAN-Adresse ohne HTTPS (`http://<ip>:8081`) warf der Flow-Editor bei **jedem**
Hinzufügen eines Schritts (`crypto.randomUUID is not a function`), Aktionen und Workflows waren
nicht bearbeitbar, und vier Kopieren-Knöpfe taten still nichts. Die Rückfallebenen aus PR #103
halten die Oberfläche funktionsfähig — sie ändern aber nichts an Punkt 1, und die nächste
Secure-Context-API bringt dasselbe Problem zurück.

## Einschalten

```bash
scripts/enable-tls.sh
```

Das Skript fragt, unter welchem Namen die Instanz erreichbar sein soll, passt die davon abhängigen
Einstellungen an (`APPS_CORS_ORIGIN`, `FRONTEND_URL`, bei Bedarf `OIDC_REDIRECT_URI`) und fährt den
Stack mit dem TLS-Overlay hoch. Danach sind die HTTP-Ports der Frontends **nicht mehr**
veröffentlicht — der Proxy ist der einzige Eingang, sonst bliebe der offene Weg daneben bestehen.

**Die vorhandene Zusammensetzung bleibt erhalten.** Das Skript liest an den laufenden Containern ab,
mit welchen Compose-Dateien die Instanz gestartet wurde, und legt das TLS-Overlay obendrauf. Das ist
kein Detail: Das prod-Overlay setzt `AUTH_PROVIDER` auf `oidc` und sperrt den lokalen Login. Würde
es beim TLS-Start blind dazugeschaltet, käme man auf einer Instanz ohne konfigurierten
Identitätsanbieter nicht mehr hinein — der Startup-Guard verweigerte sogar den Start.

Nicht-interaktiv:

```bash
scripts/enable-tls.sh --site morfira.example.com --email betrieb@example.com
```

## Die zwei Fälle

### A — Domainname (Kundeninstanz mit DNS)

`morfira.example.com` ⇒ Caddy holt ein Zertifikat von **Let's Encrypt** und erneuert es selbst.
Voraussetzung: Der Name zeigt auf die Instanz, und **Port 80 und 443 sind von außen erreichbar**
(Port 80 braucht die ACME-Prüfung, auch wenn danach alles auf 443 läuft).

Nichts weiter zu tun — Browser vertrauen dem Zertifikat ab dem ersten Aufruf.

### B — IP oder interner Name (LAN ohne Domain)

`192.168.0.10` oder `morfira.internal` ⇒ Für solche Namen stellt keine öffentliche CA
Zertifikate aus. Caddy betreibt deshalb eine **eigene CA** und signiert damit selbst.

> **Warum bei einer IP-Adresse `default_sni` im Caddyfile steht.** Die TLS-Erweiterung SNI, mit der
> ein Browser dem Server sagt, welchen Namen er sucht, erlaubt keine IP-Adressen (RFC 6066). Bei
> `https://192.168.0.10` kommt die Anfrage also **ohne Namen** an, und Caddy wüsste nicht, welches
> Zertifikat es vorlegen soll — es bräche den Handshake mit `tlsv1 alert internal error` ab. Die
> Zeile im globalen Block legt den Namen fest, der dann gilt. `scripts/check-caddyfile.sh` prüft
> das mit einem echten Handshake ohne SNI, weil eine reine Syntaxprüfung diesen Fall nicht sieht.

Die Verbindung ist ab sofort verschlüsselt. Damit der Browser sie auch **als vertrauenswürdig**
behandelt — und damit der Secure Context greift —, muss das Wurzelzertifikat einmalig auf jeden
Arbeitsplatz:

```bash
docker compose -f docker-compose.morfira.yml \
               -f docker-compose.morfira.tls.yml \
  cp tls-proxy:/data/caddy/pki/authorities/local/root.crt ./morfira-root.crt
```

> Läuft die Instanz **mit** dem prod-Overlay, gehört `-f docker-compose.morfira.prod.yml` mit in
> die Zeile. `scripts/enable-tls.sh` gibt die passende Zusammensetzung beim Einschalten aus.

Einfacher: Die Instanz bietet die Datei selbst an — `https://<instanz>/morfira-root.crt` (Apps ADR 0425;
der Browser warnt beim ersten Abruf, weil er der CA noch nicht vertraut). „Mein Konto → Agenten“
verlinkt sie bei der Einbindung eines Agenten.

Jedes Gerät findet die Anleitung auch selbst unter `https://<instanz>/geraet-einrichten`, ohne
Anmeldung (Apps ADR 0585). Die Seite erkennt das System, bietet die Datei an und prüft danach, ob
das Gerät der Instanz vertraut. Die Anmeldeseite verlinkt sie.

> **Der Prüfport (Apps ADR 0587).** Ob ein Gerät vertraut, prüft die Seite mit einer Abfrage an
> `https://<instanz>:8443/morfira-pruefung`. Dort legt der Proxy dasselbe Zertifikat vor und
> beantwortet sonst nichts. Firefox merkt sich eine weggeklickte Warnung je Adresse und Port: Die
> Abfrage gelingt nur, wenn das Gerät der Wurzel wirklich vertraut. Der Port muss darum wie 443
> erreichbar sein (Firewall). Ist 8443 auf dem Host belegt, in der `.env` `TLS_PRUEF_PORT` auf
> einen freien setzen; der Proxy nennt die Nummer der Seite selbst. Antwortet der Port nicht
> richtig, warnt der Betriebs-Check.

Der Betriebs-Check (Punkt „Wurzelzertifikat für die Geräte“, Apps ADR 0584) zeigt den
Fingerabdruck, meldet einen Wechsel der CA und bietet einen **Aushang** zum Drucken: Adresse,
QR-Code auf die Datei und Fingerabdruck. Neue Geräte vergleichen mit dem Papier, nicht mit dem
Bildschirm, denn die Datei kommt beim ersten Mal über eine Verbindung, der das Gerät noch nicht
vertraut.

Die Datei `morfira-root.crt` verteilen und importieren:

| System | Weg |
|---|---|
| **Windows** | Doppelklick → *Zertifikat installieren* → *Lokaler Computer* → *Alle Zertifikate in folgendem Speicher* → **Vertrauenswürdige Stammzertifizierungsstellen**. Danach den Browser ganz schließen. Windows zeigt im Zertifikat nur den **SHA-1**-Fingerabdruck; der Aushang nennt ihn darum mit. |
| **macOS** | Doppelklick → Schlüsselbund *System* → Eintrag „Caddy Local Authority …“ öffnen → *Vertrauen* → **Immer vertrauen** |
| **Linux, Programme** (curl, Node, Python) | `sudo cp morfira-root.crt /usr/local/share/ca-certificates/ && sudo update-ca-certificates` |
| **Linux, Chrome/Chromium** | Lesen **nicht** den Systemspeicher, sondern ihren eigenen (NSS). Ein `update-ca-certificates` allein lässt sie weiter warnen: `certutil -d sql:$HOME/.pki/nssdb -A -t "C,," -n morfira -i morfira-root.crt` (Paket `libnss3-tools`), oder in Chrome *Einstellungen → Datenschutz und Sicherheit → Sicherheit → Zertifikate verwalten* als Zertifizierungsstelle importieren. Danach Chrome ganz schließen. |
| **Firefox** (Rechner) | Eigener Speicher: *Einstellungen → Datenschutz & Sicherheit → Zertifikate anzeigen → Zertifizierungsstellen → Importieren*, Haken bei *Dieser CA vertrauen, um Websites zu identifizieren* |
| **Android** | *Einstellungen* → nach „Zertifikat“ suchen, oder *Sicherheit → Verschlüsselung und Anmeldedaten → Zertifikat installieren* → **CA-Zertifikat** → Warnung bestätigen → Datei wählen. Der Weg heißt je Hersteller etwas anders. |
| **Firefox auf Android** | Zusätzlich zum Systemzertifikat: *Einstellungen → Über Firefox* → fünfmal auf das Logo tippen → zurück zu *Einstellungen → Geheime Einstellungen* → **Drittanbieter-CA-Zertifikate verwenden**. So am 2026-12-03 für Spike V6 eingerichtet. |
| **iPhone/iPad** | Datei in Safari laden (landet sie in *Downloads*: in der App *Dateien* antippen) → App *Einstellungen* → oben *Profil geladen*, nach einigen Minuten nur noch unter *Allgemein → VPN und Geräteverwaltung* → *Installieren*. Danach **zusätzlich** *Allgemein → Info → Zertifikatsvertrauenseinstellungen* für das Zertifikat einschalten, sonst bleibt es wirkungslos. Für Push nur die App vom Home-Bildschirm (Safari → Teilen → *Zum Home-Bildschirm*). |

Dieselben Wege zeigt `https://<instanz>/geraet-einrichten` passend zum Gerät (Apps ADR 0585). Am
Gerät geprüft sind Firefox auf Android (2026-12-03, Prüfport 2026-12-04), Chrome unter Linux
(`certutil`, danach Chrome ganz neu starten) und das iPad mit Safari 27.2 samt Push (2026-12-04). Die übrigen Menüpfade folgen der
Dokumentation der Hersteller; Spike V2 geht sie am Gerät nach.

Danach ist die Adresse ohne Warnung erreichbar und alle Secure-Context-APIs stehen zur Verfügung.

> **Das Zertifikat ist an das Volume `caddy_data` gebunden.** Wird es gelöscht, erzeugt Caddy eine
> neue CA, und der Import muss auf jedem Gerät wiederholt werden. `scripts/backup.sh` sichert die
> CA mit `BACKUP_GPG_RECIPIENT` **verschlüsselt** (`tls_ca.tgz.gpg`, Apps ADR 0586), ohne gar nicht:
> Ihr privater Schlüssel stellt Zertifikate für jede Adresse aus, denen die Geräte vertrauen.
> Zurück mit `scripts/restore-ca.sh` (`docs/BACKUP-UPGRADE.de.md`).
> Einen solchen Wechsel meldet der Betriebs-Check als offenen Punkt, bis ein Admin die neue
> Wurzel bestätigt.

## Zurück auf HTTP

```bash
docker compose -f docker-compose.morfira.yml up -d   # ggf. + -f docker-compose.morfira.prod.yml
```

Ohne das TLS-Overlay veröffentlichen die Frontends wieder ihre HTTP-Ports. `APPS_CORS_ORIGIN` in
der `.env` muss dann von Hand zurückgesetzt werden — sonst weist der Browser jede API-Antwort als
fremde Herkunft ab.

## Betrieb

- **Erneuerung** übernimmt Caddy selbst (Let's Encrypt ~alle 60 Tage, interne CA turnusmäßig).
  Kein Kalendereintrag nötig — das ist der Grund für Caddy statt handgepflegter Zertifikate.
- **Ports:** 80 (Weiterleitung, ACME), 443 und der Prüfport 8443 (`TLS_PRUEF_PORT`, Apps ADR 0587).
- **Logs:** `docker compose … logs tls-proxy --tail 50`. Der häufigste Fehlerfall bei Fall A ist
  ein nicht erreichbarer Port 80 während der ACME-Prüfung.
- **HSTS ist bewusst nicht gesetzt.** Mit einer internen CA sperrte der Header den Browser für
  Monate aus, falls die Instanz je auf HTTP zurückfällt. Bei einer öffentlichen Domain kann man ihn
  im `caddy/Caddyfile` ergänzen — dann aber bewusst und mit Kenntnis der Folgen.
- **Client-Adressen hinter dem Proxy.** Unter HTTPS stehen zwei Stufen vor dem Apps-Backend
  (Caddy → nginx); das Overlay setzt deshalb `TRUST_PROXY_HOPS=2`, sonst hielte das Backend jeden
  Client für Caddy und alle teilten sich **ein** Rate-Limit — ein einzelner sperrte die Anmeldung
  für alle (so lief die Instanz bis 2026-09-24, Apps ADR 0177). Die `2` ist nur sicher, weil Caddy
  ein mitgeschicktes `X-Forwarded-For` verwirft und die Frontend-Ports geschlossen sind; Caddy ist
  darum auf Version und Digest gepinnt. Morfira Core sieht die Client-Adresse in keiner Bauform
  (uvicorn vertraut nur `127.0.0.1`) — sein Limiter zählt vorrangig je Schlüssel.
- **Wächter:** `scripts/check-compose-restart.sh` prüft auch den HTTPS-Pfad — der Proxy ist der
  Eingang, und ein Host-Reboot darf ihn nicht liegen lassen. `scripts/check-compose-haertung.sh`
  prüft Hop-Zahl, geschlossene Ports und die Pinnung.
