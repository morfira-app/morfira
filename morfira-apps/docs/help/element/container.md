# Container (`container`)

> Ein Layout-Element, das andere Elemente gruppiert und gemeinsam anordnet.

## Überblick

Bündelt die in `children` gelisteten Elemente (per Element-ID) zu einer optischen Einheit — Anordnung über `layout` (`row`/`column`/`grid` + `gridCols`), Abstand über `gap`, dazu Hintergrund/Rahmen/Innenabstand. Reines Layout, keine eigene Datenquelle.

## Voraussetzungen & Grenzen

- Breite der Kinder: `slotSpan` (1–12, Zwölftel) **am Kind**. In `column` stehen Kinder, deren Zwölftel zusammen 12 ergeben, nebeneinander; in `grid` belegt ein Kind denselben Anteil der Spalten (6 von 12 = halb), in `row` dieselbe Grundbreite. Ohne `slotSpan` wie bisher (ADR 0370).
- `children` ist ein Array numerischer Element-IDs (im Editor ablesbar) — ohne `children` bleibt der Container leer.
- Kind-Elemente nicht zusätzlich im Seiten-Layout platzieren, sonst erscheinen sie doppelt (der Container rendert sie selbst).

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Kind-Elemente | `config.children` | JSON | – | – | Elemente in diesem Container. Im Editor über die Karte pflegen oder Elemente auf der Leinwand hineinziehen. Gespeichert als Array von Element-IDs, z. B. [12, 13]. (Fach: Inhalt, Kernfeld) |
| Anordnung | `config.layout` | Auswahl | – | `row` | Untereinander, nebeneinander oder im Raster — bestimmt, wie die enthaltenen Elemente liegen. Optionen: `row`, `column`, `grid` (Fach: Darstellung, Kernfeld) |
| Abstand (px) | `config.gap` | Zahl | – | `8` | (Fach: Darstellung) |
| Raster-Spalten | `config.gridCols` | Zahl | – | `2` | nur wenn `layout` = `grid` (Fach: Darstellung) |
| Innenabstand | `config.padding` | Text | – | – | z. B. 8px (Fach: Darstellung, fortgeschritten) |
| Hintergrund | `config.background` | Farbe | – | – | (Fach: Darstellung, fortgeschritten) |
| Eckenradius | `config.borderRadius` | Text | – | – | z. B. 8px (Fach: Darstellung, fortgeschritten) |
| Rahmen | `config.border` | Text | – | – | z. B. 1px solid #e5e7eb (Fach: Darstellung, fortgeschritten) |

## Beispiele

### Beispiel 1: Zweispaltiger Kopfbereich

```json
{ "type": "container", "config": { "layout": "grid", "gridCols": 2, "gap": 16, "children": [12, 13] } }
```

## Verwandte Elemente

- tabs – Reiter
- form – Eingabegruppe
- detail-card – Datensatzkarte
