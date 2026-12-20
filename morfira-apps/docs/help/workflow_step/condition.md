# Bedingung (`condition`)

> Vergleicht zwei token-aufgelöste Werte und verzweigt über true/false.

## Überblick

Wie die Action-`condition`: `left`/`right` werden mit `operator` verglichen; ohne true/false-Kante bestimmt `onFalse` (`stop`/`continue`) das Verhalten.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `left` | `left` | string | ja | – | Linker Wert (token-aufgelöst). |
| `operator` | `operator` | Auswahl | ja | – | `==` `!=` `>` `<` `>=` `<=` `empty` `not_empty`. |
| `right` | `right` | string | – | – | Rechter Wert. |
| `onFalse` | `onFalse` | Auswahl | – | `stop` | `stop` · `continue`. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`). Im Workflow dazu `logText`: eine Protokollzeile für Anwender (Token-Vorlage, nach dem Schritt aufgelöst) — sie erscheint im Protokoll des Laufs in „Meine Aufgaben“ und in der Status-Matrix; Rohausgaben sehen Anwender nie._

## Beispiele

### Beispiel 1: Schwelle prüfen

```json
{ "type": "condition", "left": "${vars.summe}", "operator": ">=", "right": "1000" }
```

## Verwandte Elemente

- switch – mehrfach
- ai_condition – KI entscheidet
