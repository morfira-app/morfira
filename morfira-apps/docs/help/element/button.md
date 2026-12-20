# Button (`button`)

> Eine Schaltfläche, die navigiert, Daten neu lädt, ein Event sendet oder eine Aktion auslöst.

## Überblick

Interaktives Element. `action.type` bestimmt das Verhalten: `navigate` (mit `url`), `reload_data`, `emit_event` (mit `eventName`) oder `run_action` (mit `actionId` + optionalen `params`). Eine optionale `confirm`-Konfiguration blendet eine Rückfrage vor der Ausführung ein. Bei `run_action` können Ergebnis-Variablen der Aktion über `resultMappings` in Seiten-Elemente zurückfließen.

## Voraussetzungen & Grenzen

- `label` und `action` sind Pflicht; je `action.type` gehört das passende Feld dazu (`url`, `eventName` bzw. `actionId`).
- `${row.<feld>}`-Tokens gibt es hier **nicht** — die stehen nur in Zeilen-Aktionen einer Tabelle zur Verfügung; Buttons nutzen `${params.…}`/`${page.elements.<ref>.…}`.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Bezeichnung | `config.label` | Text/Token | – | – | Die Aufschrift des Knopfs. Sie sollte die Tat benennen („Freigeben“), nicht das Formular. (Fach: Inhalt, Kernfeld) |
| Stil | `config.variant` | Auswahl | – | `primary` | Optionen: `primary`, `secondary`, `danger`, `ghost` (Fach: Darstellung) |
| Größe | `config.size` | Auswahl | – | `md` | Wie groß der Knopf ist. »Sehr groß« ist mindestens 64 Pixel hoch und für die Bedienung mit dem Finger oder mit Handschuhen gedacht, etwa auf dem Tablet an der Baustelle. Optionen: `sm`, `md`, `lg`, `xl` (Fach: Darstellung) |
| Volle Breite | `config.fullWidth` | Ja/Nein | – | `false` | Der Knopf füllt die Breite seines Platzes im Raster. Zusammen mit »Sehr groß« entsteht eine Fläche, die sich auch im Vorbeigehen treffen lässt. (Fach: Darstellung) |
| Beim Klick | `config.action.type` | Auswahl | – | `navigate` | Was beim Klick geschieht — die Felder darunter richten sich danach. Optionen: `navigate`, `reload_data`, `emit_event`, `run_action` (Fach: Verhalten, Kernfeld) |
| Ziel-Adresse | `config.action.url` | Text/Token | – | – | z. B. /app/seite nur wenn `action.type` = `navigate` (Fach: Verhalten) |
| Diese Elemente neu laden | `config.action.targetRefs` | Text | – | – | Namen der Elemente, die neu geladen werden sollen — mehrere durch Komma getrennt. Leer lässt jede Datenquelle der Seite neu laden. nur wenn `action.type` = `reload_data` (Fach: Verhalten) |
| Ablauf | `config.action.actionId` | Zahl | – | – | ID der auszuführenden Aktion nur wenn `action.type` = `run_action` (Fach: Verhalten, Kernfeld) |
| Ergebnis in Elemente übernehmen | `config.action.resultMappings` | JSON | – | – | Objekt Ergebnis-Variable → Element-Ref: schreibt Ergebnis-Variablen der Aktion (Step-resultKeys) nach erfolgreichem Lauf in Seiten-Elemente; abhängige Datenquellen laden neu. nur wenn `action.type` = `run_action` (Fach: Verhalten) |
| Ereignis-Name | `config.action.eventName` | Text | – | – | nur wenn `action.type` = `emit_event` (Fach: Verhalten) |
| Werte für die Aktion | `config.action.params` | JSON | – | – | Objekt aus Name → Wert, das der Aktion als Parameter mitgegeben wird. Tokens werden aufgelöst, z. B. {"kunde": "${page.elements.auswahl.value}"}. (Fach: Verhalten, fortgeschritten) |
| Nutzlast aus Element | `config.payloadRef` | Text | – | – | Name eines Elements auf derselben Seite. Sein Wert reist mit dem Ereignis — ein Dialog mit „Aus Dialog vorbelegen" füllt sich daraus. nur wenn `action.type` = `emit_event` (Fach: Verhalten, fortgeschritten) |
| Bestätigungs-Titel | `config.confirm.title` | Text | – | – | (Fach: Verhalten, fortgeschritten) |
| Bestätigungs-Text | `config.confirm.text` | Text | – | – | (Fach: Verhalten, fortgeschritten) |
| Deaktiviert | `config.disabled` | Ja/Nein | – | `false` | (Fach: Verhalten, fortgeschritten) |
| Danach neu laden | `config.reloadRefs` | Text | – | – | Nach erfolgreichem Lauf diese Elemente neu laden — Namen durch Komma getrennt. Leer lädt nichts neu. nur wenn `action.type` = `run_action` (Fach: Ausgabe) |
| Danach leeren | `config.clearRefs` | Text | – | – | Nach erfolgreichem Lauf diese Eingabefelder leeren — Namen durch Komma getrennt. Sonst bleibt der Text stehen, und ein zweiter Klick schickt ihn noch einmal. nur wenn `action.type` = `run_action` (Fach: Ausgabe) |
| Danach Fokus auf | `config.focusRef` | Text | – | – | Nach erfolgreichem Lauf steht der Cursor in diesem Element — Name eines Elements auf derselben Seite, meist das erste Eingabefeld. So lässt sich eins nach dem anderen erfassen, ohne zur Maus zu greifen. Wird zuletzt ausgeführt, also nach »Danach leeren«. nur wenn `action.type` = `run_action` (Fach: Ausgabe) |
| Danach öffnen | `config.successUrl` | Text/Token | – | – | Ziel nach erfolgreichem Lauf. ${result.<variable>.<pfad>} liest aus dem Ergebnis des Ablaufs (z. B. die Kennung des eben Angelegten), andere Tokens aus der Seite. Fehlt ein Teil, wird nicht gesprungen. nur wenn `action.type` = `run_action` (Fach: Ausgabe) |

