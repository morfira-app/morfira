# Feinschliff (`feinschliff`)

> Die Abhakliste vor dem Abschluss: lesbare Auswahlwerte, Status als Plakette, Formate, Leertexte, höchstens sieben Spalten, keine Lösch-Zeilen, eine Hauptaktion, Kacheln mit Ziel, Diagramme ohne feste Farben, gegliederte Formulare, Menü-Icons und ein Theme mit Stil — je Punkt ein Beispiel.

## Überblick

Eine Seite kann richtig gebaut und trotzdem roh sein: `in_arbeit` in der Statusspalte, „0.65“ statt „0,65 €“, eine leere Liste, die nur „Keine Daten“ sagt. Diese Liste ist der letzte Durchgang vor dem Abschluss eines Baus.

**So wird sie abgearbeitet:** `check_app` ruft den Oberflächen-Linter. Seine Hinweise stehen unter `surface` nach Regel gruppiert, die wichtigsten zuerst — je Regel **ein** Weg (`fix`), die Fundstellen (`at`) und der Punkt dieser Liste (`guide`, z. B. `design.feinschliff #4`); dazu `dataModel` (Punkt 1) und `menu` (Punkt 11). Die Hinweise sind keine Fehler: Was bewusst so bleibt, bleibt — mit einem Satz Begründung an die Nutzerin. Punkte ohne Linter-Regel (Hauptaktion, Formular, Theme) prüft, wer baut, an dieser Liste selbst. Was eine Seite gliedert — Kopf, Kacheln, Reiter — regelt `design.seiten-anatomie`, welcher Baustein `design.element-wahl`; hier steht nur, wie er fertig aussieht.

**1. Auswahlwerte lesbar anlegen, Verweise auflösen.** Ein Auswahlfeld speichert, was Anwender lesen sollen: „In Arbeit“, nicht `in_arbeit`. Regeln, Abfragen, Zeilenformate und Statusketten vergleichen dann mit dem lesbaren Wert (`status = 'In Arbeit'`). Eine Kennung sieht jeder roh — im Formular, im Filter, in der Plakette. Vorhandene Daten nie umbenennen: Dort zeigt die Spalte lesbare Texte über `params.labels`, die Bedeutung der Werte (`valueMeanings`) pflegt ein Mensch im Datenmodell-Editor.

```jsonc
// define_collection: ein Feld
{ "name": "status", "type": "select", "label": "Status", "options": ["Offen", "In Arbeit", "Erledigt"] }
```

Auch ein **Verweis** speichert eine Kennung: den Schlüssel des Zieldatensatzes. Hat die Zieltabelle kein Schlüsselfeld, ist er technisch (`sample-7`, eine UUID) und gehört in keine sichtbare Spalte. Dort steht `<feld>_label`: Eine `record`-Quelle löst ihn mit `resolveReferences: true` auf, wenn das Verweisfeld ein Anzeigefeld hat (`reference.display`); eine SQL-Quelle holt das Anzeigefeld per `JOIN`. Braucht das Anlegen den Schlüssel, bleibt seine Spalte ausgeblendet (`visible: false`).

```jsonc
{ "type": "table", "config": { "columns": [{ "field": "auftrag_label", "title": "Auftrag" }] }, "dataSource": { "type": "record", "collection": "stundenzettel", "resolveReferences": true } }
```

**2. Status als Plakette, nach Bedeutung gefärbt.** Eine Spalte, die einen Zustand nennt (Status, Ergebnis, Dringlichkeit, Phase), trägt das Format `badge` mit lesbarer Beschriftung; die Farben sind Töne nach Bedeutung (`params.colors`: `gut`, `warnung`, `kritisch`, `info`), ohne Farbe ist die Plakette neutral. Bei einer `record`-Quelle setzt `add_element` die Plakette selbst (`formatsFromDataModel`), die Farben nicht. Kategorien („Satteldach“) und Einheiten („Stk“) bleiben Text — als Plakette lesen sie sich schlechter.

```jsonc
{ "type": "table", "config": { "columns": [{ "field": "status", "title": "Status", "formatter": { "type": "badge", "params": { "colors": { "Offen": "info", "In Arbeit": "warnung", "Überfällig": "kritisch", "Erledigt": "gut" } } } }] } }
```

