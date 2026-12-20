# Bedingung (`condition`)

> Vergleicht zwei token-aufgelöste Werte; bei `false` Lauf stoppen oder fortsetzen.

## Überblick

Verzweigt den Lauf. `left`/`right` werden token-aufgelöst und mit `operator` verglichen. Über die `true`/`false`-Kanten im Flow geht es weiter; `onFalse` bestimmt das Verhalten ohne Verzweigungskante.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `left` | `left` | string | ja | – | Linker Vergleichswert (token-aufgelöst). |
| `operator` | `operator` | Auswahl | ja | – | `==` `!=` `>` `<` `>=` `<=` `empty` `not_empty`. |
| `right` | `right` | string | – | – | Rechter Vergleichswert (bei `empty`/`not_empty` leer). |
| `onFalse` | `onFalse` | Auswahl | – | `stop` | `stop` = Lauf beenden · `continue` = weiterlaufen. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`)._

## Beispiele

### Beispiel 1: Nur wenn Betrag > 0

```json
{ "type": "condition", "left": "${vars.betrag}", "operator": ">", "right": "0" }
```

## Verwandte Elemente

- switch – mehrfache Verzweigung
- validate – Regelprüfung über Zeilen
