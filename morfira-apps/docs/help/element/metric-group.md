# Metrik-Gruppe (`metric-group`)

> Mehrere Kennzahlen kompakt nebeneinander — aus einer Datenzeile.

## Überblick

Fasst mehrere KPIs in einer Reihe zusammen (typischer Dashboard-Kopf). Alle Metriken lesen aus **derselben** Datenzeile (`rowIndex`, Standard 0); je Metrik: `{ label, column, prefix?, suffix?, formatter?, thresholds? }` und — wie an der Kachel (`kpi`) — `icon`, `subtitle`, `subtitleColumn`, `tone` und `url`. In der aktuellen Optik (Optik-Generation 2) ist jede Metrik eine Kachel der zweiten Fassung, und die Reihe bricht nach der Breite **des Elements** um: alle nebeneinander, solange jede Kachel mindestens 200 px breit bleibt, sonst halb so viele je Reihe (4 → 2), sonst eine.

## Voraussetzungen & Grenzen

- Eine Datenquelle für alle Kacheln — die Query liefert je Kennzahl eine Spalte (z. B. `SELECT sum(a) AS umsatz, count(*) AS anzahl …`).
- Der Spalten-Schlüssel je Metrik heißt `column` (nicht `valueColumn` wie bei `kpi`).
- `formatter` je Metrik ist das Zellformat der Tabelle (`{ "type": "money" }`, `{ "type": "percent" }` …) — für Geldbeträge besser als `suffix: " €"`: Ohne Format steht die Zahl wie an der Kachel (gruppiert, ab Tausend ohne Nachkommastellen), `money` schreibt sie Cent-genau mit Währung.
- In `layout_page` nimmt die Gruppe die volle Breite einer Zeile — im Abschnitt `full` wie in `kpi-row` (ADR 0491).
- `thresholds` je Metrik wie an der Kachel: `[{"value":1,"tone":"kritisch"}]` setzt den Ton, `color` (ältere Form) färbt nur die Ziffer. Es gewinnt die höchste Schwelle, die der Wert erreicht.
- `columns` ist die Zahl je Reihe auf breitem Platz; in der aktuellen Optik bricht die Reihe auf schmalem Platz von selbst um, und das Element wächst mit seinen Reihen.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Metriken | `config.metrics` | JSON | – | – | Array, je Metrik eine Kachel: [{"label":"Umsatz","column":"umsatz","formatter":{"type":"money"}},{"label":"Offen","column":"offen","tone":"warnung","url":"/app/rechnungen?status=offen"}]. Je Metrik: label, column (Pflicht); prefix, suffix; formatter (Zellformat wie in der Tabelle, etwa {"type":"money"}); thresholds ([{"value":1,"tone":"kritisch"}] oder mit »color«); dazu wie an der Kachel icon, subtitle (mit ${row.<spalte>}), subtitleColumn, tone und url (Klickziel). (Fach: Daten) |
| Datenzeile | `config.rowIndex` | Zahl | – | `0` | (Fach: Daten, fortgeschritten) |
| Als Karte zeigen | `config.sectionCard` | Ja/Nein | – | `true` | In der aktuellen Optik (Optik-Generation 2) steht das Element auf einer Karte mit Titelzeile — derselben Fläche wie Tabellen, Diagramme, Kacheln und Formulare der Seite. Aus: ohne Fläche, wie in der bisherigen Optik. Steht das Element in einem Reiter, Dialog oder Formular-Container, trägt dieser die Karte und das Element keine eigene. In der bisherigen Optik ohne Wirkung. (Fach: Darstellung) |
| Spalten je Zeile | `config.columns` | Zahl | – | `4` | (Fach: Darstellung) |

## Beispiele

### Beispiel 1: Dashboard-Kopf

```json
{ "type": "metric-group", "config": { "columns": 3, "metrics": [ { "label": "Umsatz", "column": "umsatz", "formatter": { "type": "money" }, "url": "/app/rechnungen" }, { "label": "Aufträge", "column": "anzahl", "url": "/app/auftraege" }, { "label": "Ø Warenkorb", "column": "avg_warenkorb", "formatter": { "type": "money" } } ] } }
```

### Beispiel 2: Mit Ton, Unterzeile und Klickziel je Metrik

```json
{ "type": "metric-group", "config": { "columns": 4, "metrics": [ { "label": "Überfällig", "column": "ueberfaellig", "icon": "boxicons:bx-error", "subtitle": "ältester seit ${row.tage} Tagen", "thresholds": [ { "value": 0, "tone": "gut" }, { "value": 1, "tone": "kritisch" } ], "url": "/app/rechnungen?status=ueberfaellig" }, { "label": "Offen", "column": "offen", "tone": "warnung" }, { "label": "Bezahlt", "column": "bezahlt", "tone": "gut" }, { "label": "Summe", "column": "summe", "formatter": { "type": "money" } } ] } }
```

## Verwandte Elemente

- kpi – einzelne Karte
- comparison – Soll/Ist
