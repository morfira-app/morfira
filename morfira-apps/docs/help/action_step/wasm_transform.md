# WASM-Transformation (`wasm_transform`)

> Wendet eine skill-bereitgestellte, sandboxed WASM-Transform auf `${vars.sourceKey}` an.

## Überblick

Stufe C (AL5): rein rechnende Transformation in einer WASM-Sandbox (kein Netz/FS/Zeit; harte CPU-/Memory-/Timeout-Limits). `fn` ist der Schlüssel der vom Skill bereitgestellten Funktion; das Ergebnis-Array landet unter `resultKey`.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `fn` | `fn` | string | ja | – | fnKey der Skill-Transform (transform-fn-Seam). |
| `sourceKey` | `sourceKey` | string | ja | – | Variable mit dem Eingangs-Array. |
| `resultKey` | `resultKey` | string | ja | – | Variable für das Ergebnis. |
| `params` | `params` | Objekt<string> | – | – | Token-aufgelöste Parameter an die Funktion. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`)._

## Beispiele

### Beispiel 1: Skill-Berechnung

```json
{ "type": "wasm_transform", "fn": "scoring", "sourceKey": "rows", "resultKey": "scored" }
```

## Tipps & Stolperfallen

- Erfordert einen installierten Skill, der die `compute:wasm`-Funktion bereitstellt.

## Verwandte Elemente

- transform – eingebaute Operationen
- remote_call – Out-of-Process-Logik
