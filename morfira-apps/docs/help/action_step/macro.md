# Makro (`macro`)

> Führt ein registriertes Makro (`action_step_type_manifest`) mit Parametern aus.

## Überblick

Der eine generische Runtime-Step (G7 v2). Referenziert über `macroType` ein Manifest; die token-aufgelösten `params` werden als Lauf-Variablen gesetzt und die Body-Kern-Steps des Manifests linear ausgeführt — codelos, kein eval.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `macroType` | `macroType` | string | ja | – | Schlüssel des Makro-Manifests. |
| `params` | `params` | Objekt<string> | – | `{}` | Parameter (string-typisiert, token-aufgelöst). |
| `resultKey` | `resultKey` | string | – | – | Optionaler Ergebnis-Schlüssel. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`)._

## Beispiele

### Beispiel 1: Record-CRUD-Makro

```json
{ "type": "macro", "macroType": "kontakt_anlegen", "params": { "name": "${vars.name}" } }
```

## Tipps & Stolperfallen

- Makros werden im Baustein-Katalog (Building Blocks) gepflegt — neue Makro-Typen erscheinen automatisch in der Palette.

## Verwandte Elemente

- invoke_action – ganze Sub-Aktion aufrufen
