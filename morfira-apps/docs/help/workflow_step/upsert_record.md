# Record schreiben (`upsert_record`)

> Schreibt einen Record in den Record-Store einer (Ziel-)App (Patch-Merge).

## Überblick

Cross-app-Schreiben. Ohne `recordKey` neuer Datensatz, sonst Merge. `data` ist eine Feld→Wert-Map (string/number/boolean/null).

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `targetAppId` | `targetAppId` | number | ja | – | Ziel-App. |
| `collection` | `collection` | string | ja | – | Tabelle. |
| `recordKey` | `recordKey` | string | – | – | Schlüssel; leer ⇒ neu. |
| `data` | `data` | Objekt | ja | – | Feld→Wert (Strings token-aufgelöst). |
| `resultKey` | `resultKey` | string | – | – | Erzeugter Schlüssel. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`). Im Workflow dazu `logText`: eine Protokollzeile für Anwender (Token-Vorlage, nach dem Schritt aufgelöst) — sie erscheint im Protokoll des Laufs in „Meine Aufgaben“ und in der Status-Matrix; Rohausgaben sehen Anwender nie._

## Beispiele

### Beispiel 1: Status fortschreiben

```json
{ "type": "upsert_record", "targetAppId": 3, "collection": "vorgaenge", "recordKey": "${vars.id}", "data": { "status": "freigegeben" } }
```

## Verwandte Elemente

- delete_record – löschen
- query – lesen
