[English](README.md) · **Deutsch**

# Sicht-Kanal des Prüfstands

Der Prüfstand misst sonst nur, **ob** ein Bau funktioniert. Der Sicht-Kanal misst daneben, **wie es
aussieht** (ADR 0481). Er ist **in der Vorgabe aus**, weil jedes Bild drei
Modellaufrufe kostet.

Je App fotografiert er jede Seite (bis zum Deckel) in den beiden Formaten des Blicks, Desktop 1440 × 900
und Tablet 820 × 1180. Daraus entstehen vier Teilwerte. Keiner davon geht in „bestanden“ ein, alle
stehen im Bericht neben den Funktionspunkten:

| Teilwert | Woher | Kostet |
|---|---|---|
| **Sicht-Wert** | Jedes Bild wird dreimal gegen die Prüfliste bewertet, dann der Median je Punkt und je Summe. | 3 Modellaufrufe je Bild |
| **Kennzahlen** | Das Export-Bündel, ausgezählt (`kennzahlen` in `scripts/pruefstand-sicht.mjs`): Seiten ohne Kopf, Spalten ohne Format, Kacheln ohne Ziel … — dazu zwei eigene (ADR 0487, unten) | nichts |
| **Linter** | Die Zahl der Befunde von `collectDesignProblems`, also dieselbe Regel wie Probleme-Panel und `check_app`. | nichts |
| **Geometrie** | Der Messcode des Blicks (`rohMessung`, `bewerteBlick`) im selben Seitenaufruf wie das Foto. Er findet Leerfläche, doppeltes Scrollen, Angeschnittenes. | nichts |

Leerraum ist **kein** Punkt des Bild-Urteils. Das Modell sah ihn in Spike V3 an drei von vier Stellen
nicht (Auflage 3), darum misst ihn die Geometrie.

## Aufruf

Zugangsdaten wie beim Prüfstand: `pruefstand/.env` oder Umgebung, nie in der Befehlszeile.

```bash
# nach jedem Bau-Fall die gebaute Wegwerf-App ansehen (vor dem Aufräumen)
node scripts/pruefstand.mjs --fall O1-formate-aus-datenmodell --sicht

# bestehende Apps ohne Bau-Lauf, z. B. für einen Ausgangswert (nur Bild-Urteile kosten)
node scripts/pruefstand.mjs --sicht-nur --app dach,laden,arch,elektro,physio

# Trockenlauf: alles außer dem Modellaufruf. Die Urteile kommen aus einer Aufzeichnung, sonst
# antwortet der Stellvertreter (misst nichts, so im Bericht vermerkt)
node scripts/pruefstand.mjs --sicht-nur --app laden,dach --trocken --sicht-pruefliste 1

# Paarvergleich: gleichnamige Bilder zweier Ordner, je Paar zwei Aufrufe in vertauschter Reihenfolge
node scripts/pruefstand.mjs --sicht-paar <ordner-vorher> <ordner-nachher>

# zwei Sicht-Berichte desselben Stands vergleichen (ohne Anmeldung, ohne Modell)
node scripts/pruefstand.mjs --sicht-vergleich <a.json> <b.json>
```

| Schalter | Vorgabe | Bedeutung |
|---|---|---|
| `--sicht-laeufe` | 3 | Urteile je Bild (Median) |
| `--sicht-deckel` | 15 | höchstens so viele Seiten je App; der Rest steht als „nicht fotografiert“ im Bericht |
| `--sicht-ansichten` | `desktop,tablet` | Formate |
| `--sicht-pruefliste` | höchste | Fassung der Prüfliste |
| `--sicht-modell` | Standardmodell des Bau-Assistenten | Modell-Referenz, z. B. `@anthropic/claude-sonnet-5-5` |
| `--sicht-urteile` | `pruefstand/sicht/aufzeichnung-v3` | Aufzeichnung für `--trocken` |
| `--sicht-fortsetzen` | — | Ordner `pruefstand/berichte/sicht-<zeit>` eines abgebrochenen `--sicht-nur`-Laufs: die schon bezahlten Urteile kommen aus dessen Journal (ADR 0499) |
| `PRUEFSTAND_SICHT_PAUSE_MS` | 2500 | Mindestabstand zwischen zwei Seitenaufrufen (Ratenbremse 120/min) |

Voraussetzungen: `pnpm install`. Für die Linter-Zahl braucht es zusätzlich `pnpm build`, denn sie kommt
aus `packages/builder-shared/dist`. Fehlt der Build, sagt der Prüfstand das und lässt nur die Linter-Zahl
weg. Bericht und Rohdaten landen in `pruefstand/berichte/` (ignoriert), die Fotos in `…/sicht-<zeit>/`.

