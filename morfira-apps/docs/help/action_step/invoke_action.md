# Aktion aufrufen (`invoke_action`)

> Führt eine Sub-Aktion einmal inline aus; deren Variablen landen unter `${vars.resultKey}`.

## Überblick

Komposition über der Engine: die Ziel-Aktion (derselben App) läuft **inline** auf demselben Transaktions-Client und Variablen-Kontext — kein zweiter Lauf, Atomarität bleibt erhalten. Zyklen werden erkannt und abgebrochen.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `actionId` | `actionId` | number | ja | – | ID der Sub-Aktion (gleiche App). |
| `resultKey` | `resultKey` | string | – | – | Variablen der Sub-Aktion hier ablegen. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`)._

## Beispiele

### Beispiel 1: Gemeinsame Prüf-Aktion

```json
{ "type": "invoke_action", "actionId": 7, "resultKey": "pruefung" }
```

## Verwandte Elemente

- for_each – pro Zeile aufrufen
- try – Fehler abfangen
- macro – Manifest-Makro
