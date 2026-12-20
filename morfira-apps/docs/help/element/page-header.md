# Seitenkopf (`page-header`)

> Der Kopf einer Seite: Titel, ein Satz Zweck und bis zu zwei Knöpfe rechts — die Hauptaktion hervorgehoben, eine zweite zurückhaltend.

## Überblick

Steht oben auf der Seite und sagt, wo man ist und was hier zu tun ist. `title` ist die Überschrift (leer: der Name der Seite, wie im Menü), `description` ein Satz Zweck darunter. `primaryAction` ist der Knopf in der Akzentfarbe der App, `secondaryAction` ein zurückhaltender daneben; jede Aktion öffnet eine Seite (`navigate` mit `url`), sendet ein Ereignis (`emit_event` mit `eventName` — ein Dialog mit diesem Öffnen-Ereignis geht auf) oder führt einen Ablauf aus (`run_action` mit `actionId`, danach optional `reloadRefs`). Die Höhe kommt aus dem Inhalt, nicht aus Rasterzeilen: Das Raster misst die Zeile des Kopfs zur Laufzeit, es bleibt kein Leerraum darunter und nichts wird abgeschnitten. Titel und Lage sind dieselben wie beim Seitentitel, den die Plattform in der aktuellen Optik über eine Seite ohne Kopf setzt — steht ein Seitenkopf oben, setzt sie keinen.

## Voraussetzungen & Grenzen

- Ein Seitenkopf gehört an den Anfang der Seite: `layout_page` setzt ihn immer in den Abschnitt `page-header` ganz oben, auch wenn er in einem anderen Abschnitt genannt oder vergessen wurde. Als Kopf zählt er nur, wenn er oben links steht und keine Sichtbarkeitsregel trägt — sonst setzt die Plattform zusätzlich den Seitentitel.
- Ein Knopf erscheint nur mit `label`. Fehlt sein Ziel (`url`, `eventName` bzw. `actionId`), steht er gesperrt da.
- Soll der Seitenkopf neue Einträge einer Tabelle derselben Seite anlegen, sendet er per `emit_event` deren Öffnen-Ereignis (`options.editing.addRow.openEvent` der Tabelle) — die Erfassung öffnet wie mit dem Knopf „Neue Zeile“, und der kann an der Tabelle weg (`showButton: false`). Sonst öffnet er per `emit_event` einen Dialog mit einem Formular (Öffnen-Ereignis des Dialogs) oder führt per `navigate` zu einer Erfassungsseite.
- Am Tablet brechen die Knöpfe unter den Titel um, statt ihn zu überdecken; sie sind dort mindestens 44 px hoch.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Titel | `config.title` | Text/Token | – | – | Die Überschrift der Seite — derselbe Platz und dieselbe Größe wie der Seitentitel, den die Plattform sonst setzt. Leer: der Name der Seite (wie im Menü). Tokens erlaubt, etwa ${params.projekt}. (Fach: Inhalt, Kernfeld) |
| Zweck | `config.description` | Text/Token | – | – | Ein Satz unter dem Titel: wofür die Seite da ist oder was hier zu tun ist. Leer: nur der Titel. (Fach: Inhalt, Kernfeld) |
| Hauptaktion | `config.primaryAction.label` | Text/Token | – | – | Die Aufschrift des hervorgehobenen Knopfs rechts im Kopf, in der Akzentfarbe der App. Sie benennt die Tat (»Zeit erfassen«). Leer: kein Knopf. (Fach: Verhalten, Kernfeld) |
| Beim Klick | `config.primaryAction.type` | Auswahl | – | `navigate` | Was der Knopf tut: eine Seite oder Adresse öffnen, ein Ereignis auf der Seite senden (öffnet etwa einen Dialog mit diesem Öffnen-Ereignis) oder einen Ablauf ausführen. Optionen: `navigate`, `emit_event`, `run_action` (Fach: Verhalten) |
| Ziel-Adresse | `config.primaryAction.url` | Text/Token | – | – | z. B. /app/seite oder ?dialog=neu nur wenn `primaryAction.type` = `navigate` (Fach: Verhalten) |
| Ereignis-Name | `config.primaryAction.eventName` | Text | – | – | Name des Ereignisses. Ein Dialog, dessen Öffnen-Ereignis so heißt, geht auf. nur wenn `primaryAction.type` = `emit_event` (Fach: Verhalten) |
| Ablauf | `config.primaryAction.actionId` | Zahl | – | – | ID der auszuführenden Aktion. nur wenn `primaryAction.type` = `run_action` (Fach: Verhalten) |
| Zweite Aktion | `config.secondaryAction.label` | Text/Token | – | – | Die Aufschrift eines zweiten, zurückhaltenden Knopfs links neben der Hauptaktion. Leer: kein zweiter Knopf. (Fach: Verhalten) |
| Beim Klick | `config.secondaryAction.type` | Auswahl | – | `navigate` | Was der zweite Knopf tut — wie bei der Hauptaktion. Optionen: `navigate`, `emit_event`, `run_action` (Fach: Verhalten) |
| Ziel-Adresse | `config.secondaryAction.url` | Text/Token | – | – | z. B. /app/seite nur wenn `secondaryAction.type` = `navigate` (Fach: Verhalten) |
| Ereignis-Name | `config.secondaryAction.eventName` | Text | – | – | nur wenn `secondaryAction.type` = `emit_event` (Fach: Verhalten) |
| Ablauf | `config.secondaryAction.actionId` | Zahl | – | – | ID der auszuführenden Aktion. nur wenn `secondaryAction.type` = `run_action` (Fach: Verhalten) |
| Hauptaktion: danach neu laden | `config.primaryAction.reloadRefs` | Text | – | – | Nach erfolgreichem Ablauf der Hauptaktion diese Elemente neu laden — Namen durch Komma getrennt. Leer lädt nichts neu. nur wenn `primaryAction.type` = `run_action` (Fach: Ausgabe) |
| Zweite Aktion: danach neu laden | `config.secondaryAction.reloadRefs` | Text | – | – | Wie bei der Hauptaktion, für den zweiten Knopf. nur wenn `secondaryAction.type` = `run_action` (Fach: Ausgabe) |

