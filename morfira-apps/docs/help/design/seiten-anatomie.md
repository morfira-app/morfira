# Seiten-Anatomie (`seiten-anatomie`)

> Seitenarten statt eines Rezepts: Jede Seite folgt dem Muster ihrer Aufgabe — und sechs Regeln für alle: Seitenkopf mit Hauptaktion, Kacheln nur mit Ziel, eine Hauptliste, Stammdaten mit Dialog, keine Seite aus Verweisen, füllen oder scrollen.

## Überblick

Eine gute Seite beantwortet in drei Sekunden drei Fragen: Wo bin ich? Was ist der Stand? Was kann ich hier tun? Ein festes Rezept für jede Seite — Text als Kopf, eine Reihe Kacheln, darunter Tabellen — beantwortet sie schlecht: Fünf Apps aus fünf Branchen sahen damit gleich aus, und Kacheln standen auch dort, wo keine Zahl zu einer Handlung führte. Darum gibt es **Seitenarten**, jede mit ihrem Muster, und **sechs Regeln**, die für alle gelten.

**Die Seitenarten** (`archetype` von `layout_page` — die Werkzeugbeschreibung nennt zu jeder die Abschnitte, die Varianten und ob die Seite füllt oder scrollt):

| Seitenart | Wofür | Kern |
|---|---|---|
| `startseite` | Start, „heute zu tun“ | Seitenkopf mit der Hauptaktion des Tages, 3–4 Kacheln mit Sprungziel, **ein** Reiter-Element mit den Listen |
| `stammdaten` | Kunden, Artikel, Mitarbeiter | eine Tabelle, die den Bildschirm füllt; Anlegen im Dialog |
| `liste-detail` | Vorgänge einzeln bearbeiten | Tabelle, daneben die gewählte Zeile als Formular oder Detailkarte |
| `erfassung` | eigene Eingabeseite, etwa die Zeiterfassung am Tablet | ein zentriertes Formular, sonst nichts |
| `arbeitsvorrat` | Freigaben, Aufgaben | ein Board oder Posteingang, der den Bildschirm füllt |
| `planung` | Einsätze, Termine | ein Kalender, der den Bildschirm füllt |
| `dashboard` | Auswertung | Diagramme, je eines für eine Frage; höchstens eine Tabelle |
| `monitor` | Betrieb, Eingang | Kacheln mit Ton, ein Verlauf, die Ereignistabelle |

**Die Regeln für jede Seitenart:**

1. **Kopf: der Seitenkopf mit der Hauptaktion — oder gar keiner.** Das Element `page-header` trägt den Titel (leer: der Name der Seite), einen Satz Zweck und die **Hauptaktion** der Seite, höchstens zwei Knöpfe. Eine Aktion ist ein Verweis (`navigate`), ein Dialog (`emit_event` mit dem Öffnen-Ereignis des Dialogs) oder ein Ablauf (`run_action`). Hat die Seite nichts zu sagen, was ihr Name nicht schon sagt, bekommt sie **keinen** Kopf: In der aktuellen Optik (Optik-Generation 2, jede neue App) zeigt die Plattform dann den Seitentitel. Einen Kopf aus einem `text`-Element baut der Assistent nicht mehr — bestehende bleiben gültig und stehen ab Generation 2 im selben Maß wie der Seitenkopf. Soll die Hauptaktion einen Eintrag in einer Tabelle derselben Seite anlegen, sendet sie das Öffnen-Ereignis der Tabelle (`emit_event` mit `options.editing.addRow.openEvent`); deren eigener Knopf kann dann weg (`showButton: false`).
2. **Kacheln nur, wenn sie zu einer Handlung führen.** Drei, höchstens vier; jede mit Klickziel (`url`: eine Seite mit Filter oder `#<urlKey>=<key>` für einen Reiter derselben Seite), einer Unterzeile, die sagt, was dahinter steckt, und — wo der Wert eine Bewertung trägt — einem Ton (`tone`). Eine Zahl, die zu keiner Handlung führt, ist keine Kachel: weglassen. Eine Kachelreihe, die niemand braucht, kostet die Zeile, in der die Liste ohne Scrollen sichtbar wäre.
3. **Eine Hauptliste.** Weitere Listen stehen in **einem** Reiter-Element (`tabs`) mit Zähler je Reiter (`tabs[].count: true`), nicht untereinander gestapelt. Wer zwei gleichrangige Hauptinhalte braucht, braucht zwei Seiten.
4. **Stammdaten: eine Tabelle, Anlegen im Dialog.** Kunden, Artikel, Mitarbeiter baut `generate_crud_page` in einem Aufruf: eine Tabelle, die den Bildschirm füllt, „Neue Zeile“ öffnet einen Dialog (`form: "dialog"`; bei wenigen kurzen Feldern `"list"` mit Entwurfszeile), bearbeitet wird in der Zeile. Wer Vorgänge einzeln durcharbeitet, nimmt `form: "master-detail"` (Formular neben der Liste) — das ist die Seitenart `liste-detail`.
5. **Keine Seite aus Verweisen.** Eine Sammelseite mit Verweis-Knöpfen zu anderen Seiten kann weniger als das Menü: Die Ziel-Seiten kommen im Menü unter einen Ordner (`set_navigation` mit `parentId`). Der Oberflächen-Linter meldet Seiten, die nur aus Verweisen bestehen.
6. **Füllen oder scrollen.** Ist der Kern der Seite **eine** lange Liste, ein Board oder ein Kalender (`stammdaten`, `liste-detail`, `arbeitsvorrat`, `planung`), füllt er den Rest des Bildschirms (`fill: true` am Abschnitt). Soll die Seite nie scrollen, ist sie eine **Arbeitsfläche** (`fit: "viewport"`) — Stammdaten, Board und Kalender; die Bauformen von `generate_crud_page` setzen sie am Desktop selbst. Hat die Seite mehrere Teile (`startseite`, `dashboard`, `monitor`, `erfassung`), **scrollt** sie, und nichts füllt.

