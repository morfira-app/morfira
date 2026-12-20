# Für jede Zeile (`for_each`)

> Führt pro Zeile aus `${vars.sourceKey}` eine Ziel-Aktion aus (sequenziell).

## Überblick

Massen-Verarbeitung im Workflow: je Zeile steht der Datensatz unter `itemVar`. Anders als der Action-`for_each` bringt jede Iteration ihre eigene Transaktion mit.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `sourceKey` | `sourceKey` | string | ja | – | Variable mit dem Zeilen-Array. |
| `targetAppId` | `targetAppId` | number | ja | – | App der Ziel-Aktion. |
| `actionId` | `actionId` | number | ja | – | Pro Zeile auszuführende Aktion. |
| `itemVar` | `itemVar` | string | – | `item` | Variablenname der aktuellen Zeile. |
| `resultKey` | `resultKey` | string | – | – | Sammel-Ergebnis. |
| `onItemError` | `onItemError` | string | – | `abort` | `abort` kippt den Lauf · `collect` sammelt die gescheiterten Zeilen. |
| `errorKey` | `errorKey` | string | – | – | Ziel der gescheiterten Zeilen (`[{ item, error }]`); nur bei `collect`. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`). Im Workflow dazu `logText`: eine Protokollzeile für Anwender (Token-Vorlage, nach dem Schritt aufgelöst) — sie erscheint im Protokoll des Laufs in „Meine Aufgaben“ und in der Status-Matrix; Rohausgaben sehen Anwender nie._

## Beispiele

### Beispiel 1: Pro Kunde

```json
{ "type": "for_each", "sourceKey": "kunden", "targetAppId": 3, "actionId": 8, "itemVar": "kunde" }
```

## Tipps & Stolperfallen

- Mit `onItemError: 'collect'` kippt eine einzelne abgelehnte Zeile nicht mehr den ganzen Lauf — sie landet samt Meldung unter `errorKey`. Zum Aufbewahren ein `upsert_record` anhängen: die Fehler-Ablage, die man sonst von Hand baut.

## Verwandte Elemente

- parallel – nebenläufig
- invoke_action – einmalig
