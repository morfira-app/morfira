# KPI-Karte (`kpi`)

> Eine große Kennzahl mit Beschriftung — optional mit Icon, Unterzeile, Ton, Trend und Klickziel.

## Überblick

Zeigt einen Einzelwert aus der ersten Datenzeile (`valueColumn`, Standard `value`). `formatter` schreibt ihn wie eine Tabellenspalte (`{ "type": "money" }`, `percent`, `number`); `prefix`/`suffix` rahmen den Wert; `trendColumn` blendet einen Trend ein. Die zweite Fassung der Kachel (ADR 0484) kann mehr, jede Angabe optional: `subtitle` ordnet die Zahl in einer Zeile ein (`${row.<spalte>}` setzt Werte ein, `subtitleColumn` nimmt eine Spalte), `tone` sagt, wie die Zahl zu lesen ist (`neutral`, `gut`, `warnung`, `kritisch`, `info` — auch aus `thresholds` mit `tone`), `icon` steht vor der Beschriftung, und `url` macht die ganze Kachel zum Verweis: auf eine Seite mit Filter (`/app/rechnungen?status=offen`) oder auf einen Reiter derselben Seite (`#reiter=maengel`, siehe `tabs` → `urlKey`). In der aktuellen Optik (Optik-Generation 2) tönen kritisch und Warnung die Fläche und setzen eine Kante, jeder Ton trägt ein Zeichen; Unterzeile und Klickziel wirken in jeder Optik.

## Voraussetzungen & Grenzen

- Die Datenquelle sollte genau **eine** Zeile liefern — gelesen wird nur die erste. Werte für die Unterzeile liefert dieselbe Zeile (`SELECT count(*) AS offen, count(DISTINCT projekt) AS projekte …`).
- `thresholds`-Semantik: Es gewinnt die höchste Schwelle mit `wert ≥ value` — `[{"value":0,"tone":"gut"},{"value":1,"tone":"kritisch"}]`: 0 ist gut, ab 1 kritisch. `tone` geht vor einem festen `tone` der Kachel; `color` (Hexwert) ist die ältere Form und färbt nur die Ziffer.
- **Eine Kachel zeigt einen Wert nie zweimal:** Liest die Unterzeile die Spalte der Kachelzahl (`subtitleColumn` oder `${row.<valueColumn>}`), entfällt sie. Die Unterzeile sagt, **was dahinter steckt** (»in 4 Projekten · ältester seit 27 Tagen«), nicht die Zahl noch einmal.
- Beschriftung und Unterzeile bleiben **einzeilig** und enden mit »…«, der volle Text steht im Hinweis — so bleiben Kacheln einer Reihe gleich hoch. Kurz halten; Kacheln einer Reihe gleich bauen (alle mit oder alle ohne Unterzeile), dann stehen die Zahlen auf einer Linie.
- Klickziel `url`: Seite und Filter wie beim Knopf mit `navigate` — `?status=offen` hängt Parameter an dieselbe Seite, `/app/seite?…` öffnet eine andere. `#<urlKey>=<key>` wählt einen Reiter **derselben** Seite ohne Neuladen und ohne Datenabruf; andere Angaben im Anker bleiben stehen. Ohne `url` bleibt die Kachel ein Block ohne Zeiger.
- Der Trend erscheint nur, wenn `trendColumn` gesetzt ist **und** die Spalte in der Datenzeile existiert.
- **Geld und Prozent an der Kachel:** `formatter` wie in der Tabelle — `{ "type": "money" }` schreibt „12.340,50 €“ (Währung `params.currency`, Stellen `params.precision`), `{ "type": "percent" }` macht aus 0,42 „42,0 %“ (`params.factor: false`, wenn die Zahl schon 42 heißt). Ohne Format steht die Zahl in der Sprache der Oberfläche, gruppiert und ab Tausend ohne Nachkommastellen („12.340“); `suffix: " €"` hängt nur ein Zeichen an und ist für Geld die schlechtere Wahl.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Bezeichnung | `config.label` | Text/Token | – | – | Benennt die Kennzahl (z. B. „Offene Aufträge“). (Fach: Inhalt, Kernfeld) |
| Icon | `config.icon` | Icon | – | – | Icon vor der Beschriftung, auf einem Quadrat in der Farbe des Tons. Sichtbar in der aktuellen Optik (Optik-Generation 2). (Fach: Inhalt) |
| Unterzeile | `config.subtitle` | Text/Token | – | – | Eine Zeile unter der Zahl, die sie einordnet — etwa »in ${row.projekte} Projekten · ältester seit ${row.tage} Tagen«. ${row.<spalte>} setzt Werte der Datenzeile ein. Lange Texte enden mit »…«, der volle Text steht im Hinweis. Wiederholt die Unterzeile die Spalte der Kachelzahl, entfällt sie — eine Kachel zeigt denselben Wert nie zweimal. (Fach: Inhalt) |
| Wertespalte | `config.valueColumn` | Text | – | `value` | Spalte der Datenquelle, deren erster Wert als Kennzahl erscheint. (Fach: Daten, Kernfeld) |
| Trendspalte | `config.trendColumn` | Text | – | – | z. B. trend_value (Fach: Daten, fortgeschritten) |
| Spalte der Unterzeile | `config.subtitleColumn` | Spalte | – | – | Spalte der Datenquelle, deren Wert als Unterzeile erscheint — hinter einem gesetzten Unterzeilen-Text. Die Spalte der Kachelzahl selbst ist hier ohne Wirkung. (Fach: Daten) |
| Als Karte zeigen | `config.sectionCard` | Ja/Nein | – | `true` | In der aktuellen Optik (Optik-Generation 2) steht das Element auf einer Karte mit Titelzeile — derselben Fläche wie Tabellen, Diagramme, Kacheln und Formulare der Seite. Aus: ohne Fläche, wie in der bisherigen Optik. Steht das Element in einem Reiter, Dialog oder Formular-Container, trägt dieser die Karte und das Element keine eigene. In der bisherigen Optik ohne Wirkung. (Fach: Darstellung) |
| Präfix | `config.prefix` | Text | – | – | z. B. € (Fach: Darstellung) |
| Suffix | `config.suffix` | Text | – | – | Text direkt hinter der Zahl, etwa » Stk« oder » h«. Für Geld und Prozent besser das Format wählen — ein Suffix » €« hängt nur ein Zeichen an und kennt keine Cent. (Fach: Darstellung) |
| Format | `config.formatter.type` | Auswahl | – | – | Wie die Zahl geschrieben wird — dasselbe Format wie in Tabellenspalten. Geld: »12.340,50 €« mit Währung und Cent. Prozent: 0,42 wird »42,0 %« (wer ganze Prozente speichert, setzt im Assistenten bzw. in JSON params.factor: false). Zahl: Trennzeichen der Sprache. Ohne Format steht die Zahl wie bisher, ab Tausend ohne Nachkommastellen. Optionen: `number`, `money`, `percent` (Fach: Darstellung) |
| Nachkommastellen | `config.formatter.params.precision` | Zahl | – | – | Feste Zahl von Nachkommastellen für das gewählte Format — etwa 0 für Geld ohne Cent. Ohne Angabe gilt die Vorgabe des Formats. (Fach: Darstellung, fortgeschritten) |
| Währung | `config.formatter.params.currency` | Text | – | – | Nur beim Format Geld: die Währung als dreistelliger Code (EUR, CHF, USD). Ohne Angabe Euro. (Fach: Darstellung, fortgeschritten) |
| Trendformat | `config.trendFormat` | Auswahl | – | – | Optionen: `absolute`, `percent` nur wenn `trendColumn` = `` (Fach: Darstellung, fortgeschritten) |
| Schwellenwerte | `config.thresholds` | JSON | – | – | Array: [{"value":0,"tone":"gut"},{"value":1,"tone":"kritisch"}] — es gilt die höchste Schwelle, die der Wert erreicht. »tone« (neutral, gut, warnung, kritisch, info) setzt den Ton der Kachel; »color« (Hexwert) färbt nur die Ziffer und ist die ältere Form. (Fach: Darstellung, fortgeschritten) |
| Ton | `config.tone` | Auswahl | – | – | Wie die Zahl zu lesen ist. Kritisch und Warnung tönen die Kachel und setzen links eine Kante, gut und Info färben das Icon-Quadrat; jeder Ton trägt ein Zeichen, nie nur eine Farbe. Schwellenwerte mit »tone« gehen vor. Sichtbar in der aktuellen Optik (Optik-Generation 2). Optionen: `neutral`, `gut`, `warnung`, `kritisch`, `info` (Fach: Darstellung) |
| Beim Klick öffnen | `config.url` | Adresse | – | – | Macht die ganze Kachel zum Verweis (per Tastatur erreichbar, mit Pfeil). Eine Seite mit Filter: /app/seite?status=offen. Ein Reiter derselben Seite: #<Name in der Adresse>=<Kennung>, etwa #reiter=maengel — wählt ihn ohne Neuladen. ${row.<spalte>} und ${params.<name>} werden eingesetzt. Ohne Ziel bleibt die Kachel ein schlichter Block. (Fach: Verhalten) |

