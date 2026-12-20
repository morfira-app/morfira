# Graph (`graph`)

> Zeichnet einen Knoten-/Kanten-Graphen (Force-Directed) als SVG.

## Überblick

Visualisiert ein Netz aus Knoten und Kanten mit einem puren Force-Directed-Layout (kein externes Paket). Die Daten kommen als **eine** Datenzeile `{ nodes, edges }` aus der Datenquelle — z. B. Cores `/notes/graph` (Notizen = Knoten, aufgelöste `[[Wikilinks]]` = Kanten). Feldnamen (`nodesField`/`edgesField`/`idField`/`labelField`/`fromField`/`toField`) sind konfigurierbar. Read-only.

## Voraussetzungen & Grenzen

- Die Datenquelle liefert **ein** Objekt (erste Zeile) mit den Knoten-/Kanten-Arrays — kein Zeilen-Array.
- Kanten auf unbekannte Knoten werden verworfen; das Layout ist deterministisch (Kreis-Seed + Abkühlung).
- Große Netze: Ab 250 Knoten nähert das Layout die Abstoßung an (Barnes-Hut), ab 300 rechnet es in einem Web Worker — die Seite bleibt bedienbar, bis das Bild steht („Ordne … Punkte an“). Gemessen: 2 500 Knoten im Netz in rund 3,5 s.
- Beschriftet wird, was Platz hat — bevorzugt die Knoten mit den meisten Verbindungen; hineinzoomen zeigt mehr Namen, Überfahren zeigt die Nachbarn mit Namen, Suchtreffer tragen ihren Namen immer.
- Ordnen: `groupField` färbt nach einem Feld des Knotens (bei Pfaden zählt nur die oberste Ebene, mehr über `groupDepth`); die Knöpfe über dem Netz blenden eine Gruppe aus. `tagsField` gibt eine Schlagwort-Auswahl, die Suche hebt passende Titel hervor. `missingField` zeichnet Knoten hohl, die es noch nicht gibt (sie öffnen nichts), `directed` zeichnet Pfeile. Im Kopf steht, welcher Anteil der Knoten verbunden ist.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Titel | `config.title` | Text/Token | – | – | Kopfzeile über dem Graphen (Token erlaubt). (Fach: Inhalt, Kernfeld) |
| Knoten-Feld | `config.nodesField` | Text | – | `nodes` | Feld der ersten Datenzeile mit dem Knoten-Array (Standard nodes). (Fach: Daten, Kernfeld) |
| Kanten-Feld | `config.edgesField` | Text | – | `edges` | Feld der ersten Datenzeile mit dem Kanten-Array (Standard edges). (Fach: Daten, Kernfeld) |
| Knoten-ID-Feld | `config.idField` | Text | – | `id` | Feldname der Knoten-ID (Standard id). (Fach: Daten, fortgeschritten) |
| Knoten-Label-Feld | `config.labelField` | Text | – | `title` | Feldname der Knoten-Beschriftung (Standard title). (Fach: Daten, fortgeschritten) |
| Kante von-Feld | `config.fromField` | Text | – | `from` | Feldname des Kanten-Startknotens (Standard from). (Fach: Daten, fortgeschritten) |
| Kante nach-Feld | `config.toField` | Text | – | `to` | Feldname des Kanten-Zielknotens (Standard to). (Fach: Daten, fortgeschritten) |
| Gruppen-Feld | `config.groupField` | Text | – | – | Feld des Knotens, nach dem gefärbt wird (z. B. folder). Über dem Netz steht je Gruppe ein Knopf, der sie aus- und einblendet. Leer = eine Farbe für alle. (Fach: Daten) |
| Schlagwort-Feld | `config.tagsField` | Text | – | – | Feld des Knotens mit einer Liste von Schlagworten. Gesetzt, gibt es eine Auswahl, die nur Knoten mit diesem Schlagwort zeigt. (Fach: Daten) |
| Feld „fehlt noch“ | `config.missingField` | Text | – | – | Feld, das einen Knoten als fehlend markiert (true) — etwa ein Verweis auf eine Notiz, die es noch nicht gibt. Er wird hohl gezeichnet und öffnet nichts. (Fach: Daten, fortgeschritten) |
| Einträge ohne Verbindung | `config.isolatedMode` | Auswahl | – | `list` | Ein Punkt ohne Linie sagt im Netz nichts — als Liste bleibt er auffindbar, und das Netz zeigt nur, was zusammenhängt. Optionen: `list`, `inline` (Fach: Darstellung) |
| Ebenen der Gruppe | `config.groupDepth` | Zahl | – | `1` | Ist der Gruppenwert ein Pfad (Kunden/Meier/2026), bilden so viele Ebenen die Gruppe. 1 = nur die oberste (Kunden). (Fach: Darstellung, fortgeschritten) |
| Pfeile | `config.directed` | Ja/Nein | – | `false` | Linien mit Pfeil vom Start- zum Zielknoten — bei Verweisen zeigt er, wer auf wen verweist. (Fach: Darstellung) |
| Beim Klick öffnen | `config.itemUrl` | Text/Token | – | – | Ziel beim Klick auf einen Punkt. ${row.<feld>} kommt aus dem Knoten; eine Adresse, die mit ? beginnt, bleibt auf der Seite. Leer = das Netz ist eine reine Darstellung. (Fach: Verhalten, Kernfeld) |

## Beispiele

### Beispiel 1: Notiz-Graph (Standardfelder)

```json
{ "type": "graph", "config": { "title": "Notiz-Graph" } }
```

### Beispiel 2: Eigene Feldnamen

```json
{ "type": "graph", "config": { "nodesField": "items", "labelField": "name", "fromField": "src", "toField": "dst" } }
```

### Beispiel 3: Wissensnetz zum Ordnen (Abschnitte, Schlagworte, fehlende Seiten, Pfeile)

Mit der Quelle `/api/v1/notes/graph?collection=${app.COLLECTION}&unresolved=true`:

```json
{ "type": "graph", "config": { "title": "Wissensnetz", "groupField": "folder", "tagsField": "tags", "missingField": "missing", "directed": true, "itemUrl": "/${app.APP_SLUG}/notizen?note_id=${row.id}" } }
```

## Verwandte Elemente

- table – tabellarisch
- json – Rohdaten ansehen
