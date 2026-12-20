# Notiz-Editor (`note-editor`)

> Markdown schreiben mit Live-Vorschau, `[[`-Vervollständigung für Verweise und automatischem Speichern.

## Überblick

Ein Markdown-Arbeitsplatz für längere Texte: links der Editor (Syntax-Hervorhebung, weicher Zeilenumbruch), rechts optional die gerenderte Vorschau. Der Text kommt aus der **Datenquelle** des Elements und wird über eine konfigurierte **Aktion** zurückgeschrieben — nach einer Tipppause automatisch, per Knopf oder mit Strg/`Cmd`+`S` sofort. Das Element ist bewusst nicht auf eine bestimmte API verdrahtet: Es liest ein Textfeld und ruft eine Aktion auf.

## Voraussetzungen & Grenzen

- Ohne **Speicher-Aktion** ist der Editor eine reine Ansicht — Änderungen bleiben im Browser.
- Die Datenquelle sollte **eine** Zeile liefern (den bearbeiteten Datensatz); gelesen wird die erste.
- Das Versionsfeld (falls gesetzt) reist als optimistische Sperre mit — die Aktion muss den Konflikt behandeln.
- **Titel-Spalte**, **Weitere Angaben** und **Sichtbarkeits-Spalte** bilden den Kopf über dem Editor: welche Notiz offen ist, wo sie liegt und ob nur ihr Autor sie sieht.
- Mit **Verweis öffnet** werden `[[Verweise]]` in der Vorschau zu Links (Zeilen aus **Titel aus Element**); einen Titel ohne Notiz zeigt die Vorschau gestrichelt. Ein YAML-Kopf (`---` … `---`) erscheint dort als Eigenschaften-Kasten statt als Überschrift.
- Meldet die Speicher-Aktion `index_error` (gespeichert, Suche noch nicht nachgezogen), steht „Gespeichert – Suche und Fragen werden gleich nachgezogen“ da, kein Fehler.
- Mit **Anhang-Connector** (`attachmentConnector`) hängt der Knopf **Anhang** Bilder, PDFs und Textdateien an die Notiz — ebenso Einfügen (Strg+V) und Hineinziehen. Der Verweis `![[name]]` steht danach an der Cursorposition; ein Bild aus der Zwischenablage bekommt einen datierten Namen, damit es kein früheres ersetzt.
- Auf dem Telefon wechseln **Schreiben** und **Vorschau** als Reiter; beim Öffnen einer Notiz springt die Seite zum Editor. `?focus=<Name des Elements>` in der Adresse setzt den Cursor ans Ende — etwa nach „Anlegen“.
- Die **Formatierungsleiste** schreibt per Klick dieselben Markdown-Zeichen, die man sonst tippt (Überschrift, Fett, Listen, Aufgaben, Zitat, Verweis, Tabelle, Trennlinie); ein zweiter Klick nimmt das Format wieder weg. Strg+B/Strg+I gehen auch. `[[Titel#` schlägt die Überschriften der Ziel-Notiz vor (Feld **Überschriften-Feld** der Zeilen aus **Titel aus Element**), `[[#` die der offenen Notiz; in der Vorschau führt `[[Titel#Abschnitt]]` zur Notiz „Titel“ an den Abschnitt.
- Mit **KI-Hilfe** (`aiAssist`) steht über dem Text der Knopf **KI**: glätten, gliedern, kürzen, in Schritte umwandeln, aus Stichpunkten Text, als Tabelle, übersetzen, weiterschreiben, ein freier Auftrag und **Was fehlt?** (die KI stellt Fragen, statt zu erfinden; die Fragen lassen sich als Abschnitt „Offene Fragen“ anhängen). Gearbeitet wird an der Markierung, ohne Markierung an der ganzen Notiz ohne YAML-Kopf. Das Ergebnis kommt **immer als Vergleich** und wird erst mit **Übernehmen** eingesetzt — wie getippt, also mit Rückgängig und automatischem Speichern; fehlen im Vorschlag Verweise oder Einbettungen, warnt der Vergleich. Prompt und Modell (`aiModel`) liegen am Server; es gelten Kontingent und Datenschutz wie bei jeder KI (Art „Schreibhilfe“ im KI-Verbrauch). Mit einer **Vorschlags-Aktion** (`proposeActionId`, ADR 0351) kommt **Vervollständigen …** dazu: Die KI stellt die Fragen, die die Notiz offenlässt, die Person beantwortet sie, und die Antworten gehen — angehängt unter „Nachgefragt (Datum)“, in ihren Worten — als **Änderungsvorschlag** an die Notiz; übernommen wird er von der Zuständigen. Ungespeicherter Text wird vorher gespeichert.
- `?section=<Überschrift>` in der Adresse springt an den Abschnitt: Der Cursor steht auf der Überschrift, die Vorschau scrollt dorthin und hebt sie kurz hervor. So kommen Fundstellen einer Wissens-Antwort und Abschnittsverweise `[[Titel#Abschnitt]]` an der zitierten Stelle an.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Text, wenn nichts gewählt ist | `config.emptyText` | Text | – | – | Steht an Stelle des Editors, solange die Datenquelle keinen Datensatz liefert — etwa bevor eine Notiz gewählt ist. (Fach: Inhalt) |
| Textfeld | `config.valueField` | Text | – | – | Spalte der Datenquelle mit dem Markdown-Text (Standard: body_md). Der Wert reist unter diesem Namen auch als param an die Speicher-Aktion. (Fach: Daten, Kernfeld) |
| Id-Feld | `config.idField` | Text | – | – | Spalte mit der Datensatz-Id; reist als param `id` an die Speicher-Aktion (Standard: id). (Fach: Daten, Kernfeld) |
| Versions-Feld | `config.versionField` | Text | – | – | Spalte mit dem Versionsstand; reist als param `base_version` mit. Speichert jemand anderes zwischenzeitlich, meldet der Server einen Konflikt statt still zu ueberschreiben. (Fach: Daten, fortgeschritten) |
| Titel fuer [[-Vorschlaege | `config.linkTitles` | Text | – | – | Kommagetrennte Titel; Token erlaubt. Fuer eine dynamische Liste stattdessen ein Element referenzieren. (Fach: Daten, fortgeschritten) |
| Titel aus Element | `config.linkTitlesRef` | Text | – | – | ref_name eines Elements (z. B. der Notizliste), dessen Zeilen die Titel fuer die [[-Vervollstaendigung liefern. (Fach: Daten, fortgeschritten) |
| Titel-Spalte | `config.linkTitleField` | Text | – | – | Feld der Zeilen aus `Titel aus Element`, das den Titel enthaelt (Standard: title). (Fach: Daten, fortgeschritten) |
| Connector fuer Anhaenge | `config.attachmentConnector` | Text | – | – | Name des HTTP-Connectors zur Wissens-API (z. B. core-notes). Damit loest die Vorschau ![[datei.png]] zu einem Bild auf. Der Abruf laeuft ueber den Server: ein <img src> koennte den Schluessel nicht senden, und die Berechtigung prueft der Core an der Notiz. (Fach: Daten, fortgeschritten) |
| Titel-Spalte | `config.titleField` | Text | – | – | Spalte der Datenquelle, deren Wert als Titel über dem Editor steht — so sieht man, welche Notiz offen ist. (Fach: Daten) |
| Weitere Angaben | `config.metaFields` | Text | – | – | Spalten, deren Werte gedämpft neben dem Titel stehen (Namen durch Komma getrennt), etwa der Ordner. (Fach: Daten, fortgeschritten) |
| Sichtbarkeits-Spalte | `config.privateField` | Text | – | – | Hat diese Spalte den Wert aus „Wert für privat“, zeigt der Kopf „Nur für mich“. (Fach: Daten, fortgeschritten) |
| Wert für privat | `config.privateValue` | Text | – | – | Ohne Angabe gilt „private“. (Fach: Daten, fortgeschritten) |
| Überschriften-Feld | `config.linkHeadingsField` | Text | – | – | Feld der Zeilen aus „Titel aus Element“ mit den Überschriften einer Notiz (Liste). Daraus schlägt [[Titel# die Abschnitte vor; [[# die Abschnitte der offenen Notiz. Ohne Angabe „headings“. (Fach: Daten, fortgeschritten) |
| Vorschau beim Tippen | `config.preview` | Ja/Nein | – | – | Zeigt den gerenderten Text neben dem Editor. (Fach: Darstellung) |
| Hoehe | `config.height` | Text | – | – | CSS-Hoehe des Editors, z. B. 400px oder 60vh. (Fach: Darstellung) |
| Formatierungsleiste | `config.toolbar` | Ja/Nein | – | `true` | Knöpfe für Überschrift, Fett, Listen, Aufgaben, Verweis und Tabelle über dem Text. Sie schreiben dieselben Markdown-Zeichen, die man sonst tippt; Strg+B und Strg+I gehen auch. Im Nur-Lesen-Modus ausgeblendet. (Fach: Darstellung) |
| KI-Hilfe | `config.aiAssist` | Ja/Nein | – | `false` | Knopf „KI“ über dem Text: glätten, gliedern, kürzen, in Schritte umwandeln, „Was fehlt?“, aus Stichpunkten Text, als Tabelle, übersetzen, weiterschreiben, freier Auftrag — an der Markierung oder der ganzen Notiz. Das Ergebnis erscheint als Vergleich und wird erst mit „Übernehmen“ eingesetzt. Braucht eine Speicher-Aktion; im Nur-Lesen-Modus ausgeblendet. Kontingent und Datenschutz der KI gelten wie überall. (Fach: Verhalten) |
| Modell der KI-Hilfe | `config.aiModel` | core-model | – | – | Leer = Standardmodell der Funktion „Erzeugen“. Tokens erlaubt (z. B. ${app.SCHREIB_MODELL}); eingesetzt wird am Server. (Fach: Verhalten, fortgeschritten) |
| Vorschlags-Aktion | `config.proposeActionId` | action | – | – | Aktion, die einen Änderungsvorschlag an Core gibt (POST /api/v1/notes/{id}/proposals). Gesetzt, bietet die KI-Hilfe „Vervollständigen …“: Die KI stellt die Fragen, die die Notiz offenlässt, die Antworten werden ein Vorschlag. Sie bekommt id, body_md, base_version und reason. (Fach: Verhalten, fortgeschritten) |
| Speichern über Aktion | `config.saveActionId` | action | – | – | Aktion, die den Text schreibt. Ohne Aktion ist der Editor eine reine Ansicht. (Fach: Ausgabe, Kernfeld) |
| Speichern nach (ms) | `config.saveDebounceMs` | Zahl | – | – | Wartezeit nach dem letzten Tastendruck (Standard 2000). 0 = nur ueber den Knopf bzw. Strg+S. (Fach: Ausgabe) |
| Verweis öffnet | `config.linkUrl` | Text/Token | – | – | Ziel eines [[Verweises]] in der Vorschau. ${row.<spalte>} liest aus der Zeile des Bestands mit diesem Titel (Element unter „Titel aus Element“). Gibt es keine Notiz mit dem Titel, ist der Verweis gestrichelt. (Fach: Ausgabe) |

## Beispiele

### Beispiel 1: Notiz bearbeiten, automatisch gespeichert

```json
{
  "type": "note-editor",
  "config": {
    "valueField": "body_md",
    "idField": "id",
    "versionField": "version",
    "saveActionId": 42,
    "saveDebounceMs": 2000
  }
}
```

## Verwandte Elemente

- markdown – schreibgeschützte Markdown-Anzeige
- knowledge – Wissensansicht mit Suche
- record-form – Formular für kurze Felder
