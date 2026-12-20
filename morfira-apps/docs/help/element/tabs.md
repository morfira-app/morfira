# Reiter (`tabs`)

> Ein Layout mit mehreren Reitern, die je eine Gruppe von Elementen enthalten.

## Überblick

Organisiert viel Inhalt platzsparend in umschaltbaren Reitern. Reines Layout: je Reiter `{ label, children }` mit den Element-IDs der zugeordneten Inhalte. Je Reiter optional `key` (Kennung in der Adresse) und `count` (Zähler neben der Beschriftung). Mit `urlKey` ist der gewählte Reiter **von außen wählbar**: Er steht im Anker der Adresse (`#reiter=maengel`) — ein Verweis oder Knopf mit diesem Ziel wählt ihn auf derselben Seite, ein Verweis `/app/seite#reiter=maengel` öffnet die Seite mit ihm, Neuladen behält ihn. In der aktuellen Optik (Optik-Generation 2) wird der Reiter auf einer scrollenden Seite so hoch wie sein gezeigter Inhalt, die Leiste scrollt am Tablet quer statt umzubrechen und ist per Pfeiltasten bedienbar.

## Voraussetzungen & Grenzen

- Nebeneinander: `slotSpan` (1–12, Zwölftel der Fachbreite) **am Kind** setzen, z. B. ISBN 8 + Knopf 4, Autor 6 + Verlag 4 + Jahr 2. Ohne `slotSpan` steht jedes Kind voll breit in seiner Zeile; in einem schmalen Fach rücken die Kinder von selbst untereinander (ADR 0370).
- `children` je Reiter ist ein Array numerischer Element-IDs — wie beim `container` die Kinder nicht zusätzlich im Seiten-Layout platzieren.
- `count: true` zählt die Zeilen des **ersten** Kindes mit Datenquelle — dieselben Zeilen, die es zeigt, bevor jemand darin filtert; ein Text wie `${page.elements.kennzahlen.value.offen}` zeigt einen Wert aus der Seite. Der Zähler zeigt auch 0 und erscheint nur in der aktuellen Optik (Optik-Generation 2). Ein nicht geöffneter Reiter lädt für ihn nichts nach: Die Seite bringt die Daten aller Reiter schon beim Laden mit. `countTone` (`kritisch`, `warnung`, `gut`, `info`) färbt den Zähler in den Tönen der Kacheln, solange er mehr als 0 zeigt — „0“ bleibt neutral.
- Von außen wählen: `urlKey` am Reiter-Element setzen (Buchstaben, Ziffern, `-`, `_`), dann zeigt ein `link` mit `url: "#reiter=maengel"`, ein `button` mit `action: { type: "navigate", url: "#reiter=maengel" }` oder eine UI-Regel `navigate` mit `params.url: "#reiter=maengel"` auf den Reiter mit `key: "maengel"`. Ohne `key` gilt die Position ab 1 (`#reiter=2`). Ein unbekannter Wert lässt den Reiter stehen. Wirkt in jeder Optik-Generation.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Reiter | `config.tabs` | JSON | – | – | Reiter mit ihren Elementen. Im Editor über die Karten pflegen oder Elemente auf der Leinwand in einen Reiter ziehen. Gespeichert als [{"label":"Übersicht","children":[12,13]}] — children sind Element-IDs, in Anzeigereihenfolge. Je Reiter optional: »key« — die Kennung in der Adresse (ohne Angabe die Position ab 1, siehe »Name in der Adresse«); »count« — ein Zähler neben der Beschriftung, true = Zeilen des ersten Elements mit Datenquelle in diesem Reiter, ein Text = Wert aus der Seite wie ${page.elements.kennzahlen.value.offen}; »countTone« — der Ton des Zählers (kritisch, warnung, gut, info), solange er mehr als 0 zeigt. Der Zähler erscheint in der aktuellen Optik (Optik-Generation 2), zeigt auch 0 und lädt für einen nicht geöffneten Reiter nichts nach. (Fach: Inhalt) |
| Als Karte zeigen | `config.sectionCard` | Ja/Nein | – | `true` | In der aktuellen Optik (Optik-Generation 2) steht das Element auf einer Karte mit Titelzeile — derselben Fläche wie Tabellen, Diagramme, Kacheln und Formulare der Seite. Aus: ohne Fläche, wie in der bisherigen Optik. Steht das Element in einem Reiter, Dialog oder Formular-Container, trägt dieser die Karte und das Element keine eigene. In der bisherigen Optik ohne Wirkung. (Fach: Darstellung) |
| Name in der Adresse | `config.urlKey` | Text | – | – | Mit einem Namen (Buchstaben, Ziffern, - und _) steht der gewählte Reiter im Anker der Adresse, etwa #reiter=maengel. Ein Verweis oder Knopf mit dem Ziel #reiter=maengel wählt ihn auf derselben Seite, ohne die Seite neu zu laden; ein Verweis /app/seite#reiter=maengel öffnet die Seite mit diesem Reiter, und Neuladen behält ihn. Der Wert ist die Kennung des Reiters (»key«), sonst seine Position ab 1. Ohne Namen bleibt die Wahl auf der Seite. (Fach: Verhalten) |

## Beispiele

### Beispiel 1: Übersicht/Detail

```json
{ "type": "tabs", "config": { "tabs": [ { "label": "Übersicht", "children": [12, 13] }, { "label": "Detail", "children": [14] } ] } }
```

### Beispiel 2: Liegengebliebenes mit Zählern, von außen wählbar

Ein Verweis `{ "type": "link", "config": { "label": "Mängel ansehen", "url": "#reiter=maengel" } }` auf derselben Seite öffnet den zweiten Reiter.

```json
{ "type": "tabs", "config": { "urlKey": "reiter", "tabs": [ { "label": "Fristen", "key": "fristen", "count": true, "children": [21] }, { "label": "Überfällige Mängel", "key": "maengel", "count": true, "countTone": "kritisch", "children": [22] }, { "label": "Offene Rechnungen", "key": "rechnungen", "count": "${page.elements.kennzahlen.value.rechnungen_anzahl}", "countTone": "warnung", "children": [23] } ] } }
```

## Verwandte Elemente

- container – Gruppierung
- detail-card – Datensatzkarte
- link – Verweis
