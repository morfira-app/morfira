# Record speichern (`upsert_record`)

> Legt einen Datensatz im App-Record-Store an oder aktualisiert ihn (Patch-Merge).

## Überblick

Der empfohlene Schreibweg in App-eigene Daten. Ohne `recordKey` entsteht ein neuer Datensatz (UUID), mit `recordKey` wird der bestehende per Merge aktualisiert. `data` ist eine Feld→Wert-Map (String-Werte sind token-aufgelöst); alternativ `dataJson` (token-aufgelöster JSON-String; ein Wert in Anführungszeichen bleibt eine Zeichenkette, ein Token an freier Stelle wird nur als vollständiger JSON-Wert übernommen — ein Wert kann so keine weiteren Felder setzen).

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `collection` | `collection` | string | ja | – | Ziel-Tabelle im Record-Store. |
| `recordKey` | `recordKey` | string | – | – | Natürlicher Schlüssel; leer ⇒ neuer Datensatz. |
| `data` | `data` | Objekt | – | – | Feld→Wert (string/number/boolean/null); Strings sind token-aufgelöst. |
| `dataJson` | `dataJson` | string | – | – | Alternative zu `data`: token-aufgelöster JSON-String. |
| `resultKey` | `resultKey` | string | – | – | Legt den (erzeugten) Schlüssel hier ab. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`)._

## Beispiele

### Beispiel 1: Kontakt anlegen/aktualisieren

```json
{
  "type": "upsert_record",
  "collection": "kontakte",
  "recordKey": "${vars.email}",
  "data": { "name": "${vars.name}", "email": "${vars.email}" }
}
```

## Verwandte Elemente

- delete_record – löschen
- query_records – lesen
- import_file – Massen-Import
