# Event senden (`emit_event`)

> Emittiert ein Domänen-Event auf den Workflow-Bus (explizite Verkettung).

## Überblick

Stößt andere Workflows an, die auf das Event-Muster hören. **Mit `broadcast`** erreicht das Event zusätzlich die offenen Seiten aller Nutzer mit Zugriff auf die Ziel-App (SSE, RBAC-gescoped) — dort konsumierbar über UI-Regeln mit Trigger „Event empfangen". Da Workflows app-übergreifend sind, ist die Ziel-App bei `broadcast` explizit anzugeben (`targetAppId`); ohne sie wird die Seiten-Zustellung übersprungen.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `eventName` | `eventName` | string | ja | – | Event-Name. |
| `payload` | `payload` | Objekt | – | – | Nutzdaten (JSON). |
| `broadcast` | `broadcast` | boolean | – | `false` | Zusätzlich per SSE an offene Seiten der Ziel-App senden. |
| `targetAppId` | `targetAppId` | number | – | – | App, deren berechtigte Nutzer das Event erhalten — Pflicht bei `broadcast`. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`). Im Workflow dazu `logText`: eine Protokollzeile für Anwender (Token-Vorlage, nach dem Schritt aufgelöst) — sie erscheint im Protokoll des Laufs in „Meine Aufgaben“ und in der Status-Matrix; Rohausgaben sehen Anwender nie._

## Beispiele

### Beispiel 1: Folge anstoßen

```json
{ "type": "emit_event", "eventName": "freigabe:erteilt", "payload": { "id": "${vars.id}" } }
```

### Beispiel 2: Offene Seiten einer App aktualisieren

```json
{ "type": "emit_event", "eventName": "freigabe:erteilt", "payload": { "id": "${vars.id}" }, "broadcast": true, "targetAppId": 3 }
```

## Verwandte Elemente

- invoke_workflow – direkter Aufruf
