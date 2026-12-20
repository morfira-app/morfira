# Transformieren (`transform`)

> Formt ein Zeilen-Array aus `${vars.sourceKey}` deklarativ um → `${vars.resultKey}`.

## Überblick

Identisch zur Action-`transform`: geordnete Operationen (rename/filter/select/drop/sort/limit/date/compute), rein, ohne Code-Eval. Felder dürfen **Pfade** sein (`volumeInfo.title`; eine gleichnamige Spalte hat Vorrang), `explode` auf einem Pfad setzt jedes Element an die Stelle des Arrays; der Vergleichswert von `filter` darf **Tokens** enthalten (`${params.isbn}`).

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `sourceKey` | `sourceKey` | string | ja | – | Eingangs-Array. |
| `resultKey` | `resultKey` | string | ja | – | Ergebnis-Array. |
| `operations` | `operations` | Liste | – | `[]` | Geordnete Operationen. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`). Im Workflow dazu `logText`: eine Protokollzeile für Anwender (Token-Vorlage, nach dem Schritt aufgelöst) — sie erscheint im Protokoll des Laufs in „Meine Aufgaben“ und in der Status-Matrix; Rohausgaben sehen Anwender nie._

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

### Beispiel 4: Nur offene

```json
{ "type": "transform", "sourceKey": "rows", "resultKey": "offen", "operations": [ { "op": "filter", "field": "status", "operator": "==", "value": "offen" } ] }
```

## Tipps & Stolperfallen

- Nicht gedrehte Spalten bleiben beim `unpivot` als Kontext an jeder Zeile stehen — wer sie loswerden will, setzt ein `drop` davor.
- `join` schlägt **einmal** nach und nimmt bei mehreren Treffern den ersten. Eine Verknüpfung, die Zeilen vervielfacht, ist eine andere Operation.

## Verwandte Elemente

- aggregate – Kennzahlen
- validate – Regeln
