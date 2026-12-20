# User-Interaktion (`user_interaction`)

> Pausiert für eine echte Daten-Interaktion: editierbares Grid, dann freigeben/ablehnen.

## Überblick

Über `approval` hinaus: die Zeilen aus `${vars.inputKey}` werden auf einer Standard-Seite editierbar dargestellt. Der zugewiesene Nutzer ändert Zellen, fügt Zeilen hinzu/löscht sie, befüllt Zusatzspalten, speichert zwischen und gibt schließlich frei (released) oder lehnt ab (rejected). Das Ergebnis landet in `${vars.outputKey}`.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `message` | `message` | string | – | – | Hinweistext. |
| `assignTo` | `assignTo` | Objekt | – | – | `{ kind, value }` — Zuständigkeit. |
| `inputKey` | `inputKey` | string | – | – | Variable mit den editierbaren Zeilen. |
| `outputKey` | `outputKey` | string | – | `inputKey/interactionResult` | Variable für das Ergebnis. |
| `columns` | `columns` | Liste | – | – | Spalten `{ key, label?, editable?, additional?, inputType?, … }`. |
| `allowAddRows` | `allowAddRows` | boolean | – | `true` | Zeilen hinzufügen erlauben. |
| `allowDeleteRows` | `allowDeleteRows` | boolean | – | `true` | Zeilen löschen erlauben. |
| `fields` | `fields` | Liste | – | – | Aufgaben-Vertrag: Felder `{ key, mode: show\|edit\|fill, type?, from?, label?, required?, options?, min?, max?, pattern?, columns? }`. Gesetzt ⇒ `${vars.outputKey}` wird ein Objekt je Feld; `inputKey`/`columns` gelten nicht. `required` gilt für die Freigabe; Zurückgeben verlangt keine Pflichtfelder, nur die Begründung (`requireComment`). |
| `pageSlug` | `pageSlug` | string | – | – | Seite der App, auf der die Aufgabe bearbeitet wird — „Meine Aufgaben“, Benachrichtigung und Status-Matrix springen mit `?runId=` dorthin. |
| `requireComment` | `requireComment` | string | – | `never` | `never` · `reject` (Pflicht beim Ablehnen/Zurückgeben) · `always` — vom Server erzwungen. |
| `commentKey` | `commentKey` | string | – | – | Variable, in die die Begründung geschrieben wird (sonst steht sie nur im Protokoll). |
| `dueHours` | `dueHours` | Zahl | – | – | Frist in Stunden. Danach folgt der Lauf der Kante `overdue` (Eskalation); ohne sie werden die Zuständigen einmal erinnert. |
| `notStarter` | `notStarter` | boolean | – | `false` | Vier-Augen-Regel: Wer den Lauf gestartet hat, entscheidet hier nicht — auch kein Admin. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`). Im Workflow dazu `logText`: eine Protokollzeile für Anwender (Token-Vorlage, nach dem Schritt aufgelöst) — sie erscheint im Protokoll des Laufs in „Meine Aufgaben“ und in der Status-Matrix; Rohausgaben sehen Anwender nie._

## Beispiele

### Beispiel 1: Angebot prüfen: sehen, ändern, ausfüllen, Datei anhängen

```json
{ "type": "user_interaction", "message": "Angebot ${vars.angebot.nr} prüfen", "assignTo": { "kind": "group", "value": "meister" }, "outputKey": "pruefung", "fields": [ { "key": "kunde", "mode": "show", "from": "angebot.kunde", "label": "Kunde" }, { "key": "summe", "mode": "edit", "type": "number", "from": "angebot.summe", "min": 0 }, { "key": "rabatt", "mode": "fill", "type": "number", "required": true, "max": 15 }, { "key": "aufmass", "mode": "fill", "type": "file", "label": "Aufmaß" } ] }
```

### Beispiel 2: Positionen prüfen lassen

```json
{ "type": "user_interaction", "inputKey": "positionen", "outputKey": "geprueft", "columns": [ { "key": "menge", "editable": true, "inputType": "number" } ] }
```

## Tipps & Stolperfallen

- Das `workflow-interaction`-Element rendert die Interaktionsseite.
- Mit `fields` legt der **Schritt** fest, was der Mensch sieht (`show`), ändert (`edit`) und ausfüllt (`fill`); die Seite stellt es nur dar. Der Server liefert nur diese Felder aus — nie die übrigen Variablen des Laufs — und prüft die Rückgabe dagegen. Andere Elemente der Aufgabenseite lesen die Felder über eine Datenquelle vom Typ `workflow-task` (`${page.elements.<ref>.value.<feld>}`).
- Dateien: `type: "file"` zeigt (`show`, etwa das PDF aus `render_report`) oder nimmt eine Datei an (`fill`). Hochgeladene Dateien liegen in der Lauf-Ablage und reisen danach wie jede Datei-Hülle — `send_email`-Anhang `source: var`, `save_resource`.
- Der Server prüft die Rückgabe gegen den Schritt: Nur-Lese-Spalten behalten die Werte aus `${vars.inputKey}`, `allowAddRows`/`allowDeleteRows` gelten auch für Direktaufrufe, und jede bearbeitbare Zelle wird gegen `required`, `min`/`max`, `options` und `pattern` geprüft. Was nicht passt, setzt den Lauf nicht fort.

## Verwandte Elemente

- approval – nur Ja/Nein
- workflow-interaction (Element)