**Aufrufe vorher abschätzen:** Seiten × Ansichten × Läufe. Die fünf Demo-Apps haben 56 Seiten. Mit
beiden Ansichten und drei Läufen sind das 336 Aufrufe.

## Schutz

- **Kein KI-Schlüssel im Prüfstand.** Er schickt jedes Bild an `POST /api/admin/pruefstand/sicht-urteil`
  (nur Admins). Der Server ruft das Modell über die LLM-Fassade, also mit Kontingent, Freigabe und
  Verbrauchszeile (`ai_usage`, Art `sicht`). Kosten und Tokens stehen im Bericht.
- **PII-Schutz an ⇒ kein Bild** (E4). Vor dem ersten Urteil fragt der Prüfstand
  `GET /api/admin/pruefstand/sicht`. Ein Bild geht nur hinaus, wenn die Verbindung personenbezogene
  Muster nicht behandelt (lokal oder ausdrücklich `off`) **und** Dateien annimmt. Sonst setzt der
  Bericht die Urteile aus und nennt den Grund. Der Server prüft dasselbe noch einmal
  (`422 AI_FILES_BLOCKED`).
- Der Browser lädt nur den Ursprung der Instanz, wie der Blick.
- **Freigabe:** Das Bild-Urteil braucht keine App-Freigabe für die KI-Verbindung (Admin-Messinstrument,
  ADR 0492). Status und Urteil prüfen dasselbe — meldet der Status „erlaubt“, läuft das Urteil.
- **Laut statt still (ADR 0492):** Jede 4xx außer 429 bricht den Kanal nach dem ersten Aufruf ab
  (⚠️-Zeile im Bericht, Exit-Code 1). Bei 429 wartet der Prüfstand auf `Retry-After` und fragt erneut.
  Eine an der Ausgabegrenze unvollständige Antwort zählt nicht und steht als „Ausgabegrenze“ im Bericht
  (ADR 0496 — `abgeschnitten` ist der Befund-Code für Inhalt, der im Bild angeschnitten ist).
  Das Urteil läuft ohne eigenes Nachdenken des Modells (Sonnet 5.5: `between_tools`); Sicht-Werte aus
  Läufen davor sind damit nicht vergleichbar.
- **Kein Urteil geht still verloren (ADR 0499).** `--sicht-nur` schreibt jede Modellantwort sofort in
  `sicht-<zeit>/urteile.jsonl` und Bericht/JSON nach jeder App als **Zwischenstand**. Nach einem Abbruch
  setzt `--sicht-fortsetzen <ordner>` den Lauf fort; Urteile aus dem Journal kosten keinen neuen Aufruf
  (gilt nur bei gleicher Prüfliste und gleicher `--sicht-modell`-Wahl, und nur für denselben Stand der
  Apps). Eine **unlesbare** Antwort wird je Lauf einmal neu gefragt; bleibt sie unlesbar, steht sie als
  „ohne Urteil“ im Bericht. Zitiert ein Beleg gerade Anführungszeichen wörtlich (`near "$"`), werden genau
  diese Zeichen maskiert und die Antwort gelesen — jeder andere Formfehler bleibt unlesbar. Ein
  **abgestürzter Tab** („Page crashed“) wird einmal in einem neuen Kontext fotografiert; scheitert auch
  das, nennt der Bericht das Bild („nicht entstanden“).

## Die Prüfliste

`pruefliste-v<N>.json` ist versioniert. **Ein Wert ist nur innerhalb derselben Version und desselben
Modells vergleichbar**, darum nennt der Bericht beides.

- **Version 1** ist die Liste aus Spike V3, Wort für Wort. Gegen sie sind die zwölf Aufzeichnungen in
  `aufzeichnung-v3/` entstanden. Sie misst Mängel, nicht Gestaltung: Die nur konfigurierte Seite
  erreichte 20 von 25 und alle Pflichtpunkte, das Zielbild 20–22 (Spike §5a).
- **Version 2** ist die Liste der Messungen M1–M5: 20 Pflichtpunkte mit Gewicht (Summe 33), Antworten
  `ja`/`teilweise`/`nein`/`n/a` und vier Skalen. `dichte` entfällt, Leerraum misst die Geometrie.