**3. Geld, Datum, Prozent, Menge formatiert und rechtsbündig.** Geld `money`, Prozent `percent` (`factor: false`, wenn die Zahl schon 42 heißt), Datum `datetime` (`dateStyle: "medium"`), Menge `number` mit Einheit — `suffix` (`" h"`) oder `suffixField`, wenn die Einheit je Zeile in einer Spalte steht („250 m“ neben „120 Stk“). Zahlen stehen rechtsbündig (`align: "right"`). Bei einer `record`-Quelle setzt `add_element` das Format aus dem Feld (`formatsFromDataModel`): Geld und Prozent erkennt es an der Klammer in der Beschriftung („Netto (EUR)“, „Rabatt (%)“) oder an `unit` — die setzt auch `define_collection` (`{ "name": "netto", "type": "number", "unit": "€" }`); Beschreibung und Wertbedeutungen pflegt weiter ein Mensch im Datenmodell-Editor. **Bei einer SQL-Quelle kennt die Plattform kein Feld:** Dort setzt, wer baut, `formatter` an jeder Spalte mit Geld, Datum, Prozent oder Menge selbst.

```jsonc
{ "type": "table", "config": { "columns": [{ "field": "betrag", "title": "Betrag", "align": "right", "formatter": { "type": "money" } }, { "field": "faellig", "title": "Fällig", "formatter": { "type": "datetime", "params": { "dateStyle": "medium" } } }, { "field": "menge", "title": "Menge", "align": "right", "formatter": { "type": "number", "params": { "suffixField": "einheit" } } }] } }
```

**4. Leertext je Liste.** Jede Tabelle hat `options.emptyText`, der sagt, was leer **bedeutet** — nie nur „Keine Daten“ (mehr in `design.sprache-und-microcopy`).

```jsonc
{ "type": "table", "config": { "columns": [{ "field": "titel", "title": "Mangel" }], "options": { "emptyText": "Keine offenen Mängel — alles erledigt." } } }
```

**5. Höchstens sieben sichtbare Spalten.** Was darüber hinausgeht, ist ausgeblendet (`visible: false`) oder weicht am schmalen Bildschirm in eine Detailzeile (`responsivePriority`, höher weicht zuerst; wirkt mit `options.responsive`). Der Oberflächen-Linter meldet erst **mehr als acht** immer sichtbare Spalten, also ab neun — eine Spalte über der Liste ist keinen Hinweis wert, sieben bleiben das Ziel.

```jsonc
{ "type": "table", "config": { "columns": [{ "field": "kunde", "title": "Kunde" }, { "field": "ort", "title": "Ort", "responsivePriority": 2 }, { "field": "angelegt", "title": "Angelegt", "visible": false }], "options": { "responsive": true } } }
```

**6. Löschen nie als einzige Zeilenaktion.** Als Zeilenaktion steht der nächste Arbeitsschritt („Öffnen“, „Abschließen“); Löschen (`builtin: "record_delete"`) steht daneben nur als Symbol (`iconOnly: true`) oder im Bearbeiten-Formular (`allowDelete` am `record-form`). Reine Stammdaten mit Bearbeiten in der Zelle dürfen Löschen als einzige Aktion behalten — als Symbol (`iconOnly: true`), so wie `generate_crud_page` es anlegt.

```jsonc
{ "type": "table", "config": { "columns": [{ "field": "nummer", "title": "Nr." }], "options": { "rowActions": [{ "type": "navigate", "label": "Öffnen", "url": "?auftrag=${row.record_key}" }, { "type": "run_action", "builtin": "record_delete", "iconOnly": true }] } } }
```

**7. Eine benannte Hauptaktion je Seite.** Sie steht im Seitenkopf (`page-header`, `primaryAction`) und trägt ein Verb mit Gegenstand („Auftrag anlegen“, nicht „Neu“). Ob die Seite überhaupt einen Kopf hat: Regel 1 in `design.seiten-anatomie`.

```jsonc
{ "type": "page-header", "config": { "title": "Offene Aufträge", "description": "Heute fällige zuerst.", "primaryAction": { "label": "Auftrag anlegen", "type": "emit_event", "eventName": "auftrag_neu" } } }
```

**8. Kacheln: Unterzeile, Ton, Ziel.** Ob überhaupt Kacheln: Regel 2 in `design.seiten-anatomie`. Wenn ja, sagt die Unterzeile (`subtitle` mit `${row.<spalte>}` oder `subtitleColumn`), was hinter der Zahl steckt — nicht die Zahl noch einmal; bewertet wird mit `tone` bzw. Schwellen mit `tone` (`gut`, `warnung`, `kritisch`, `info`), nicht mit freier Farbe (`color`); das Klickziel ist `url` — eine Seite mit Filter oder `#<urlKey>=<key>` für einen Reiter derselben Seite, den es dort gibt. Geld und Prozent an der Kachel: `formatter` wie in der Tabelle (`{ "type": "money" }`, `{ "type": "percent" }`), nicht `suffix: " €"` — an `kpi` und je Metrik der `metric-group`.

