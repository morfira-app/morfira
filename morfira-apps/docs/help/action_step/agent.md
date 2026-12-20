# Agent (`agent`)

> Ein Agent des Core bearbeitet eine Aufgabe; sein Ergebnis — Text, strukturierte Daten, wartende Freigaben — liegt danach in einer Variable.

## Überblick

Startet einen **Agenten aus Morfira Core** mit der Aufgabe aus `question` — zum Beispiel hinter einem Knopf auf einer Seite. Der Agent arbeitet mit seinen Werkzeugen, Unteragenten und seinem Wissen; was er **nach außen** tun will, fragt er als Freigabe an, die in der _Aufsicht_ bei seinem Verantwortlichen erscheint.

Das Ergebnis liegt unter `${vars.<resultKey>}`: `answer` (Text), `data` (Objekt, wenn der Agent ein Ausgabe-Schema hat), `runId`, `approvals` (angefragte Freigaben), `agentPath`, `toolCalls`. Anders als der Workflow-Schritt verzweigt die Aktion nicht — ob etwas wartet, sagt `approvals` (leer = nein); eine Bedingung danach kann darauf prüfen.

Der Lauf geschieht **im Auftrag** dessen, der die Aktion auslöst, steht im Nachweis des Core und zählt gegen das KI-Kontingent. Im Probelauf wird der Agent nicht gestartet.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `agent` | `agent` | string | ja | – | Name des Agenten im Core. |
| `question` | `question` | string | ja | – | Die Aufgabe (token-aufgelöst). |
| `resultKey` | `resultKey` | string | ja | – | Variable für das Ergebnis. |
| `variables` | `variables` | object | – | – | Variablen des Agenten (Werte token-aufgelöst) — nur freigegebene, sonst scheitert der Schritt. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`)._

## Beispiele

### Beispiel 1: Angebot aus dem Datensatz entwerfen

```json
{
  "type": "agent",
  "agent": "angebot",
  "question": "Entwirf ein Angebot für ${record.kunde}: ${record.leistung}.",
  "resultKey": "entwurf"
}
```

Ein folgender `upsert_record` schreibt `${vars.entwurf.data.text}` in das Feld „Angebotstext“.

## Verwandte Elemente

- ai_generate – eine Modellantwort ohne Werkzeuge
- invoke_action – eine andere Aktion aufrufen