- **Version 3** (ADR 0501, GaLaBau-Demo GL17) ist Version 2 mit einem Satz mehr in `L3` und in der
  Befund-Erklärung: Der Wartezustand einer Liste („Wartet auf einen Wert“, graue Sanduhr, ADR 0498) ist
  kein Fehlerband. In M5 drückte er `angebote@tablet` und `stunden-auftrag@tablet`. Sie ist jetzt die
  Vorgabe; wer mit M1–M5 vergleicht, misst mit `--sicht-pruefliste 2`.

**Sicht-Wert** heißt: gewichtete Pflichtpunkte über alle bewerteten Punkte, in Prozent. `ja` zählt 1,
`teilweise` ½, `nein` 0. `n/a` und „nicht bewertet“ zählen weder im Zähler noch im Nenner. Eine Antwort,
die kein JSON ist oder eine andere Fassung nennt, ist ein ungültiger Lauf und fällt aus dem Median. Ein
einzelner Punkt mit unbekanntem Wert fällt nur selbst heraus.

**Abdeckung** (ADR 0499) steht daneben: der Anteil des Gewichts (33), der bewertet wurde. Weil `n/a` aus
dem Nenner fällt, erreicht eine fast leere Seite einen hohen Sicht-Wert auf wenigen Punkten — in M1
`/aw-elektro/meine-aufgaben` 97,2 % bei 54,5 % Abdeckung (Mittel der Seiten: 75–81 %). Eine andere
Wertung (`n/a` als ½, Mindestnenner, Glättung) wurde an den 153 gespeicherten M1-Urteilen nachgerechnet
und **nicht** übernommen: Keine trennt Ausgangsstand und Referenz im Verhältnis zur Streuung besser
(Zahlen in ADR 0499). Die Wertung bleibt, alte Werte bleiben vergleichbar.

### Warum Version 2 „ordentlich“ von „gestaltet“ trennen soll — und was davon belegt ist

Belegt ist das **nicht**, denn das braucht Läufe mit einem Modell. Was es gibt, ist ein Argument und
eine Hand-Einschätzung der V3-Bilder.

17 der 33 Gewichtspunkte (in der Datei `gestaltung: true`) hängen an Bausteinen, die reine
Konfiguration heute nicht hergibt: Hauptaktion rechts im Seitenkopf, ein Flächen-Kanon mit Kartenkopf,
Kachel mit Unterzeile, Ton und Ziel, Status nach Bedeutung gefärbt, Akzent an jedem Knopf, ein
gefüllter Knopf je Karte. Das sind genau die Lücken, die Spike V1 als „geht heute nicht“ gefunden hat
(P1–P4). Eine nur konfigurierte Seite verliert sie also, das Zielbild nicht.

Hand-Einschätzung derselben Bilder, an denen Version 1 nicht trennte (eigener Blick, **keine
Messung**):

| Bild | v1 (Spike, gemessen) | v2 (von Hand eingeschätzt) | verloren an |
|---|---|---|---|
| `/arch/start` nach V1 (nur Konfiguration) | Skalen 20 · Pflicht 13/13 | ≈ 26/33 ≈ 79 % | Kacheln ohne Unterzeile und Ziel, nur die Ziffer farbig; Tabellen-Titel als lose Zeile; zwei gefüllte Knöpfe im Kopf |
| Mockup „sachlich“ (Zielbild) | Skalen 20–22 · Pflicht 12–13/13 | ≈ 32/33 ≈ 97 % | ein Wert doppelt in einer Kachel (der V3-Fund) |
| `/elektro/materialstamm` nach V1 | Skalen 14–17 · Pflicht 7/11 | ≈ 16,5/26 ≈ 63 % | Knopf blau statt Akzent, nicht im Kopf; Menü gemischt; Filterzeile, Löschen je Zeile, Spaltenkopf angeschnitten |
| Mockup Materialstamm „weich“ | Skalen 20–21 · Pflicht 11/11 | ≈ 24,5/26 ≈ 94 % | Hauptaktion in der Karte statt im Seitenkopf |

Ob ein Modell die Liste so liest, zeigt erst der Lauf (b) unten.

## Was erst mit einem echten Modell geht

Die Befehle sind startbereit. Sie kosten Modellaufrufe und laufen darum nur auf ausdrückliche Anweisung.

- **(a) Ausgangswert** über die fünf Demo-Apps: `--sicht-nur --app dach,laden,arch,elektro,physio`
  gegen die Instanz, sobald sie diesen Stand trägt. Das sind 56 Seiten × 2 Ansichten × 3 Läufe = **336 Aufrufe**.