Eine **Erfassungsseite** bleibt karg: zentriertes Formular, sonst nichts — jedes zusätzliche Element konkurriert mit dem Ausfüllen. Kurze Felder stehen **nebeneinander**: Ein `record-form` ohne `layout` stellt sie in der aktuellen Optik (Optik-Generation 2) von selbst zu zweit; in Formular-Containern und Reitern gibt `slotSpan` am Kind die Breite (z. B. 6 + 6 oder 8 + 4). Ein Knopf ist nicht voll breit — ein Jahresfeld über die ganze Bildschirmbreite liest sich wie ein Fehler. Die Platzierung übernimmt die Plattform (typ-bewusste Slots + `layout_page` mit Seitenarten); wer baut, steuert über die **Reihenfolge** und die **Section-Zuordnung**, nie über Koordinaten.

**Den Bildschirm füllen.** Ist der Hauptinhalt eine lange Liste, ein Board oder ein Kalender, soll er nicht auf einer festen Höhe stehen bleiben, sondern den Rest des Bildschirms nutzen. Im Fach „Platzierung" heißt das **Höhe: Rest füllen** (im Canvas der Knopf mit dem Pfeil nach unten oder ein Doppelklick auf den unteren Griff), für den Bau-Agenten `fill: true` am Abschnitt. Das Element wächst dann bis an den unteren Rand; was darüber steht, wird abgezogen, was darunter steht, rutscht an den unteren Rand. Die eingestellte Höhe bleibt die **Mindesthöhe** — auf einem kleinen Bildschirm scrollt die Seite wie gewohnt. **Breite: Bis zum Rand** hält ein Element an der rechten Kante, auch wenn sich die Spaltenzahl ändert. Die Seitenhöhe **Arbeitsfläche** (Raster-Einstellungen, für den Agenten `fit: "viewport"`) geht einen Schritt weiter: Die Seite scrollt nie, füllende Elemente schrumpfen und scrollen innen — gedacht für Boards, Kalender und Stammdaten-Tabellen.

**Mehrere Listen: Reiter statt Stapel.** Eine Startseite mit „Termine heute“, „Offene Störungen“ und „Fällige Prüfungen“ stellt die Listen in **ein** Reiter-Element: Jeder Reiter zeigt seine Zeilenzahl (`tabs[].count: true`), und die Kacheln darüber springen in den passenden Reiter (`urlKey` am Reiter-Element, `key` je Reiter, Klickziel `#<urlKey>=<key>`). In der aktuellen Optik (Optik-Generation 2) wächst der Reiter mit seinem Inhalt. Nur wenn Listen **zugleich** gelesen werden müssen, stehen sie untereinander — dann ist jede **so hoch wie ihre Zeilen**: Im Fach „Platzierung“ heißt das **Höhe: Nach Inhalt**, für den Bau-Agenten der Abschnitt `"kind": "lists"`. Eine leere Liste bleibt klein, eine volle wächst bis etwa zwölf Zeilen und scrollt darüber innen; die Seitengröße (`options.pageSize`, 5–10) legt fest, wie viele Zeilen eine Liste zeigt, bevor sie blättert. Nur auf scrollenden Seiten. In der aktuellen Optik ist „Nach Inhalt“ für Tabellen die Vorgabe, sobald die Seite scrollt und nichts füllt — eine feste Höhe versteckte sonst Zeilen im inneren Scrollbereich, und die Seite wirkte vollständig.

