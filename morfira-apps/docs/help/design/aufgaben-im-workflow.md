# Aufgaben im Workflow (`aufgaben-im-workflow`)

> Wenn ein Mensch in einem Ablauf etwas prüfen, ausfüllen oder freigeben soll: der Schritt legt fest, was er sieht und zurückgibt, eine Seite stellt es dar, „Meine Aufgaben“ zeigt, was wartet.

## Überblick

Eine Aufgabe besteht aus vier Teilen. Fehlt einer, wartet der Lauf, und niemand merkt es.

**1. Der Schritt** — `user_interaction` mit **Feldern** (`fields`). Der Schritt bestimmt, was der Mensch **sieht** (`mode: "show"`), **ändert** (`"edit"`) und **ausfüllt** (`"fill"`) — mit Typ (`text`, `textarea`, `number`, `date`, `select`, `checkbox`, `file`, `rows` für ein Raster), Pflicht und Grenzen. `from` ist der Punkt-Pfad in den Variablen (`angebot.kunde`). Das Ergebnis steht danach in `${vars.<outputKey>.<feld>}`. Der Server liefert der Seite **nur** diese Felder und prüft die Rückgabe dagegen — was die Seite nicht zeigen soll, steht nicht in `fields`. Für ein reines Ja/Nein genügt `approval`.

**2. Wer zuständig ist** — `assignTo`: eine Person (`{ "kind": "user", "value": "mia" }`) oder eine Gruppe (`"group"`); eine Gruppe trifft auch die **Fachrolle** gleichen Namens der App. Die Zuständigen bekommen eine Benachrichtigung, die die Aufgabe öffnet. Bei einer Gruppe übernimmt, wer zuerst „Übernehmen“ klickt oder zwischenspeichert. `notStarter: true` verbietet, dass der Starter selbst entscheidet (vier Augen). `dueHours` setzt eine Frist: danach eine Erinnerung, oder — mit einer Kante am Ausgang ⏰ (`overdue`) — die Eskalation.

**3. Die Seite** — `pageSlug` am Schritt nennt sie; geöffnet wird sie mit `?runId=`. Auf die Seite gehört das Element **`workflow-interaction`**: Es zeigt die Felder, nimmt Dateien an und hat Freigeben, Zurückgeben und Zwischenspeichern. Daneben dürfen beliebige Elemente stehen: Eine Detailkarte oder ein Text mit der Datenquelle **`workflow-task`** zeigt die Felder der Aufgabe (`${page.elements.<ref>.value.kunde}`); ein Eingabe-Element liefert über `fieldRefs` den Wert eines Felds. Die Seite gehört ins Menü nicht hinein (`showInMenu: false`) — man kommt über die Aufgabe dorthin.

**4. Wo man sie findet** — eine Seite mit dem Element **`task-list`** („Meine Aufgaben“), am besten die Startseite der Fachrolle. Es zeigt alle Aufgaben der App, die auf den Betrachter warten, mit Frist, Datensatz und Protokoll. Bindet die App den Workflow sonst nirgends ein (er startet über ein Ereignis), gehören seine Kennung in `workflowIds` des Elements.

**Nachvollziehbar:** `logText` an einem Schritt ist die Zeile, die Anwender im Protokoll des Laufs lesen („Angebot ${vars.nr} an ${vars.kunde} versendet“). `requireComment: "reject"` verlangt beim Zurückgeben eine Begründung. `set_subject` bindet den Lauf an seinen Datensatz; eine `workflow-status`-Matrix auf der Datensatz-Seite zeigt mit `subjectCollection`/`subjectKey` nur dessen Läufe.

**Zweige:** Mit `then`/`else` am Schritt verzweigt der Lauf nach der Entscheidung (freigegeben/zurückgegeben). Ohne sie gehen die Schritte danach nur nach einer Freigabe weiter; ein Zurückgeben beendet den Lauf.

## Voraussetzungen & Grenzen

- Ein Feld, das der Mensch nicht sehen soll, gehört nicht in `fields` — die übrigen Variablen des Laufs erreichen keine Seite.
- Ohne `pageSlug` (oder eine Seite am Element „Meine Aufgaben“) gibt es keinen Absprung: Die Aufgabe steht in der Liste, öffnen lässt sie sich nicht.
- Ein wartender Lauf behält die Fassung, mit der er pausierte: Ein Umbau des Workflows gilt für neue Läufe, nicht für wartende.
- Dateien, die ein Mensch hochlädt, reisen wie jede Datei-Hülle weiter — als Anhang (`send_email`, `source: "var"`) oder abgelegt (`save_resource`).

## Beispiele

### Beispiel 1: Rezept: Angebotsfreigabe im Handwerk

```jsonc
// 1. Knopf auf der Angebotsseite (workflow-trigger): startet mit den Werten der Detailkarte
//    payloadFields nr, kunde, summe, email (defaultValue "${page.elements.angebot.value.kunde}" …),
//    dazu "subjectCollection": "angebote", "subjectKey": "${params.id}" — der Lauf gehört zum Angebot
// 2. Workflow (create_workflow): Angebot prüfen lassen, dann versenden
{ "name": "Angebotsfreigabe", "steps": [
  { "type": "user_interaction", "name": "Angebot prüfen", "message": "Angebot ${vars.nr} prüfen",
    "assignTo": { "kind": "group", "value": "meister" }, "pageSlug": "angebot-pruefen", "dueHours": 48,
    "requireComment": "reject", "outputKey": "pruefung",
    "logText": "Angebot ${vars.nr} liegt zur Prüfung beim Meister",
    "fields": [
      { "key": "kunde", "mode": "show", "label": "Kunde" },
      { "key": "summe", "mode": "edit", "type": "number", "min": 0 },
      { "key": "rabatt", "mode": "fill", "type": "number", "required": true, "max": 15 },
      { "key": "aufmass", "mode": "fill", "type": "file", "label": "Aufmaß" } ],
    "then": [ { "type": "send_email", "to": "${vars.email}", "subject": "Ihr Angebot ${vars.nr}",
      "body": "…", "attachments": [ { "source": "var", "sourceKey": "pruefung.aufmass" } ],
      "logText": "Angebot ${vars.nr} an ${vars.kunde} versendet" } ] } ] }
// 3. Seite „angebot-pruefen“ (nicht im Menü): workflow-interaction, dazu eine Detailkarte
//    mit der Datenquelle { "type": "workflow-task" }
// 4. Startseite der Fachrolle „meister“: task-list mit "pageSlug": "angebot-pruefen"
```

## Verwandte Elemente

- user_interaction – der Schritt
- workflow-interaction – die Seite
- task-list – Meine Aufgaben
- approval – nur Ja/Nein
