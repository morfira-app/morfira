# Datensatz-Formular (`record-form`)

> Legt App-Datensätze an oder bearbeitet sie (Record-Store-CRUD).

## Überblick

Das CRUD-Formular für den App-Record-Store. Die Felder kommen aus dem Datenmodell der Tabelle (oder dem `fields`-Override). **Bearbeiten statt Anlegen:** Liefert die `record`-Datenquelle des Elements einen Datensatz (erste Zeile mit `record_key`), wird er vorbefüllt und beim Absenden aktualisiert — sonst legt das Formular neu an.

## Voraussetzungen & Grenzen

- `collection` ist der Normalfall; alternativ läuft das Absenden ohne Tabelle über `submitActionId` (Feldwerte + Seiten-Params als Aktions-Params).
- Der Bearbeiten-Modus hängt an der Datenquelle (Reiter „Daten"), nicht an einem Config-Feld — z. B. `{ "type": "record", "collection": "kontakte", "filters": { "record_key": "${params.record_key}" } }`.
- `prefillFromParams` befüllt nur die Feld-**Werte** aus dem URL-Query — ohne Datenquelle bleibt es beim Anlegen.
- Im **Dialog** gilt dasselbe: Die Datenquelle wird schon beim Seiten-Load aufgelöst (ein Dialog mit `openIfParam: "record_key"` öffnet mit dem Datensatz), und mit `prefillFromDialog` bearbeitet das Formular die angeklickte Zeile — ihr `record_key` reist mit (ADR 0272).
- Felder mit **automatischem Wert** (Datenmodell: „Automatisch vergeben", z. B. eine fortlaufende Rechnungsnummer) erscheinen beim Anlegen nicht — die Datenbank vergibt den Wert; beim Bearbeiten stehen sie wie jedes Feld da.
- Vorgaben beim Anlegen (`fields[].defaultValue`) rechnen mit Datum und kennen die angemeldete Person: `"${sys.TODAY+14}"` = in 14 Tagen, `"${user.RECORD}"` = der eigene Datensatz in der Personen-Tabelle der App (App-Einstellung „Personen der App“ bzw. `set_app_persons`). Nie ein unsichtbares Element als Wertehalter bauen. Ein Element mit Datenquelle meldet **Zeilen**: `${page.elements.x.value}` ist die ganze erste Zeile, eine Spalte ist `${page.elements.x.value.<spalte>}` (ADR 0393, 0395).
- **Aufbau (ADR 0485):** Ohne `layout` stehen in der aktuellen Optik (Optik-Generation 2) kurze Felder von selbst zu zweit, sobald das Formular breit genug ist — gemessen am Formular, nicht am Bildschirm; Textbereich, JSON, Mehrfachauswahl, Notiz/Adresse/Bezeichnung und Beschriftungen über 28 Zeichen nehmen die ganze Zeile (`fields[].fullWidth` entscheidet ausdrücklich). `layout: "auto"` schaltet das in jeder Optik ein, `"column"` hält eine Spalte, `"grid"` mit `gridCols` ein festes Raster, das bleibt, wie es gebaut ist (dort gilt nur `fullWidth`). Die Tab-Taste folgt der Lesereihenfolge.
- **Zwischenüberschriften:** `groups: [{ "field": "strasse", "title": "Anschrift" }]` setzt die Überschrift vor das genannte Feld — auch bei Feldern aus dem Datenmodell. Ab etwa acht Feldern gliedern zwei oder drei Gruppen das Formular.
- **Einheit im Feld:** Ein Zahlenfeld zeigt seine Einheit rechts im Feld, nicht in der Beschriftung — aus `unit` im Datenmodell oder aus € bzw. % in der Beschriftung („Netto (EUR)“ → Feld „Netto“ mit „€“), in der aktuellen Optik. `fields[].suffix` setzt sie ausdrücklich (in jeder Optik). Andere Klammern („Stunden (Soll)“) bleiben Beschriftung — eine Einheit wie m² oder °C gehört als `unit` ins Datenmodell.
- **Speichern-Leiste:** In der aktuellen Optik steht „Speichern“ in einer Leiste am unteren Rand des Formulars: Auf einer scrollenden Seite haftet sie am unteren Bildschirmrand, solange das Formular im Bild ist; im Dialog am unteren Rand des Dialogs. Fehlermeldungen stehen in der Leiste, fehlende Pflichtfelder sind rot gerahmt.
- **Feldliste verkürzt:** Ein Eintrag in `fields` nennt nur, was vom Datenmodell abweichen soll — `["kunde", "datum"]` genügt, ebenso `{ "name": "datum", "label": "Liefertag" }`. Typ, Beschriftung, Auswahlwerte und das Ziel einer Beziehung kommen aus dem Datenmodell. Beim Anlegen ergänzt das Formular Pflichtfelder, die in der Liste fehlen, am Ende: Ohne sie lehnte der Server jedes Speichern ab (ADR 0641). Formulare mit eigener Aktion (`submitActionId`) oder mit Datenquelle ergänzt es nicht.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Titel | `config.title` | Text/Token | – | – | Überschrift über dem Formular. Leer lassen, wenn die Seite schon eine trägt. (Fach: Inhalt, Kernfeld) |
| Beschriftung des Speichern-Knopfs | `config.submitLabel` | Text/Token | – | – | (Fach: Inhalt, fortgeschritten) |
| Tabelle | `config.collection` | Text | – | – | Name der Tabelle im App-Record-Store, in die geschrieben wird. Eine Tabelle einer anderen App steht mit deren Schema davor (z. B. stammdaten.kunden) und braucht eine Freigabe unter Zugriff → Datenzugriff: »lesen« zum Anzeigen, »schreiben« zum Speichern und Löschen. (Fach: Daten, Kernfeld) |
| Felder festlegen | `config.fields` | JSON | – | – | Optional. Leer lassen → Felder kommen aus dem Datenmodell der Tabelle. Sonst genügen Namen, z. B. ["kunde","datum"]: Typ, Beschriftung, Auswahlwerte und das Ziel einer Beziehung ergänzt das Datenmodell, und beim Anlegen kommen ausgelassene Pflichtfelder am Ende dazu. Ein Eintrag nennt nur, was abweichen soll: [{"name":"…","label":"…","type":"text\|number\|boolean\|date\|datetime\|select\|multiselect\|textarea\|password","required":true,"options":["…"],"helpText":"Erklärung unter dem Feld"}]. type=password ⇒ write-only Secret (nie vorbefüllt). type=multiselect nimmt mehrere Werte und schickt sie als Liste. Eine Auswahl kann ihre Werte statt aus "options" auch aus Daten nehmen — entweder aus einem anderen Element der Seite: "optionsSource":{"ref":"<ref-name>","valueField":"<spalte>","labelField":"<spalte>"} (das Element muss sichtbar sein), oder aus einer eigenen Datenquelle: "optionsSource":{"source":{"type":"api","_httpConnectorName":"…","endpoint":"…","method":"GET"},"valueField":"<spalte>","labelField":"<spalte>"} — die wird serverseitig geladen und braucht kein Element auf der Seite. Vorgabe beim Anlegen: "defaultValue" — ein Wert oder eine Token-Vorlage (z. B. "${sys.TODAY}" oder "${page.elements.auswahl.value.record_key}"); sie folgt der Seite, solange das Feld nicht von Hand geändert wurde. Ohne "defaultValue" gilt die Vorgabe des Datenmodells. Einheit rechts im Feld: "suffix":"€" (leer = keine); ohne Angabe zeigt die aktuelle Optik die Einheit des Datenmodells (unit, oder € bzw. % aus einer Beschriftung wie »Netto (EUR)«). Breite im zweispaltigen Formular: "fullWidth":true = ganze Zeile, false = halbe, auch für ein langes Feld. (Fach: Daten, fortgeschritten) |
| Als Karte zeigen | `config.sectionCard` | Ja/Nein | – | `true` | In der aktuellen Optik (Optik-Generation 2) steht das Element auf einer Karte mit Titelzeile — derselben Fläche wie Tabellen, Diagramme, Kacheln und Formulare der Seite. Aus: ohne Fläche, wie in der bisherigen Optik. Steht das Element in einem Reiter, Dialog oder Formular-Container, trägt dieser die Karte und das Element keine eigene. In der bisherigen Optik ohne Wirkung. (Fach: Darstellung) |
| Layout | `config.layout` | Auswahl | – | – | Automatisch: kurze Felder stehen zu zweit, sobald das Formular breit genug ist (gemessen am Formular, nicht am Bildschirm) — Textbereiche, Notizen, Anschriften und lange Beschriftungen über die volle Breite. Spalte: alle Felder untereinander. Raster: feste Spaltenzahl aus »Raster-Spalten«. Ohne Angabe gilt in der aktuellen Optik (Optik-Generation 2) Automatisch, sonst Spalte. Optionen: `auto`, `column`, `grid` (Fach: Darstellung, Kernfeld) |
| Raster-Spalten | `config.gridCols` | Zahl | – | `2` | Spaltenzahl des Rasters — gilt nur mit Layout »Raster«. nur wenn `layout` = `grid` (Fach: Darstellung, fortgeschritten) |
| Zwischenüberschriften | `config.groups` | JSON | – | – | Gliedert ein langes Formular: je Eintrag eine Überschrift vor dem genannten Feld, z. B. [{"field":"strasse","title":"Anschrift"},{"field":"preis","title":"Preise"}]. »field« ist der Feldname (wie im Datenmodell), »title« die Überschrift. Ein Feld, das das Formular nicht zeigt, bekommt keine Überschrift. Die Reihenfolge der Felder bleibt die des Formulars. (Fach: Darstellung) |
| Nach Anlegen leeren | `config.clearOnSuccess` | Ja/Nein | – | `true` | (Fach: Verhalten) |
| Aus Seiten-Parametern vorbefüllen | `config.prefillFromParams` | Ja/Nein | – | `false` | Ohne Datenquellen-Vorbefüllung die Felder aus dem URL-Query (${params.<feldname>}) vorbefüllen — für Bearbeiten-Flüsse via Tabellen-Row-Action (navigate). (Fach: Verhalten, fortgeschritten) |
| Löschen erlauben | `config.allowDelete` | Ja/Nein | – | `false` | (Fach: Verhalten, fortgeschritten) |
| Aus der angeklickten Zeile vorbefüllen | `config.prefillFromDialog` | Ja/Nein | – | `false` | In einem dialog: befüllt die Felder aus der Zeile, die die öffnende Row-Action als Payload mitgibt — auch verschachtelte dict/list-Werte (im json-Feld), anders als Params. (Fach: Verhalten, fortgeschritten) |
| Danach neu laden | `config.reloadRefs` | Text | – | – | Kommagetrennte Element-Referenzen, die nach dem Speichern neu geladen werden. (Fach: Ausgabe, Kernfeld) |
| Danach Ereignis senden | `config.successEvent` | Text | – | – | Ereignis nach erfolgreichem Speichern oder Löschen. Steht das Formular in einem Dialog, schließt es ihn, wenn hier derselbe Name steht wie bei „Schließen bei Ereignis“ des Dialogs. (Fach: Ausgabe) |
| Speichern über Aktion | `config.submitActionId` | Zahl | – | – | Optional: ID einer Aktion, die beim Absenden mit den Feldwerten (+ Seiten-params) als params läuft — z. B. ein http_request an eine externe API. Ohne Tabelle nutzbar. (Fach: Ausgabe, fortgeschritten) |
| Feste Übergabewerte | `config.submitParams` | JSON | – | – | Optional: {"key":"wert"}-Paare, die zusätzlich zu den Feldwerten an die Submit-Action gehen (Token-aufgelöst, z. B. "${params.x}"). Werden zuletzt gemergt und schlagen ein gleichnamiges Formularfeld — für gepinnte Werte wie den Fragment-Instanz-Parameter resource. (Fach: Ausgabe, fortgeschritten) |
| Felder als einen Übergabewert senden | `config.submitAsBody` | Text | – | – | Optional: param-Name. Alle Feldwerte gehen als ein JSON-String unter diesem param an die Submit-Action (statt jedes Feld einzeln) — für eine generische Action mit bodyJson {"$fromJson":"${params.<name>}"}. Genutzt vom wiederverwendbaren CRUD-Fragment. (Fach: Ausgabe, fortgeschritten) |
| Erfolgsmeldung | `config.successMessage` | Text/Token | – | – | (Fach: Ausgabe, fortgeschritten) |
| Ergebnis anzeigen | `config.showResult` | Ja/Nein | – | – | Zeigt nach dem Absenden das Ergebnis der Aktion an. Ohne Feldangabe erscheinen alle Rückgabewerte als JSON. (Fach: Ausgabe) |
| Feld im Ergebnis | `config.resultField` | Text | – | – | Punkt-Pfad in die Rückgabe, z. B. result.body.key — zeigt genau diesen Wert statt der ganzen Antwort. (Fach: Ausgabe, fortgeschritten) |
| Beschriftung des Ergebnisses | `config.resultLabel` | Text/Token | – | – | Text über dem angezeigten Ergebnis, z. B. „Ihr Zugangsschlüssel“. (Fach: Ausgabe, fortgeschritten) |

## Beispiele

### Beispiel 1: Kontakt anlegen

```json
{ "type": "record-form", "config": { "collection": "kontakte", "successMessage": "Gespeichert.", "reloadRefs": "kontaktliste" } }
```

### Beispiel 2: Kundenstamm mit Zwischenüberschriften

```json
{ "type": "record-form", "config": { "collection": "kunden", "title": "Kunde", "groups": [ { "field": "strasse", "title": "Anschrift" }, { "field": "telefon", "title": "Kontakt" } ], "reloadRefs": "kundenliste" } }
```

Die Felder kommen aus dem Datenmodell; kurze stehen zu zweit, die Anschrift über die volle Breite.

### Beispiel 3: Kontakt bearbeiten (Datenquelle im Reiter „Daten")

```json
{ "type": "record", "collection": "kontakte", "filters": { "record_key": "${params.record_key}" } }
```

Das Element schaltet dann automatisch auf „Aktualisieren" (und bietet mit `allowDelete` das Löschen an).

## Tipps & Stolperfallen

- `reloadRefs` (kommagetrennte Referenznamen) lädt nach dem Speichern z. B. die Übersichts-Tabelle neu.
- `successEvent` sendet nach erfolgreichem Speichern oder Löschen ein Ereignis — steht dort das `closeEvent` des umgebenden `dialog`, schließt er sich (ADR 0304).
- Feldtyp `password` ist write-only — der Wert wird nie vorbefüllt, und ein leeres Feld wird **nicht gesendet** (leer lassen = unverändert). In der Submit-Aktion darum `"api_key": {"$ifSet": "${params.api_key}"}` schreiben, nicht `"${params.api_key}"`: Als gewöhnlicher Text bliebe der Platzhalter stehen und reiste als Wert ans Ziel.

## Verwandte Elemente

- table – Liste/Übersicht
- record-history – Änderungsverlauf
- search – Datensätze finden
