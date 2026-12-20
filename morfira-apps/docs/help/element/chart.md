# Diagramm (`chart`)

> Visualisiert Datenreihen als Balken-, Linien-, Torten- oder Ring-Diagramm.

## Überblick

Liest je Datenzeile ein Label (`labelColumn`) und einen Wert je Datenreihe (`datasetColumns`, Array aus `{ field, label, color? }`) aus der Datenquelle. Diagrammtyp und Darstellung werden in der Konfiguration gewählt.

## Voraussetzungen & Grenzen

- Die Datenquelle liefert **eine Zeile pro Label** (z. B. je Monat) — Aggregation gehört in die Abfrage, nicht ins Element.
- Jedes `datasetColumns[].field` muss eine Spalte der Datenquelle sein.
- `options.stacked` wirkt nur bei `chartType: "bar"`.
- **Farben nicht setzen:** Ohne Angabe nimmt das Diagramm ab Optik-Generation 2 die Akzentfarbe der App für die erste Reihe, einen neutralen Ton für die zweite (Plan neben Ist braucht also keine Farbe) und dazu passende Farben für weitere. Eine gesetzte Farbe (`color` je Reihe, `options.colors`) gewinnt immer, bleibt stehen, wenn sich der Akzent ändert, und der Oberflächen-Linter meldet sie (`design.feinschliff`).

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Titel | `config.title` | Text | – | – | Steht über dem Diagramm. Erspart ein eigenes Text-Element daneben. (Fach: Inhalt) |
| Beschriftungsspalte | `config.labelColumn` | Text | – | – | Spalte, die die Achsenbeschriftung liefert — meist ein Datum oder eine Kategorie. (Fach: Daten, Kernfeld) |
| Datensätze | `config.datasetColumns` | JSON | – | – | Array: [{"field":"wert","label":"Wert","color":"#6366f1"}] (Fach: Daten, Kernfeld) |
| Als Karte zeigen | `config.sectionCard` | Ja/Nein | – | `true` | In der aktuellen Optik (Optik-Generation 2) steht das Element auf einer Karte mit Titelzeile — derselben Fläche wie Tabellen, Diagramme, Kacheln und Formulare der Seite. Aus: ohne Fläche, wie in der bisherigen Optik. Steht das Element in einem Reiter, Dialog oder Formular-Container, trägt dieser die Karte und das Element keine eigene. In der bisherigen Optik ohne Wirkung. (Fach: Darstellung) |
| Diagrammtyp | `config.chartType` | Auswahl | – | `bar` | Balken und Linie vertragen mehrere Datensätze, Torte und Donut zeigen Anteile eines Ganzen. Optionen: `bar`, `line`, `pie`, `doughnut` (Fach: Darstellung, Kernfeld) |
| Gestapelt | `config.options.stacked` | Ja/Nein | – | `false` | nur wenn `chartType` einen dieser Werte hat: `bar`, `line` (Fach: Darstellung) |
| Legende | `config.options.legend` | Ja/Nein | – | `true` | (Fach: Darstellung) |
| Farben | `config.options.colors` | JSON | – | – | Array von Hex-Farben (Fach: Darstellung, fortgeschritten) |
| Beschriftung der Achse | `config.options.labelFormat` | Auswahl | – | `auto` | Wie die Werte der Beschriftungsspalte an der Achse und im Tooltip erscheinen. »Automatisch« (Vorgabe) formatiert nur, wenn jeder Wert ein Zeitpunkt in ISO-Schreibweise ist (etwa 2026-11-13T20:00:00Z): Stehen alle auf Mitternacht, zeigt die Achse das Datum, liegen alle innerhalb von zwei Tagen, die Uhrzeit, sonst Datum und Uhrzeit — in der Sprache der Oberfläche. Bei Uhrzeiten trägt der erste Wert und jeder Tageswechsel zusätzlich das Datum, und der Tooltip nennt bei jedem Zeitpunkt Datum und Uhrzeit. Kategorien wie »2024« oder »Modell 1« und Zahlen bleiben unverändert. »Datum«, »Datum und Uhrzeit« und »Uhrzeit« legen die Form fest; »Unverändert« zeigt die Werte roh. Optionen: `auto`, `date`, `datetime`, `time`, `none` (Fach: Darstellung) |

## Beispiele

### Beispiel 1: Umsatz je Monat

```json
{ "type": "chart", "config": { "chartType": "bar", "labelColumn": "monat", "datasetColumns": [ { "field": "umsatz", "label": "Umsatz" } ] } }
```

### Beispiel 2: Zwei Reihen als Linien — Ist im Akzent, Plan von selbst neutral

```json
{ "type": "chart", "config": { "chartType": "line", "labelColumn": "monat", "datasetColumns": [ { "field": "ist", "label": "Ist" }, { "field": "plan", "label": "Plan" } ] } }
```

## Vertiefung

<details>
<summary>Anti-Beispiel: valueColumn</summary>

So **nicht** — es gibt keine `valueColumn`; Reihen werden immer über `datasetColumns` definiert:

```jsonc
{ "type": "chart", "config": { "chartType": "bar", "labelColumn": "monat", "valueColumn": "umsatz" } }
```

</details>

## Verwandte Elemente

- sparkline – Mini-Verlauf
- comparison – Soll/Ist
- kpi – Einzelwert
