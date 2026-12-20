# Record löschen (`delete_record`)

> Entfernt einen Record aus dem Record-Store einer (Ziel-)App.

## Überblick

Löscht den Record mit `recordKey` aus `collection` der `targetAppId`.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `targetAppId` | `targetAppId` | number | ja | – | Ziel-App. |
| `collection` | `collection` | string | ja | – | Tabelle. |
| `recordKey` | `recordKey` | string | ja | – | Zu löschender Schlüssel. |
| `resultKey` | `resultKey` | string | – | – | Anzahl gelöschter Zeilen. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`). Im Workflow dazu `logText`: eine Protokollzeile für Anwender (Token-Vorlage, nach dem Schritt aufgelöst) — sie erscheint im Protokoll des Laufs in „Meine Aufgaben“ und in der Status-Matrix; Rohausgaben sehen Anwender nie._

## Beispiele

### Beispiel 1: Aufräumen

```json
{ "type": "delete_record", "targetAppId": 3, "collection": "temp", "recordKey": "${vars.id}" }
```

## Verwandte Elemente

- upsert_record – schreiben