- **(b) Stabilität:** denselben Befehl zweimal, dann `--sicht-vergleich <erster>.json <zweiter>.json`.
  Die Abnahme (höchstens ein Punkt Unterschied je Bild) prüft der Vergleich selbst. Kosten: zweimal (a).
- **(c) Paarvergleich** Vorher/Nachher an den V1-Bildern: `--sicht-paar <vorher> <nachher>` mit den
  Seiten aus Spike V1 (`/arch/start`, `/elektro/materialstamm`), je Desktop und Tablet. Das sind 4 Paare ×
  2 Reihenfolgen = **8 Aufrufe**. Erwartet wird in jedem Paar „zweites“ besser.
- **(d) Seitenarten vorher/nachher** (ADR 0487): der Bau-Fall `S1-seitenarten`
  (kleine App mit Datenmodell, Auftrag: Start-, Auftrags- und Kunden-Seite) je dreimal gegen ein Backend
  vom Stand **vor** ADR 0487 und dreimal gegen eines **danach** — der Fall und dieser Prüfstand bleiben
  in beiden Durchgängen die neuen, nur das Backend (Prompt, Werkzeugbeschreibung, Hilfe) wechselt:

  ```bash
  node scripts/pruefstand.mjs --fall S1-seitenarten --wiederholungen 3 --erzwingen \
    --sicht --trocken --sicht-ansichten desktop
  ```

  `--trocken` lässt das Bild-Urteil weg (es misst die Seitenform nicht), Kennzahlen, Linter und Geometrie
  laufen trotzdem. Zu vergleichen: `seiten_rezept_jeder_kopf` und `kpi_ohne_ziel` (sollen sinken),
  `elementtypen_benutzt` (soll steigen), `seiten_ohne_kopf` (darf steigen — eine Seite ohne Kopf bekommt
  ab Generation 2 den Seitentitel) und die Funktionspunkte (bleiben grün). `--erzwingen` schreibt
  `pruefstand/stand.json` fort.

- **(e) Mit und ohne Bild für den Bau-Assistenten** (ADR 0490): derselbe Bau-Fall
  einmal über eine Verbindung, die Bilder bekommt, und einmal über eine sonst gleiche, die keine bekommt.
  Kein eigener Schalter (E4) — der Unterschied ist die Datei-Regel der Verbindung. Vorher unter
  „KI & Wissen › KI-Modelle › Verbindungen“ zwei Verbindungen mit demselben Schlüssel anlegen, beide
  PII-Aktion `off`: `<mit-bild>` mit Dateien `allow`, `<ohne-bild>` mit Dateien `block`. Geurteilt wird in
  beiden Läufen über `<mit-bild>`; die Instanz braucht den Dienst „Blick“ (`scripts/enable-blick.sh`).

  ```bash
  node scripts/pruefstand.mjs --fall S1-seitenarten --wiederholungen 3 --erzwingen \
    --modell @<mit-bild>/claude-sonnet-5-5 --sicht --sicht-modell @<mit-bild>/claude-sonnet-5-5
  node scripts/pruefstand.mjs --fall S1-seitenarten --wiederholungen 3 --erzwingen \
    --modell @<ohne-bild>/claude-sonnet-5-5 --sicht --sicht-modell @<mit-bild>/claude-sonnet-5-5
  node scripts/pruefstand.mjs --sicht-vergleich <mit>.json <ohne>.json
  ```

  Erwartet: Sicht-Wert mit Bild höher, Funktionspunkte gleich; Kosten je Lauf stehen im Bericht. Im
  Lauf-Protokoll trägt jeder `look_at_page`-Eintrag mit Bild `bilder: n` — fehlt das im Lauf „mit
  Bild“, hat das Modell nicht hingesehen oder die Verbindung keine Bilder bekommen (Grund im Ergebnis).

**Zwei Kennzahlen über `zaehlen.py` hinaus (ADR 0487).** `seiten_rezept` zählt nur Seiten, die mit
einem **Text** beginnen und Kacheln tragen. Tauscht der Assistent bloß den Text-Kopf gegen den
Seitenkopf, sänke sie, ohne dass sich die Seite ändert. `seiten_rezept_jeder_kopf` zählt dieselbe Form
mit jedem Kopf (`text`, `markdown`, `page-header`), `kpi_ohne_ziel` die Kacheln ohne Klickziel. Als Ziel
zählt seit ADR 0484 auch `url` (`zaehlen.py` kennt nur `href`/`link`). Über die fünf Demo-Bündel ändert
das nichts: 16 und 16 Rezept-Seiten, 53 von 53 Kacheln ohne Ziel.
