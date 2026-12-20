# Element-Wahl (`element-wahl`)

> Welcher Baustein für welchen Zweck — je Baustein wann ja und wann nein (Seitenkopf, Kachel, Kennzahlen-Gruppe, Reiter, Detailkarte, Verlauf, Zustand, Fortschritt) und welche Diagrammform zu welcher Frage gehört.

## Überblick

Falsche Bausteine sind der häufigste Grund, warum eine Seite „generiert“ aussieht. Die Wahl folgt der Frage, die das Element beantwortet. **Was auf eine Seite gehört** — Kopf oder keiner, Kacheln nur mit Ziel, eine Hauptliste — regelt `design.seiten-anatomie`; hier steht, **welcher Baustein** es umsetzt.

**Gliederung, Kennzahlen und Detail — wann ja, wann nein:**

| Baustein | Wann ja | Wann nein |
|---|---|---|
| `page-header` | Die Seite hat eine Hauptaktion oder etwas zu sagen, was ihr Name nicht sagt: Titel, ein Satz Zweck (`description`), höchstens zwei Knöpfe. | Als Überschrift über einer Tabelle — das ist der `title` des Elements. Kein `text`-Element als Seitenkopf; ohne Kopf zeigt die Plattform in der aktuellen Optik den Seitentitel (Regel 1 in `design.seiten-anatomie`). |
| `kpi` | Eine Zahl mit eigener Abfrage, die zu einer Handlung führt: Beschriftung, Unterzeile (`subtitle`), Ton (`tone` oder `thresholds` mit `tone`), Klickziel (`url`). Ob eine Kachel überhaupt hingehört: Regel 2 in `design.seiten-anatomie`. | Mehrere Zahlen aus einer Abfrage (→ `metric-group`); ein Zustand in Worten (→ `status`); eine Zahl, die zu keiner Handlung führt — weglassen. |
| `metric-group` | Mehrere Kennzahlen aus **einer** Datenzeile — eine Abfrage, je Kennzahl eine Spalte; je Metrik dieselben Angaben wie an der Kachel, dazu `formatter`. In der aktuellen Optik bricht die Reihe nach der Breite um (4 → 2 → 1). In `layout_page` nimmt die Gruppe die volle Breite — im Abschnitt `full` wie in `kpi-row`, dort als eigene Zeile vor oder nach einzelnen Kacheln. | Zahlen aus verschiedenen Quellen oder an verschiedenen Stellen der Seite (→ einzelne `kpi`); mehr als vier Zahlen — das ist eine Auswertung (`dashboard`) oder eine Tabelle. |
| `tabs` | Zwei oder mehr Listen auf einer Seite: je Liste ein Reiter mit Zähler (`count: true`); Kacheln springen mit `#<urlKey>=<key>` hinein. | Listen, die zugleich gelesen werden müssen (dann untereinander, Abschnitt `lists`); als Ersatz für Menüpunkte zu eigenen Seiten. |
| `detail-card` | **Ein** Datensatz zum Lesen: die gewählte Zeile neben der Liste (Seitenart `liste-detail`), die Antwort eines Dienstes; je Feld ein `formatter` wie in der Tabelle. | Der Datensatz soll geändert werden (→ `record-form`); viele Datensätze (→ `table`); eine einzelne Zahl (→ `kpi`). |
| `timeline` | Der Verlauf **eines** Vorgangs: wenige datierte Einträge in Zeitfolge, etwa die Schritte einer Reklamation — in einem Reiter oder neben der Detailkarte. | Termine planen (→ `calendar`); viele Einträge, die man filtert oder sortiert (→ `table` mit Datumsspalte). |
| `status` | **Ein** Zustand eines Ganzen in Worten, aus einer Datenzeile: „Schnittstelle: gestört“; die Beschriftung je Wert über `mappings`. | Der Zustand je Datensatz (→ Plakette in der Tabelle, Format `badge`); eine Zahl mit Bewertung (→ `kpi` mit `tone`). |
| `progress` | **Ein** Fortschritt gegen ein festes Ziel, bei dem der Balken die Aussage ist: „Budget: 72 % verbraucht“ (`max` gesetzt). | Fortschritt je Datensatz (→ Tabellenformat `progress`); ein Prozentwert ohne Ziel (→ `kpi`). |

**Noch nicht auf der Abschnittskarte:** `detail-card` behält in der aktuellen Optik (Optik-Generation 2) seine bisherige Fläche statt der Karte, die Tabelle, Diagramm, Reiter und Kachel tragen.

**Zustand, Fortschritt, Verlauf:** `timeline`, `status` und `progress` stehen auf der Karte, nehmen ohne Angabe den Akzent der App und kennen die Töne (`tone`, wie an der Kachel). Trotzdem gilt für sie die Spalte „wann ja“: Was die Tabelle kann (Plakette, Format `progress`), macht die Tabelle.

**Weitere Einzelwerte:** `gauge` nur, wenn ein Wert in einem Toleranzband gelesen wird (Auslastung, Temperatur) — nie als Deko für gewöhnliche Zahlen. `computed` für abgeleitete Werte aus anderen Elementen der Seite.

**Diagramme — die Form folgt der Frage** (`chart`, Feld `chartType`):
- Entwicklung über Zeit → **Linie** (`line`). Viele Punkte, Trends, Saisonverläufe.
- Anteile am Ganzen → **Donut/Torte** (`doughnut`/`pie`) — nur bei WENIGEN Teilen (≤ 5); ab sechs Teilen wird es ein Balken-Diagramm.
- Vergleich zwischen Kategorien → **Balken** (`bar`). Auch für Rankings.
- Verteilung/Ausreißer → Tabelle mit Sortierung schlägt jedes Diagramm.
- **Farben nicht setzen:** Ohne `datasetColumns[].color` und `options.colors` folgen die Reihen in der aktuellen Optik dem Akzent der App; gesetzte Farben gewinnen und bleiben blau in einer bernsteinfarbenen App. Der Oberflächen-Linter meldet sie.