## Beispiele

### Beispiel 1: Umsatz heute — mit Unterzeile und Ziel

Die Datenquelle liefert `summe` und `anzahl` in einer Zeile; ein Klick öffnet die Liste der heutigen Aufträge:

```json
{ "type": "kpi", "config": { "label": "Umsatz heute", "valueColumn": "summe", "formatter": { "type": "money" }, "subtitle": "aus ${row.anzahl} Aufträgen", "url": "/app/auftraege?datum=heute" } }
```

### Beispiel 2: Mit Trend und Ton aus Schwellen

Die Datenquelle liefert `summe` und `delta` in einer Zeile:

```json
{ "type": "kpi", "config": { "label": "Neukunden", "valueColumn": "summe", "trendColumn": "delta", "trendFormat": "percent", "thresholds": [ { "value": 0, "tone": "warnung" }, { "value": 10, "tone": "gut" } ], "url": "/app/kunden?neu=1" } }
```

### Beispiel 3: Kachel mit Icon, Unterzeile, Ton und Klickziel

Die Datenquelle liefert `offen`, `projekte` und `tage` in einer Zeile; ein Klick öffnet den Reiter »Mängel« eines `tabs`-Elements derselben Seite mit `urlKey: "reiter"`. Eine zweite Kachel führt mit Filter auf eine andere Seite.

```json
{ "type": "kpi", "config": { "label": "Überfällige Mängel", "valueColumn": "offen", "icon": "boxicons:bx-error", "subtitle": "in ${row.projekte} Projekten · ältester seit ${row.tage} Tagen", "thresholds": [ { "value": 0, "tone": "gut" }, { "value": 1, "tone": "kritisch" } ], "url": "#reiter=maengel" } }
```

```json
{ "type": "kpi", "config": { "label": "Offene Rechnungen", "valueColumn": "summe", "formatter": { "type": "money", "params": { "precision": 0 } }, "icon": "boxicons:bx-receipt", "subtitleColumn": "anzahl_text", "tone": "warnung", "url": "/arch/abschlagsrechnungen?status=offen" } }
```

## Verwandte Elemente

- gauge – Wert auf Skala
- metric-group – mehrere KPIs
- sparkline – Mini-Verlauf
