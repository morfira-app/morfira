# JSON (`json`)

> Zeigt Daten als formatierten, aufklappbaren JSON-Baum.

## Überblick

Diagnose-/Detail-Element: stellt die Datenquelle strukturiert dar — `source: "rows"` zeigt alle Zeilen als Array, `source: "first-row"` nur die erste Zeile als Objekt. Nützlich beim Bauen/Debuggen von Datenquellen.

**Action-Ergebnis anzeigen (`valueRef`):** Statt der eigenen Datenquelle zeigt das Element den live registrierten Wert eines Element-Refs. So wird es zur **Ergebnis-Fläche für Row-Actions**: eine `run_action`-Row-Action mit `resultMappings: { "<resultKey>": "<ref>" }` routet das Ergebnis eines `http_request`-Steps (Envelope `{status, ok, body}`) hierher; das `json`-Element mit `valueRef: "<ref>"` zeigt es. Vor dem ersten Lauf erscheint „Noch kein Ergebnis.". Mit `valuePath` lässt sich vor der Anzeige in den Wert eintauchen (z. B. `body.security_findings`).

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Quelle | `config.source` | Auswahl | – | `rows` | Optionen: `rows`, `first-row` (Fach: Daten) |
| Wert-Referenz | `config.valueRef` | Text | – | – | Optional. Ref-Name eines Elements/Ergebnis-Vars: zeigt dessen live registrierten Wert (z. B. via run_action resultMappings) statt der eigenen Datenquelle. (Fach: Daten, fortgeschritten) |
| Pfad in den Wert | `config.valuePath` | Text | – | – | Optionaler Punkt-Pfad in den valueRef-Wert vor der Anzeige, z. B. body.security_findings (strippt einen Action-Envelope). (Fach: Daten, fortgeschritten) |
| Eingeklappt starten | `config.collapsed` | Ja/Nein | – | `false` | (Fach: Darstellung) |

## Beispiele

### Beispiel 1: Rohdaten ansehen

```json
{ "type": "json", "config": {} }
```

### Beispiel 2: Einzelner Datensatz, eingeklappt

```json
{ "type": "json", "config": { "source": "first-row", "collapsed": true } }
```

### Beispiel 3: Ergebnis einer Row-Action anzeigen

```json
{ "type": "json", "config": { "valueRef": "mcp_result_view" } }
```

### Beispiel 4: Teilstruktur eines Ergebnisses (valuePath)

```json
{ "type": "json", "config": { "valueRef": "plugin_scan_result", "valuePath": "body.security_findings" } }
```

## Verwandte Elemente

- detail-card – formatierte Einzelansicht
- table – tabellarisch