**Der Seitentitel kommt von der Plattform, wenn der Kopf fehlt.** In der aktuellen Optik (Optik-Generation 2) setzt die Seite ihren Titel (`meta.title`, derselbe Name wie im Menü) als Überschrift über den Inhalt, sobald sie **nicht mit einem Kopf beginnt**. Ein Kopf ist das **erste Element in Bildschirm-Reihenfolge** (oberste Zeile, darin das linke) — ein Seitenkopf (`page-header`) oder ein Text, dessen Inhalt mit einer Überschrift anfängt (`# …` im Markdown, `<h1>`…`<h6>` im HTML). Ein Hinweissatz ohne Überschrift, eine Tabelle oder eine Kachel oben bekommen den Titel darüber; ein Kopf im Container zählt, einer in einem Reiter nicht. Wer selbst einen Kopf baut, bekommt keinen zweiten. Abschalten je Seite: Seiteneinstellung **Überschrift zeigen** (`meta.headingVisible: false`); eine eigene **Überschrift** (`meta.heading`) ersetzt den Titel. Füllt die Seite den Bildschirm, wird die Höhe des Titels abgezogen. In Apps ohne Generation 2 gibt es diesen Titel nicht — dort braucht eine Seite ab drei Elementen einen Seitenkopf (der Design-Linter meldet es).

**Jede Datenfläche steht auf einer Karte.** In der aktuellen Optik (Optik-Generation 2) tragen Tabelle, Diagramm, Reiter, Kachel, Kennzahlen-Gruppe, Formular, Kalender, Aufgabenliste und die Workflow-Bausteine dieselbe Abschnittskarte: Fläche, feiner Rahmen, Titelzeile mit den Knöpfen rechts — keine Liste liegt mehr nackt auf dem Seitengrund. Der Titel eines Elements (`title`) ist die Titelzeile der Karte; bei der Tabelle stehen „Filter“, Export und „Neue Zeile“ in derselben Zeile. Kein eigenes Text-Element als Überschrift über eine Tabelle stellen — es kostet eine Rasterzeile und steht außerhalb der Karte. Texte, Knöpfe, Verweise und Eingabefelder bekommen keine Karte; ein Reiter trägt eine für alle seine Inhalte, und in Dialogen und Formular-Containern gibt es keine Karte in der Karte. Abwählen je Element: **Als Karte zeigen** (`sectionCard: false`), etwa für eine Kachel, die bewusst frei stehen soll.

## Voraussetzungen & Grenzen

- Ein Hauptinhalt je Seite — getrennte Anliegen werden getrennte Seiten (Navigation ist billig, ein überladener Bildschirm nicht).
- Der Abschluss jedes Seitenbaus ist EIN `layout_page`-Aufruf mit der passenden Seitenart (`archetype`) — er erzeugt Desktop, Tablet und Mobile zugleich und stellt einen Seitenkopf immer nach oben.
- Füllen bekommt nur der Hauptinhalt, und unter ihm steht höchstens eine schmale Fußzeile — alles darunter rutscht an den unteren Rand und nimmt ihm den Platz (der Design-Linter warnt ab mehr als drei Rasterzeilen).
- Die Arbeitsfläche braucht ein füllendes Element; ohne eines bleibt sie wirkungslos. Auf dem Handy setzt der Agent sie nie — dort bleibt die Seite eine Rolle, die man scrollt.

## Beispiele

### Beispiel 1: Startseite als Abschnittsfolge (layout_page)

Elemente: 11 Seitenkopf, 12–14 Kacheln (je mit `url` `"#liste=<key>"`), 15 Reiter-Element mit `urlKey` `"liste"` und drei Reitern (`count: true`, darin je eine Tabelle):

```jsonc
{
  "archetype": "startseite",
  "sections": [
    { "kind": "page-header", "elementIds": [11] },
    { "kind": "kpi-row",     "elementIds": [12, 13, 14] },
    { "kind": "full",        "elementIds": [15] }
  ]
}
```

Die Tabellen in den Reitern stehen in keinem Abschnitt — der Reiter platziert sie. Die Kachel „Überfällig“ mit `"url": "#liste=ueberfaellig"` öffnet den Reiter mit diesem `key`; die Seite scrollt, nichts füllt.

### Beispiel 2: Stammdaten in einem Aufruf (generate_crud_page)

```jsonc
{ "collection": "kunden", "form": "dialog", "title": "Kunden" }
```

Eine Tabelle, die den Bildschirm füllt (Arbeitsfläche); „Neue Zeile“ öffnet einen Dialog, bearbeitet wird in der Zeile. Kein Kopf-Element: Der Seitentitel steht darüber.

## Tipps & Stolperfallen

- Der Seitenkopf trägt Titel UND Zweck: Titel „Offene Anträge“, Zweck „Genehmigen oder zurückweisen — die ältesten zuerst.“, nicht nur „Anträge“.
- Halbbreite Elemente treten paarweise auf — ein einzelnes halbbreites Element lässt die halbe Zeile leer.
- Tabellen und Boards brauchen die volle Breite (nie unter 8 Spalten); Quetschen erzeugt Spalten-Abschneiden statt Übersicht. Ausnahme: eine Tabelle als Karten (`options.cards`) — sie darf schmal neben dem Formular stehen, die Karten stehen dann untereinander.
- Seiten-Hilfe nicht vergessen: `update_page` mit `help` — ein Absatz, wozu die Seite da ist und wie man sie benutzt.

## Verwandte Elemente

- element/page-header
- element/tabs
- element/kpi
- design/element-wahl
- design/sprache-und-microcopy
