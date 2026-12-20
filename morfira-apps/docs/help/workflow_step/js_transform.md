# Rechenvorschrift (Sandbox) (`js_transform`)

> Führt eine **gespeicherte** Rechenvorschrift einer App in der QuickJS-Sandbox aus (ADR 0068).

## Überblick

Für Umformungen, die die deklarativen `transform`-Operationen nicht abdecken. Der Code kommt aus der App (*Bausteine → Rechenvorschriften*), nicht aus dem Schritt: Läge er im Schritt, reiste LLM-erzeugter Code bei jedem Lauf mit — angreifbar und über die Zeit nicht reproduzierbar. `${vars.resultKey}` erhält `{ ok, value, error, durationMs, codeHash }`.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `targetAppId` | `targetAppId` | number | ja | – | App, der die Vorschrift gehört. |
| `fn` | `fn` | string | ja | – | Name der gespeicherten Vorschrift. |
| `input` | `input` | string | – | `{}` | Token-Template der Eingabe. |
| `failOnError` | `failOnError` | boolean | – | `true` | `false`: der Lauf geht weiter, der Status steht in `.ok`. |
| `resultKey` | `resultKey` | string | ja | – | Variable für das Ergebnis-Objekt. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`). Im Workflow dazu `logText`: eine Protokollzeile für Anwender (Token-Vorlage, nach dem Schritt aufgelöst) — sie erscheint im Protokoll des Laufs in „Meine Aufgaben“ und in der Status-Matrix; Rohausgaben sehen Anwender nie._

## Beispiele

### Beispiel 1: Beträge normalisieren

```json
{ "type": "js_transform", "targetAppId": 3, "fn": "normalisiere_betraege", "input": "${vars.zeilen}", "resultKey": "sauber" }
```

## Tipps & Stolperfallen

- Kein Zugriff auf Netz, Dateisystem, Uhr oder Zufall — die Vorschrift ist rein und damit wiederholbar.
- Erst `transform` versuchen: Was deklarativ geht, braucht keinen Code und keine Prüfung.

## Verwandte Elemente

- transform – deklarativ umformen
- remote_call – außerhalb des Prozesses
