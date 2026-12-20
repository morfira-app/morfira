# Variable setzen (`set_variable`)

> Setzt eine Lauf-Variable `${vars.key}` — aus einem token-aufgelösten Text oder, mit einem einzelnen Platzhalter, aus einem ganzen Datensatz oder einer Liste.

## Überblick

Legt Zwischenwerte ab, die folgende Schritte über `${vars.key}` nutzen.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `key` | `key` | string | ja | – | Variablenname. |
| `value` | `value` | string | ja | – | Wert (token-aufgelöst). Steht hier nur ein Platzhalter für einen Datensatz oder eine Liste, wird er als Ganzes übernommen — nicht als Text. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`). Im Workflow dazu `logText`: eine Protokollzeile für Anwender (Token-Vorlage, nach dem Schritt aufgelöst) — sie erscheint im Protokoll des Laufs in „Meine Aufgaben“ und in der Status-Matrix; Rohausgaben sehen Anwender nie._

## Beispiele

### Beispiel 1: Marker setzen

```json
{ "type": "set_variable", "key": "stufe", "value": "geprüft" }
```

### Beispiel 2: Liste weiterreichen

```json
{ "type": "set_variable", "key": "zeilen", "value": "${vars.antwort.body.items}" }
```

Die Liste liegt danach unter `${vars.zeilen}` — zum Beispiel als Quelle einer Schleife. Zusammen mit anderem Text (`"Treffer: ${vars.antwort.body.items}"`) bleibt der Wert Text.

## Verwandte Elemente

- transform – Zeilen umformen
