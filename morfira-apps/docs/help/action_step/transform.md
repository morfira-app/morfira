# Transformieren (`transform`)

> Formt ein Zeilen-Array aus `${vars.sourceKey}` deklarativ um → `${vars.resultKey}`.

## Überblick

Reine Zeilen-Umformung ohne DB-Roundtrip. `operations` ist eine geordnete Liste: `rename`, `filter`, `select`, `drop`, `sort`, `limit`, `date` (format/add/diff/start_of/end_of; `format`: `iso`, `date`, `de` oder `year` — nur das Jahr, z. B. aus `2001-10-15` oder `2008-07` wird `2001` bzw. `2008`), `compute` (+ − × ÷ über Felder), `join` (Felder aus einem zweiten Zeilen-Satz nachschlagen), `unpivot` (Spalten → Zeilen), `dedupe`, `flatten` (verschachtelte Objekte → Spalten) und `explode` (Array-Feld → Zeilen). Kein Code-Eval. `sourceKey` nimmt auch ein **Einzelobjekt** (= eine Zeile) und versteht Punkt-Pfade (`antwort.body`). Felder dürfen **Pfade** sein (`volumeInfo.title`; eine gleichnamige Spalte hat Vorrang), `explode` auf einem Pfad setzt jedes Element an die Stelle des Arrays; der Vergleichswert von `filter` darf **Tokens** enthalten (`${params.isbn}`).

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `sourceKey` | `sourceKey` | string | ja | – | Variable mit dem Eingangs-Array. |
| `resultKey` | `resultKey` | string | ja | – | Variable für das Ergebnis-Array. |
| `operations` | `operations` | Liste | – | `[]` | Geordnete Operationen (rename/filter/select/drop/sort/limit/date/compute/join/unpivot/dedupe/flatten/explode). |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`)._

## Beispiele

### Beispiel 1: Stammdaten nachschlagen

```json
{ "type": "transform", "sourceKey": "zeilen", "resultKey": "angereichert", "operations": [{ "op": "join", "withKey": "kunden", "leftField": "kundennr", "rightField": "id", "fields": ["name"], "prefix": "kunde_" }] }
```

### Beispiel 2: Monatsspalten zu Zeilen drehen

```json
{ "type": "transform", "sourceKey": "mappe", "resultKey": "lang", "operations": [{ "op": "unpivot", "keep": ["artikel"], "nameField": "monat", "valueField": "menge", "dropEmpty": true }] }
```

### Beispiel 3: Verschachtelte API-Antwort auf Spalten bringen

```json
{ "type": "transform", "sourceKey": "antwort.body", "resultKey": "posten", "operations": [{ "op": "explode", "field": "positionen" }, { "op": "flatten" }, { "op": "dedupe", "fields": ["artikelnr"] }] }
```

### Beispiel 4: Filtern, berechnen, sortieren

```json
{
  "type": "transform", "sourceKey": "rows", "resultKey": "out",
  "operations": [
    { "op": "filter", "field": "status", "operator": "==", "value": "offen" },
    { "op": "compute", "to": "brutto", "operator": "*", "left": "netto", "right": "faktor" },
    { "op": "sort", "field": "brutto", "dir": "desc" }
  ]
}
```

## Tipps & Stolperfallen

- Nur das Jahr ins Formular: `{ "op": "date", "field": "volumeInfo.publishedDate", "action": "format", "format": "year", "to": "jahr" }` — danach `${vars.<resultKey>.0.jahr}`.
- Nicht gedrehte Spalten bleiben beim `unpivot` als Kontext an jeder Zeile stehen — wer sie loswerden will, setzt ein `drop` davor.
- `join` schlägt **einmal** nach und nimmt bei mehreren Treffern den ersten. Eine Verknüpfung, die Zeilen vervielfacht, ist eine andere Operation.

## Verwandte Elemente

- aggregate – Kennzahlen bilden
- validate – Regelprüfung
