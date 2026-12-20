# KI-Gremium (`council`)

> Mehrere KI-Rollen beraten dieselbe Frage; der Schritt verzweigt an ihrer Einigkeit (Konsens/Dissens).

## Überblick

Ruft ein **Council-Setup** in Morfira Core auf (dort `mode: council`) und legt dessen vollständiges Ergebnis unter `resultKey` ab: `synthesis`, `byMember` (Antwort je Rolle), `consensus`, `agreements`, `disagreements`, `failed`, `budget`. Der Schritt hat **zwei Ausgänge**: `consensus` ab der Schwelle, `dissent` darunter. Konnte der Rat keine Haltungen zuordnen (`consensus: null`), geht es über `dissent` — im Zweifel entscheidet ein Mensch, weshalb dort meist ein `approval`-Schritt hängt.

Zwei Dinge sind vor dem Einsatz zu bedenken. **Laufzeit:** Ein Rat aus fünf Rollen über drei Runden macht fünfzehn Modellaufrufe — was als `ai_completion` Sekunden dauerte, dauert hier Minuten. **Kosten:** Sie vervielfachen sich im selben Maß. Wer nur eine bessere Antwort will und die Struktur nicht braucht, wählt das Council-Setup einfach als Modell in `ai_completion`.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `question` | `question` | string | ja | – | Die Frage an das Gremium (token-aufgelöst). |
| `model` | `model` | string | ja | – | Das Council-Setup aus Core (Auswahlfeld „Modell"). |
| `resultKey` | `resultKey` | string | ja | – | Variable für das vollständige Ergebnis. |
| `systemPrompt` | `systemPrompt` | string | – | – | Zusätzliche Anweisung an alle Rollen. |
| `consensusThreshold` | `consensusThreshold` | number | – | `0.7` | Ab welcher Einigkeit (0–1) der Konsens-Ausgang genommen wird. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`). Im Workflow dazu `logText`: eine Protokollzeile für Anwender (Token-Vorlage, nach dem Schritt aufgelöst) — sie erscheint im Protokoll des Laufs in „Meine Aufgaben“ und in der Status-Matrix; Rohausgaben sehen Anwender nie._

## Beispiele

### Beispiel 1: Bei Uneinigkeit einen Menschen fragen

```json
{ "type": "council", "model": "@core/produktentscheidung",
  "question": "Sollen wir ${vars.vorhaben} umsetzen?",
  "resultKey": "rat", "consensusThreshold": 0.7 }
```
Der `consensus`-Ausgang führt weiter, der `dissent`-Ausgang auf einen `approval`-Schritt. Danach steht die Synthese in `${vars.rat.synthesis}`, die Stimme einer Rolle in `${vars.rat.byMember.skeptiker}`.

## Verwandte Elemente

- ai_completion – eine Stimme (ein Council-Setup ist dort als Modell wählbar)
- approval – der übliche Anschluss am Dissens-Ausgang
- ai_condition – Ja/Nein statt Beratung