## Beispiele

### Beispiel 1: Startseite mit Haupt- und Zweitaktion

```json
{ "type": "page-header", "config": { "title": "Wochenstart", "description": "Ihre Projekte, die Fristen der nächsten 14 Tage und was liegen geblieben ist.", "primaryAction": { "label": "Zeit erfassen", "type": "navigate", "url": "/${app.APP_SLUG}/zeiterfassung" }, "secondaryAction": { "label": "Termin anlegen", "type": "emit_event", "eventName": "termin_neu" } } }
```

### Beispiel 2: Nur Zweck — der Titel kommt aus dem Seitennamen

```json
{ "type": "page-header", "config": { "description": "Artikel mit Einkaufs- und Verkaufspreis und Lagerbestand." } }
```

## Tipps & Stolperfallen

- Eine benannte Hauptaktion je Seite genügt; die zweite Aktion ist für Seltenes (Import, Export, Bericht).
- Den Zweck als einen Satz schreiben, der sagt, wofür die Seite da ist — nicht, was man auf ihr sieht.
- Ein Text-Element mit Überschrift oben bleibt ebenfalls ein Kopf. Der Seitenkopf bringt dazu die Knöpfe rechts, das gemeinsame Maß mit dem Seitentitel und die Höhe aus dem Inhalt.

## Verwandte Elemente

- text – Text oder Markdown, mit Überschrift am Anfang ebenfalls ein Kopf
- button – einzelner Knopf mit Aktion
- dialog – öffnet sich auf ein Ereignis des Seitenkopfs