## Beispiele

### Beispiel 1: Zur Detailseite

```json
{ "type": "button", "config": { "label": "Öffnen", "action": { "type": "navigate", "url": "/${app.APP_SLUG}/detail?id=${params.id}" } } }
```

### Beispiel 2: Aktion mit Rückfrage

```json
{ "type": "button", "config": { "label": "Archivieren", "variant": "danger", "action": { "type": "run_action", "actionId": 7, "params": { "id": "${params.id}" } }, "confirm": { "title": "Archivieren?", "text": "Der Vorgang wird archiviert." } } }
```

### Beispiel 3: Ergebnis in die Seite zurückspielen

Die Aktion legt einen Datensatz an und setzt per Step-`resultKey` die Variable `NEW_ID`; nach dem Lauf landet der Wert im Element `detail` (z. B. als Parameter einer Detail-Datenquelle — sie lädt automatisch neu):

```json
{ "type": "button", "config": { "label": "Anlegen", "action": { "type": "run_action", "actionId": 12, "resultMappings": { "NEW_ID": "detail" } } } }
```

## Tipps & Stolperfallen

- Für gefährliche Aktionen (Löschen) `confirm` setzen und `variant: "danger"` wählen.
- Mit `emit_event` reagieren andere Bausteine über den Event-Bus (z. B. Workflow-Trigger oder UI-Regeln).
- `resultMappings` greift nur bei Erfolg; die Ergebnis-Variable muss in der Aktion per `resultKey` gesetzt sein. Der Wert steht danach als `${page.elements.<ref>.value}` bereit. Eingabefelder (Text, Zahl, Auswahl, Datum) **zeigen** den übernommenen Wert an — so füllt ein Knopf „Daten laden“ eine Maske, die man prüft und dann mit einem zweiten Knopf speichert. Der Schlüssel darf ein Pfad sein: `{ "buch.body.items.0.volumeInfo.title": "titel" }`.
- Serienerfassung: `clearRefs` leert nach dem Speichern nur, was sich je Datensatz ändert (Felder, die gleich bleiben, nicht aufzählen), und `focusRef` setzt den Cursor zurück ins erste Feld — z. B. `"clearRefs": "isbn_scan,titel_scan", "focusRef": "isbn_scan"`. Beides nur nach Erfolg; der Fokus kommt nach dem Leeren. Beim Öffnen der Seite setzt eine UI-Regel `page_load` → `{ "type": "focus", "targetRef": "isbn_scan" }` den Cursor.

## Verwandte Elemente

- link – einfacher Verweis
- form – Eingaben sammeln
