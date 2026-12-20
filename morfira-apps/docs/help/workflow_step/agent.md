# Agent (`agent`)

> Ein Agent des Core bearbeitet eine Aufgabe — mit seinen Werkzeugen, Unteragenten und Freigaben; der Schritt verzweigt danach, ob etwas auf eine Freigabe wartet.

## Überblick

Startet einen **Agenten aus Morfira Core** (angelegt unter _KI & Wissen › Agenten_ oder im Agenten-Arbeitsplatz einer App) und gibt ihm die Aufgabe aus `question`. Der Agent arbeitet mit allem, was er mitbringt: Werkzeuge, ganze MCP-Server, Unteragenten, Wissen. Was er **nach außen** tun will, fragt er als Freigabe an — sie erscheint in der _Aufsicht_ bei der Person, die den Agenten verantwortet.

Der Schritt legt unter `resultKey` ab:

| Feld        | Inhalt                                                                                              |
| ----------- | --------------------------------------------------------------------------------------------------- |
| `answer`    | die Antwort als Text                                                                                |
| `data`      | die Antwort als **Objekt**, wenn der Agent ein Ausgabe-Schema hat und sie dazu passt — sonst `null` |
| `runId`     | die Kennung des Laufs im Core (Agenten-Läufe)                                                       |
| `approvals` | die Kennungen der Freigaben, die der Lauf angefragt hat                                             |
| `agentPath` | welche Agenten beteiligt waren                                                                      |
| `toolCalls` | wie viele Werkzeugaufrufe es gab                                                                    |

**Zwei Ausgänge:** `done` (✓) — fertig, nichts wartet; `pending` (⏳) — der Agent hat mindestens eine Freigabe angefragt. Scheitert der Lauf oder wird er abgebrochen, scheitert der Schritt (`onError`, oder ein `try` darum).

Der Lauf geschieht **im Auftrag** dessen, der den Workflow trägt: Er steht im Nachweis des Core als „gestartet von“, und er zählt gegen das KI-Kontingent (Art „Agent des Core“).

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `agent` | `agent` | string | ja | – | Name des Agenten im Core. |
| `question` | `question` | string | ja | – | Die Aufgabe (token-aufgelöst). |
| `resultKey` | `resultKey` | string | ja | – | Variable für das Ergebnis. |
| `variables` | `variables` | object | – | – | Variablen des Agenten (Werte token-aufgelöst). **Nur freigegebene:** Was der Agent fest vorgibt, lehnt der Core ab, und der Schritt scheitert. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`). Im Workflow dazu `logText`: eine Protokollzeile für Anwender (Token-Vorlage, nach dem Schritt aufgelöst) — sie erscheint im Protokoll des Laufs in „Meine Aufgaben“ und in der Status-Matrix; Rohausgaben sehen Anwender nie._

## Beispiele

### Beispiel 1: Mahnentwurf je offener Rechnung

```json
{
  "type": "agent",
  "agent": "mahnwesen",
  "question": "Prüfe Rechnung ${vars.rechnung.nr} von ${vars.rechnung.kunde} und entwirf eine Mahnung.",
  "variables": { "ton": "freundlich" },
  "resultKey": "mahnung"
}
```

Hat der Agent `mahnwesen` ein Ausgabe-Schema mit `betreff` und `text`, steht der Entwurf in `${vars.mahnung.data.betreff}`. Will er die Mahnung versenden, wartet der Versand als Freigabe — der Schritt geht dann über `pending`, wo zum Beispiel ein `notify`-Schritt den Verantwortlichen erinnert.

## Verwandte Elemente

- ai_completion – eine einzelne Modellantwort ohne Werkzeuge
- council – mehrere Rollen beraten, ohne Werkzeuge
- approval – eine Freigabe im Workflow selbst
