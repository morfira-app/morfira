# Wer sieht welche Zeilen (`zeilenrechte`)

> „Jeder Geselle sieht nur seine Zeiten“: eine Regel am Datenmodell, die die Datenbank an jedem Weg durchsetzt — Seite, Suche, Auswahlliste, Historie und selbst geschriebenes SQL.

## Überblick

Ein Filter mit `${user.RECORD}` oder `${user.USERNAME}` in einer Datenquelle formt **ein** Element. Er ist keine Grenze: Suche, Auswahllisten eines Verweisfelds, die Historie eines Datensatzes, der KI-Chat der Seite und das Speichern erreichen weiter alle Zeilen. Wer meint „jede Person sieht nur ihre Zeilen“, setzt das deshalb **an der Tabelle** (`rowAccess`, im Reiter „Struktur“: „Wer sieht welche Zeilen“).

**Die Regel** (`"rowAccess": { "see": { … } }`):
- `own.field` — das Feld, das die Person einer Zeile nennt: ein **Verweis auf die Personen-Tabelle** der App (`meta.persons`, in den App-Einstellungen bzw. `set_app_persons`) oder ein **Textfeld mit dem Login** (verglichen ohne Groß-/Kleinschreibung).
- `roles` — Fachrollen der App, die **alle** Zeilen sehen („buero“, „meister“).
- `inherit.field` — **geerbt**: ein Verweis auf eine andere Tabelle der App mit eigener Regel; eine Zeile ist sichtbar, wenn die verwiesene es ist (die Aufgaben eines Projekts).
- `change` — **Ändern getrennt**: `{ "own": { "field": … }, "roles": […] }` sagt, wer anlegen, ändern und löschen darf; ohne `change` darf es, wer die Zeile sieht.
- Immer alles sehen: die Verwalter der App, Instanz-Admins, Abläufe, Zeitpläne, Webhooks und Aktionen „mit Systemsicht“.

**Was sie bewirkt:** Eine Person sieht, zählt, summiert und findet nur ihre Zeilen — auch in selbst geschriebenem SQL und gespeicherten Abfragen. Ändern und löschen kann sie nur, was sie sieht; eine Zeile für jemand anderen anlegen oder eine eigene einer anderen Person zuschieben lehnt die Datenbank ab. Bleibt das Personenfeld beim Anlegen leer, trägt der Server die schreibende Person ein.

**Im Namen einer Person:** Der Assistent der App, die Leiste, „Heute“, Routinen und der persönliche Agent sehen die Zeilen ihrer Person — der Agent nie als Verwalter. Eine Aktion läuft als die Person, die sie auslöst. Ein MCP-Zugang ohne Person sieht keine Zeile, bis der Instanz-Admin ihm „Alle Zeilen“ gibt.

**Wer in der Personen-Tabelle fehlt oder doppelt steht**, hat keine eigenen Zeilen — die Zuordnung ist eindeutig oder keine.

## Voraussetzungen & Grenzen

- Ein Filter in einer Datenquelle ist keine Zeilenregel — für „nur meine“ gehört `rowAccess` an die Tabelle.
- Zeilenregeln brauchen getrennte Datenbank-Rollen; auf einer Installation, deren Dienste noch als Superuser angemeldet sind, lehnt das Speichern sie ab.
- Die Regel bleibt, wenn ein Aufruf sie nicht nennt; weg nimmt sie nur `"rowAccess": { "see": {} }`. Das Feld der Regel lässt sich erst löschen, wenn die Regel weg ist.
- Besucher einer öffentlichen App sind niemand: Eine so geschützte Tabelle zeigt ihnen keine Zeile.
- Geerbt wird nur aus einer Tabelle mit eigener Regel und nie im Kreis; solange eine Tabelle von ihr erbt, lässt sich ihre Regel nicht entfernen und die Tabelle nicht löschen.
- Ein Wert in einem eindeutigen Feld verrät, dass es eine Zeile gibt, die man nicht sieht; ein Verweis auf eine unsichtbare Zeile wird angenommen.

## Beispiele

### Beispiel 1: Zeiterfassung: jeder sieht seine Stunden, das Büro alle

```jsonc
// App-Einstellungen: "persons": { "collection": "mitarbeitende", "loginField": "benutzer" }
{ "collection": "zeiten",
  "fields": [
    { "name": "mitarbeiter", "type": "reference", "reference": { "collection": "mitarbeitende" } },
    { "name": "datum", "type": "date" }, { "name": "stunden", "type": "number" } ],
  "rowAccess": { "see": { "own": { "field": "mitarbeiter" }, "roles": ["buero"] } } }
```

Das Formular „Zeit buchen“ belegt `mitarbeiter` mit `${user.RECORD}` vor (oder lässt das Feld weg — dann trägt der Server die buchende Person ein). Die Seite „Meine Zeiten“ braucht keinen Filter mehr — die Tabelle zeigt ohnehin nur die eigenen.

### Beispiel 2: Urlaubsanträge über das Login

```jsonc
{ "collection": "urlaub",
  "fields": [ { "name": "antragsteller", "type": "text" }, … ],
  "rowAccess": { "see": { "own": { "field": "antragsteller" }, "roles": ["leitung"] } } }
```

Ohne Personen-Tabelle: Das Textfeld trägt das Login (`${user.USERNAME}` als Vorbelegung).

## Tipps & Stolperfallen

- Urlaubsplan für alle: `"rowAccess": { "see": {}, "change": { "own": { "field": "mitarbeiter" }, "roles": ["leitung"] } }` — alle sehen jeden Eintrag, ändern darf man nur die eigenen, die Leitung alle.
- `check_app` und die Rechte-Übersicht nennen Seiten, die nur per Filter „meine“ zeigen, und Seiten, die die Personen-Tabelle schreiben lassen.
- Prüfen mit „Ansehen als Rolle“ zeigt, was eine Rolle sieht; wählt man darunter eine Person der Rolle, zeigt die Vorschau zusätzlich deren eigene Zeilen. Die Rechte-Übersicht listet jede Zeilenregel der App.
- Muss eine Aktion über fremde Zeilen hinwegsehen (die nächste freie Nummer, Überschneidung mit fremden Terminen), bekommt sie im Aktionseditor „Mit Systemsicht“. Die Rechte-Übersicht nennt jede solche Aktion.

## Verwandte Elemente

- design/fachregeln
- element/record-form
- element/table
