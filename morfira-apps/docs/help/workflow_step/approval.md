# Genehmigung (`approval`)

> Pausiert den Lauf für eine menschliche Entscheidung; verzweigt approved/rejected.

## Überblick

Hält den Workflow an, bis ein Berechtigter zustimmt oder ablehnt (Freigabe-Inbox-Element). Mit `assignTo` wird die Zuständigkeit (User/Gruppe) eingeschränkt. Der Resume folgt der Kante approved bzw. rejected.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `message` | `message` | string | – | – | Hinweistext für den Entscheider. |
| `assignTo` | `assignTo` | Objekt | – | – | `{ kind: "user"\|"group", value }` — Zuständigkeit. Eine Gruppe trifft auch die gleichnamige Fachrolle der App; die Zugewiesenen bekommen eine Benachrichtigung. |
| `pageSlug` | `pageSlug` | string | – | – | Seite der App, auf der die Aufgabe bearbeitet wird — „Meine Aufgaben“, Benachrichtigung und Status-Matrix springen mit `?runId=` dorthin. |
| `requireComment` | `requireComment` | string | – | `never` | `never` · `reject` (Pflicht beim Ablehnen/Zurückgeben) · `always` — vom Server erzwungen. |
| `commentKey` | `commentKey` | string | – | – | Variable, in die die Begründung geschrieben wird (sonst steht sie nur im Protokoll). |
| `dueHours` | `dueHours` | Zahl | – | – | Frist in Stunden. Danach folgt der Lauf der Kante `overdue` (Eskalation); ohne sie werden die Zuständigen einmal erinnert. |
| `notStarter` | `notStarter` | boolean | – | `false` | Vier-Augen-Regel: Wer den Lauf gestartet hat, entscheidet hier nicht — auch kein Admin. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`). Im Workflow dazu `logText`: eine Protokollzeile für Anwender (Token-Vorlage, nach dem Schritt aufgelöst) — sie erscheint im Protokoll des Laufs in „Meine Aufgaben“ und in der Status-Matrix; Rohausgaben sehen Anwender nie._

## Beispiele

### Beispiel 1: Freigabe ab 1000 €

```json
{ "type": "approval", "message": "Bitte Rechnung freigeben", "assignTo": { "kind": "group", "value": "buchhaltung" } }
```

## Tipps & Stolperfallen

- Im Frontend zeigt das `approval-inbox`-Element offene Genehmigungen an — mit `assignTo` nur den Zugewiesenen.
- Eine Freigabe trägt keine Daten: Wer beim Entscheiden etwas erfassen soll, bekommt einen `user_interaction`-Schritt.

## Verwandte Elemente

- user_interaction – Daten erfassen
- condition – automatisch entscheiden