```jsonc
{ "type": "kpi", "config": { "label": "Überfällige Rechnungen", "valueColumn": "anzahl", "subtitle": "älteste seit ${row.tage} Tagen", "thresholds": [{ "value": 0, "tone": "gut" }, { "value": 1, "tone": "kritisch" }], "url": "#liste=ueberfaellig" } }
```

**9. Diagrammfarben nicht setzen.** Ohne `datasetColumns[].color` und `options.colors` folgt die erste Reihe dem Akzent der App, die zweite ist neutral; eine gesetzte Farbe gewinnt immer und bleibt beim Theme-Wechsel stehen. Kein Titel, der Farben nennt („blau: Arbeit“).

```jsonc
{ "type": "chart", "config": { "title": "Stunden je Monat", "chartType": "bar", "labelColumn": "monat", "datasetColumns": [{ "field": "ist", "label": "Ist" }, { "field": "plan", "label": "Plan" }] } }
```

**10. Formular gliedern.** `record-form` ohne `layout` — kein ausdrückliches `layout: "column"`: In der aktuellen Optik stehen kurze Felder dann von selbst zu zweit. Ab etwa acht Feldern gliedern Zwischenüberschriften (`groups`). Die Einheit kommt aus dem Datenmodell (Punkt 3) und steht rechts im Feld („38,00 €“) — die Felder nicht als Liste ins Element kopieren.

```jsonc
{ "type": "record-form", "config": { "collection": "kunden", "groups": [{ "field": "strasse", "title": "Anschrift" }, { "field": "telefon", "title": "Kontakt" }] } }
```

**11. Menü-Icon je Menü-Seite.** Gleich beim Anlegen mitgeben: `create_page` und `generate_crud_page` nehmen `icon` („boxicons:<name>“); für bestehende Seiten `set_navigation`. Ein Icon wählt, wer baut — die Plattform rät keines. Eine Seite, die nur über einen Verweis erreichbar ist, bekommt `showInMenu: false` statt eines Icons.

```jsonc
// create_page
{ "slug": "auftraege", "title": "Aufträge", "icon": "boxicons:bx-briefcase" }
```

**12. Theme: Preset und Stil, ein Tabellen-Stil.** Jede neue App bekommt mit `set_app_theme` ein Preset nach Domäne **und** einen Stil: `sachlich` (Vorgabe) für dichte Arbeitsanwendungen — Disposition, Buchhaltung, Lager, Stammdaten; `weich` für ruhige, kundennahe Oberflächen — Termine, Beratung, Portale. Den Tabellen-Stil (`table`: Zebra, Linien, bündige Ziffern) setzt das Theme einmal für alle Tabellen der App, nicht `options.look` je Tabelle. Mehr in `design.theme-und-farbe`.

```jsonc
// set_app_theme
{ "preset": "fresh-green", "stil": "weich", "table": { "zebra": "rows", "numberFont": "tabular" } }
```

## Voraussetzungen & Grenzen

- Die Liste ersetzt keine Regel der Seiten-Anatomie und keine Element-Wahl — sie setzt voraus, dass Seite und Bausteine stehen.
- Ein Hinweis ist kein Auftrag: Kein Ziel erfinden, keinen Wert umbenennen, keine fremde Seite anfassen, um eine Meldung loszuwerden. `check_app` mit `pages` prüft nur die Seiten des Auftrags.
- Gespeicherte Werte bestehender Daten bleiben, wie sie sind — lesbar gemacht wird die Anzeige (`params.labels`), nicht der Datenbestand.

## Beispiele

### Beispiel 1: Ein Durchgang mit check_app

Nach dem Bau `check_app` mit den Seiten des Auftrags rufen. Eine Regel aus der Antwort, gekürzt:

```jsonc
{ "messageKey": "problems.surfaceListWithoutEmptyText", "count": 3, "guide": "design.feinschliff #4",
  "fix": "update_element: set options.emptyText — one sentence …",
  "at": [{ "page": "start", "elementId": 41, "messageParams": { "element": "stoerungen" } }] }
```

Je Fundstelle ein `update_element` mit `options.emptyText`; danach die nächste Regel. Was bleibt, steht mit einem Satz in der Antwort.

## Tipps & Stolperfallen

- Erst die Regeln oben in der Liste: Ein Ziel, das nichts tut, und Kennungen, die Anwender lesen, stören mehr als eine Spalte zu viel.
- Ein `update_element` je Element bündelt alle Punkte, die dieses Element betreffen — Format, Leertext und Zeilenaktion in einem Aufruf.

## Verwandte Elemente

- design/seiten-anatomie
- design/element-wahl
- design/sprache-und-microcopy
- design/theme-und-farbe
- element/table
- element/kpi
- element/record-form
