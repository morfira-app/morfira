# Diff (`diff`)

> Zeigt einen Zeilen-Diff (unified) zweier Werte — hinzugefügte/entfernte Zeilen farbig.

## Überblick

Vergleicht zwei Werte und zeigt sie als unified Diff (grün = hinzugefügt, rot = entfernt) mit `+N −M`-Badge. Jede Seite kommt entweder aus einem **Element-Ref** (`beforeRef`/`afterRef`, reaktiv wie beim `json`-`valueRef` — z. B. ein Action-Ergebnis über `resultMappings`) oder aus einem **Token-Text** (`before`/`after`). Objekte werden als pretty-JSON verglichen. Read-only, kein externes Diff-Paket (pure LCS).

## Voraussetzungen & Grenzen

- Pro Seite gilt entweder `…Field` (Spalte der **eigenen** Datenquelle, erste Zeile), `…Ref` (Wert eines Elements) **oder** der direkte Text — in dieser Rangfolge.
- Mit `beforeField`/`afterField` vergleicht das Element zwei Felder einer Antwort, etwa eine frühere Fassung einer Notiz (`body_md`) mit der aktuellen (`current_body_md`).
- Mit `beforePath`/`afterPath` lässt sich vor dem Vergleich in den Ref-Wert eintauchen (z. B. `body.snapshot`, um einen http_request-Envelope zu strippen).
- Der Diff ist zeilenbasiert; sehr große Werte (viele tausend Zeilen) sind bewusst nicht virtualisiert.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Titel | `config.title` | Text/Token | – | – | Kopfzeile über dem Diff (Token erlaubt). (Fach: Inhalt, Kernfeld) |
| Alter Wert (Referenz) | `config.beforeRef` | Text | – | – | Ref-Name eines Elements/Ergebnis-Vars für die linke (alte) Seite. Objekte werden als JSON verglichen. (Fach: Daten, Kernfeld) |
| Neuer Wert (Referenz) | `config.afterRef` | Text | – | – | Ref-Name eines Elements/Ergebnis-Vars für die rechte (neue) Seite. (Fach: Daten, Kernfeld) |
| Alter Text | `config.before` | Text | – | – | Direkter Text/Token für die linke Seite, falls keine Referenz gesetzt ist. (Fach: Daten, fortgeschritten) |
| Neuer Text | `config.after` | Text | – | – | Direkter Text/Token für die rechte Seite. (Fach: Daten, fortgeschritten) |
| Alt: Pfad in den Wert | `config.beforePath` | Text | – | – | Optionaler Punkt-Pfad in den beforeRef-Wert vor dem Vergleich, z. B. body.snapshot (strippt einen Action-Envelope). (Fach: Daten, fortgeschritten) |
| Neu: Pfad in den Wert | `config.afterPath` | Text | – | – | Optionaler Punkt-Pfad in den afterRef-Wert vor dem Vergleich, z. B. body.snapshot. (Fach: Daten, fortgeschritten) |
| Alter Wert (Spalte) | `config.beforeField` | Text | – | – | Spalte der eigenen Datenquelle (erste Zeile) für die linke Seite — statt einer Referenz auf ein anderes Element. (Fach: Daten, fortgeschritten) |
| Neuer Wert (Spalte) | `config.afterField` | Text | – | – | Spalte der eigenen Datenquelle (erste Zeile) für die rechte Seite. (Fach: Daten, fortgeschritten) |

## Beispiele

### Beispiel 1: Zwei Eingaben vergleichen

```json
{ "type": "diff", "config": { "title": "A ↔ B", "beforeRef": "cfg_a", "afterRef": "cfg_b" } }
```

### Beispiel 2: Fester Text gegen ein Action-Ergebnis

```json
{ "type": "diff", "config": { "before": "${app.baseline}", "afterRef": "run_result" } }
```

### Beispiel 3: Diff vor Restore (zwei Versions-Snapshots)

```json
{ "type": "diff", "config": { "title": "Aktuell ↔ Version", "beforeRef": "snap_current", "beforePath": "body.snapshot", "afterRef": "snap_version", "afterPath": "body.snapshot" } }
```

## Verwandte Elemente

- json – Wert/Datenquelle als JSON
- json-field – editierbares JSON-Feld