**Sammlungen:** `table` ist der Standard (Filter, Sortierung, Inline-Bearbeitung, Standard-Aktionen eingebaut); weitere Listen derselben Seite stehen in `tabs` (oben). `kanban` NUR, wenn Einträge zwischen wenigen Status-Spalten WANDERN und das Ziehen der Arbeitsschritt ist. `calendar`, wenn das Datum die dominante Dimension ist; für eine **Einsatzplanung** (wer arbeitet wann wo) ein Kalender mit Zeitraum (`endColumn`) in der Ressourcenansicht (`view: "resources"`), der die Seite füllt (Seitenart `planung`) — nicht eine Zeile je Tag und nicht eine Tabelle mit Datumsspalten. `record-form` für die Erfassung — die Felder kommen aus dem Collection-Schema, nie als Kopie ins Element.

**Theke, Lager, Baustelle:** Wird die Liste mit dem Finger auf dem Tablet bedient, ist es eine `table` mit `options.cards: true` — jede Zeile eine Karte mit Titel, Status-Plakette und großen Knöpfen für den nächsten Schritt (`cardTitle`, `cardBadges`, `cardFields`). Bleibt es eine Tabelle mit Spalten, dann mindestens `options.touch: true` für fingergroße Zeilen-Knöpfe.

## Voraussetzungen & Grenzen

- Erst die Frage, dann der Baustein: „Was will die Nutzerin hier ablesen oder tun?“ — ein Element, das keine Frage beantwortet, fliegt.
- Ein Donut mit mehr als fünf Segmenten ist unlesbar — dann Balken.
- Kein `gauge`/`iframe`/`html` als Schmuck: Jedes Element muss Daten oder eine Handlung tragen.

## Beispiele

### Beispiel 1: Dieselbe Zahl, drei richtige Formen

„Wie viele Anträge sind offen?“ → `kpi` mit Ziel. „Wie hat sich das über das Jahr entwickelt?“ → Diagramm mit Linie. „Wie verteilt sich das auf die Abteilungen?“ → Diagramm mit Balken:

```jsonc
// kpi: die Zahl, eingeordnet und mit Ziel
{ "type": "kpi", "config": { "label": "Offene Anträge", "valueColumn": "offen", "subtitle": "ältester seit ${row.tage} Tagen", "url": "/app/antraege?status=offen" } }
// chart: Verlauf → line, Vergleich → bar, Anteil (≤ 5 Teile) → doughnut — ohne Farben
{ "type": "chart", "config": { "chartType": "line", "labelColumn": "monat" } }
```

### Beispiel 2: Die Bausteine in Kurzform

Je Baustein der Kern der Konfiguration (Datenquellen weggelassen; vollständige Beispiele in `element.<typ>`):

```jsonc
{ "type": "page-header", "config": { "title": "Offene Mängel", "description": "Beheben oder an den Nachunternehmer geben — die ältesten zuerst.", "primaryAction": { "label": "Mangel erfassen", "type": "emit_event", "eventName": "mangel_neu" } } }
{ "type": "kpi", "config": { "label": "Überfällige Mängel", "valueColumn": "offen", "subtitle": "in ${row.projekte} Projekten", "thresholds": [{ "value": 1, "tone": "kritisch" }], "url": "#liste=maengel" } }
{ "type": "metric-group", "config": { "metrics": [{ "label": "Offene Angebote", "column": "angebote", "url": "#liste=angebote" }, { "label": "Offene Rechnungen", "column": "summe", "formatter": { "type": "money" }, "tone": "warnung", "url": "#liste=rechnungen" }] } }
{ "type": "tabs", "config": { "urlKey": "liste", "tabs": [{ "label": "Mängel", "key": "maengel", "count": true, "children": [21] }, { "label": "Rechnungen", "key": "rechnungen", "count": true, "children": [22] }] } }
{ "type": "detail-card", "config": { "title": "Auftrag", "fields": [{ "column": "kunde", "label": "Kunde" }, { "column": "betrag", "label": "Betrag", "formatter": { "type": "money" } }] } }
{ "type": "timeline", "config": { "dateColumn": "datum", "titleColumn": "schritt", "descriptionColumn": "notiz" } }
{ "type": "status", "config": { "label": "Schnittstelle", "valueColumn": "zustand", "mappings": [{ "value": "ok", "label": "Läuft", "tone": "gut" }, { "value": "fehler", "label": "Gestört", "tone": "kritisch" }] } }
{ "type": "progress", "config": { "label": "Budget verbraucht", "valueColumn": "verbraucht", "max": 25000, "unit": " €" } }
```

## Tipps & Stolperfallen

- Kacheln einer Reihe gleich bauen — alle mit oder alle ohne Unterzeile, ein Typ je Reihe —, dann stehen die Zahlen auf einer Linie. Wie viele und wann überhaupt: `design.seiten-anatomie`.
- Hätte eine Tabelle nur 2–3 Spalten und wenige Zeilen, prüfen, ob sie in einen Reiter neben die Hauptliste gehört oder ob eine Detailkarte zum gewählten Datensatz die Frage beantwortet.
- Vor der Wahl unsicher? `get_config_help` mit `element.<typ>` lesen — jede Baustein-Hilfe nennt Grenzen und Anti-Muster.

## Verwandte Elemente

- design/seiten-anatomie
- design/feinschliff
- element/page-header
- element/kpi
- element/metric-group
- element/tabs
- element/detail-card
- element/chart
- element/table
