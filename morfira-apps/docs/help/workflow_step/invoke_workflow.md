# Workflow ausführen (`invoke_workflow`)

> Startet einen anderen Workflow und wartet auf dessen Abschluss.

## Überblick

Komposition über Workflows hinweg. Dessen Ergebnis-Vars landen optional unter `resultKey`. Ein Zyklus-Schutz bricht Selbst-/Ring-Aufrufe ab.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `workflowId` | `workflowId` | number | ja | – | ID des zu startenden Workflows. |
| `resultKey` | `resultKey` | string | – | – | Ergebnis-Vars hier ablegen. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`). Im Workflow dazu `logText`: eine Protokollzeile für Anwender (Token-Vorlage, nach dem Schritt aufgelöst) — sie erscheint im Protokoll des Laufs in „Meine Aufgaben“ und in der Status-Matrix; Rohausgaben sehen Anwender nie._

## Beispiele

### Beispiel 1: Teil-Workflow

```json
{ "type": "invoke_workflow", "workflowId": 5, "resultKey": "teil" }
```

## Verwandte Elemente

- invoke_action – einzelne Aktion
