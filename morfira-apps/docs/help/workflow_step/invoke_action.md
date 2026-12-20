# Aktion ausführen (`invoke_action`)

> Führt eine Aktion einer (Ziel-)App aus; deren Ergebnis-Vars optional unter `${vars.resultKey}`.

## Überblick

Die Brücke vom Workflow zur Action-Engine. `targetAppId` + `actionId` benennen die auszuführende Aktion (cross-app möglich). Die Aktion läuft in ihrer eigenen Transaktion.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `targetAppId` | `targetAppId` | number | ja | – | App, deren Aktion ausgeführt wird. |
| `actionId` | `actionId` | number | ja | – | ID der Aktion. |
| `resultKey` | `resultKey` | string | – | – | Ergebnis-Vars der Aktion hier ablegen. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`). Im Workflow dazu `logText`: eine Protokollzeile für Anwender (Token-Vorlage, nach dem Schritt aufgelöst) — sie erscheint im Protokoll des Laufs in „Meine Aufgaben“ und in der Status-Matrix; Rohausgaben sehen Anwender nie._

## Beispiele

### Beispiel 1: Rechnung erstellen

```json
{ "type": "invoke_action", "targetAppId": 3, "actionId": 12, "resultKey": "rechnung" }
```

## Verwandte Elemente

- invoke_workflow – anderen Workflow starten
- for_each – pro Zeile
- parallel – mehrere parallel
