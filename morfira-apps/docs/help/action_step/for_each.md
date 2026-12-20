# Für jede Zeile (`for_each`)

> Iteriert über `${vars.sourceKey}` und führt pro Zeile eine Sub-Aktion inline aus.

## Überblick

Massen-Verarbeitung: je Zeile steht der Datensatz unter `${vars.itemVar}`. Alle Iterationen teilen Transaktion und Variablen-Scope — Massen-Schreiben bleibt atomar.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `sourceKey` | `sourceKey` | string | ja | – | Variable mit dem Zeilen-Array. |
| `actionId` | `actionId` | number | ja | – | Pro Zeile auszuführende Sub-Aktion. |
| `itemVar` | `itemVar` | string | – | `item` | Variablenname der aktuellen Zeile. |
| `resultKey` | `resultKey` | string | – | – | Sammel-Ergebnis aller Iterationen. |
| `onItemError` | `onItemError` | string | – | `abort` | `abort` kippt den Lauf · `collect` sammelt die gescheiterten Zeilen. |
| `errorKey` | `errorKey` | string | – | – | Ziel der gescheiterten Zeilen (`[{ item, error }]`); nur bei `collect`. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`)._

## Beispiele

### Beispiel 1: Alle Mahnungen erzeugen

```json
{ "type": "for_each", "sourceKey": "offene", "actionId": 9, "itemVar": "posten" }
```

## Tipps & Stolperfallen

- Mit `onItemError: 'collect'` kippt eine einzelne abgelehnte Zeile nicht mehr den ganzen Lauf — sie landet samt Meldung unter `errorKey`. Zum Aufbewahren ein `upsert_record` anhängen: die Fehler-Ablage, die man sonst von Hand baut.

## Verwandte Elemente

- invoke_action – einmaliger Aufruf
- try – pro Zeile absichern
