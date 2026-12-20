# Übernahme aus Datenbank (`db_transfer`)

> Übernimmt eine Tabelle oder Abfrage einer externen Datenbank in eine Tabelle der (Ziel-)App — alle Zeilen in einem Schritt.

## Überblick

Derselbe Weg wie der Übernahme-Dialog im Arbeitsplatz „Datenbank": lesen über die externe Quelle (höchstens 100 000 Zeilen), Werte umformen, schreiben mit der Feldprüfung der Tabelle; was nicht passt, wird ausgelassen und gezählt. Mit einem Zeitplan ist das der **regelmäßige Abgleich** — am bequemsten eingerichtet über „Regelmäßig abgleichen" im Übernahme-Dialog. Ohne `keyColumn` ist nur `replace` erlaubt (sonst verdoppelte jeder Lauf den Bestand). Liefert die Quelle bei `replace` nichts, bleibt die Tabelle unverändert; vor jedem Ersetzen liegt der alte Bestand im Papierkorb.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `targetAppId` | `targetAppId` | number | ja | – | Ziel-App. |
| `connectorId` | `connectorId` | number | ja | – | Externe Quelle (eigene oder für die App freigegebene globale). |
| `source` | `source` | Objekt | ja | – | `{ "kind": "table", "schema"?, "name" }` oder `{ "kind": "query", "sql" }` (nur lesend, Platzhalter werden nicht aufgelöst). |
| `collection` | `collection` | string | ja | – | Zieltabelle (muss es geben). |
| `mapping` | `mapping` | Array | ja | – | `[{ "column": "Spalte der Quelle", "field": "Feld der Tabelle" }]`. |
| `keyColumn` | `keyColumn` | string | – | – | Spalte der Quelle, deren Wert der Schlüssel wird — Voraussetzung für `upsert`. |
| `mode` | `mode` | string | – | `upsert` | `upsert` (zusammenführen) oder `replace` (Bestand ersetzen). |
| `resultKey` | `resultKey` | string | – | – | Bilanz `{ total, created, updated, skipped, removed }`. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`). Im Workflow dazu `logText`: eine Protokollzeile für Anwender (Token-Vorlage, nach dem Schritt aufgelöst) — sie erscheint im Protokoll des Laufs in „Meine Aufgaben“ und in der Status-Matrix; Rohausgaben sehen Anwender nie._

## Beispiele

### Beispiel 1: Kunden jede Nacht abgleichen

```json
{ "type": "db_transfer", "targetAppId": 3, "connectorId": 7, "source": { "kind": "table", "schema": "public", "name": "kunden" }, "collection": "kunden", "mapping": [{ "column": "Name", "field": "name" }], "keyColumn": "id", "mode": "upsert" }
```

## Verwandte Elemente

- query – lesen
- upsert_record – einen Datensatz schreiben
