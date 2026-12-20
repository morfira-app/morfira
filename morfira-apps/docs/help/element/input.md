# Textfeld (`input`)

> Ein freies Text-Eingabefeld, dessen Wert andere Elemente über den Referenznamen filtert.

## Überblick

Publiziert den eingegebenen Text unter dem **Referenznamen** des Elements — Datenquellen anderer Elemente konsumieren ihn als `${page.elements.<ref>.value}` und laden bei Änderung automatisch neu (Dependency-Graph). Die Eingabe ist **entprellt** (`debounceMs`), damit nicht jeder Tastenschlag eine Abfrage auslöst.

## Voraussetzungen & Grenzen

- Ohne gesetzten Referenznamen (Eigenschaften-Panel) ist der Wert für andere Elemente unerreichbar.
- Mit `autoApply` (Standard) lädt jede Änderung abhängige Elemente nach der Verzögerung neu; innerhalb eines `form`-Elements erst beim „Anwenden".
- Der Wert reist als **Text** — für Zahlen-Vergleiche das `number-input` nutzen.
- Ein Standardwert mit `${params.<name>}` folgt dem URL-Parameter: Fehlt er, bleibt das Feld leer (statt den Platzhalter zu zeigen); setzt ein Knopf ihn ohne Neuladen neu (z. B. `?vid=${row.id}`), übernimmt das Feld den Wert und lädt Abhängige nach. Andere unaufgelöste Tokens bleiben sichtbar — sie deuten eher auf einen Tippfehler.
- Ein nicht leerer Standardwert wirkt schon beim ersten Laden: Abhängige Quellen rechnen sofort mit ihm. Ein leeres Feld lässt sie warten, bis etwas eingetragen ist.
- **Leeres Suchfeld zeigt alles:** In einer SQL-Quelle den Wert mit Rückfallwert schreiben — `${page.elements.suche.value|}` (nach dem `|` steht der Wert bei leerem Feld, hier ein Leerstring) — und die Bedingung so bauen: `WHERE (${page.elements.suche.value|} = '' OR name ILIKE '%' || ${page.elements.suche.value|} || '%')`. Ohne Rückfallwert bleibt der Platzhalter in der Abfrage stehen. **Kein** Leerzeichen als Standardwert setzen: Es verdeckt den Platzhaltertext.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Bezeichnung | `config.label` | Text/Token | – | – | Steht über dem Feld und benennt, was eingegeben wird. (Fach: Inhalt, Kernfeld) |
| Standardwert | `config.defaultValue` | Text | – | – | Token erlaubt (z. B. ${params.q}). (Fach: Inhalt) |
| Platzhalter | `config.placeholder` | Text | – | – | Grauer Beispieltext im leeren Feld. Kein Ersatz für die Bezeichnung — er verschwindet beim Tippen. (Fach: Inhalt, Kernfeld) |
| Hilfetext | `config.helpText` | Text | – | – | (Fach: Inhalt, fortgeschritten) |
| Pflichtfeld | `config.required` | Ja/Nein | – | `false` | Ohne Eingabe lässt sich das Formular nicht absenden. (Fach: Verhalten, Kernfeld) |
| Automatisch anwenden | `config.autoApply` | Ja/Nein | – | `true` | (Fach: Verhalten) |
| Verzögerung (ms) | `config.debounceMs` | Zahl | – | `400` | Wartezeit nach der letzten Eingabe, bevor abhängige Elemente neu laden. (Fach: Verhalten, fortgeschritten) |
| Enter löst aus | `config.submitRef` | Text | – | – | Name eines Knopfs auf derselben Seite. Enter im Feld wirkt dann wie ein Klick darauf — wer etwas eintippt, greift nicht erst zur Maus. (Fach: Verhalten) |
| Scannen | `config.scan` | Auswahl | – | – | Ein Kamera-Knopf neben dem Feld liest Barcodes (EAN, Code 128, QR). Der Code steht danach im Feld und löst „Enter löst aus“ aus — wie ein Hand-Scanner. Geht in Chrome und Edge auf Android, ChromeOS und macOS; auf dem iPad und in Firefox erscheint kein Knopf, ein Hand-Scanner geht dort weiter. Optionen: ``, `barcode` (Fach: Verhalten) |

## Beispiele

### Beispiel 1: Namenssuche (Referenzname `suche`)

```json
{ "type": "input", "config": { "label": "Suche", "placeholder": "Name…", "debounceMs": 400 } }
```

Eine Datenquelle filtert dann mit `WHERE name ILIKE ${page.elements.suche.value}` bzw. hängt den Wert an einen relativen API-Pfad (`?q=${page.elements.suche.value}`).

### Beispiel 2: EAN per Kamera scannen (Wareneingang, Abschrift, Inventur)

```json
{ "type": "input", "config": { "label": "EAN", "placeholder": "Scannen oder eintippen", "scan": "barcode", "submitRef": "artikel_suchen" } }
```

Neben dem Feld steht ein Kamera-Knopf. Ein erkannter Code (EAN, UPC, Code 128/39, ITF, QR) steht danach im Feld und löst `submitRef` aus — wie ein Hand-Scanner, der nach dem Code Enter sendet. Geht in Chrome und Edge auf Android, ChromeOS und macOS; auf dem iPad, in Firefox und unter Windows erscheint kein Knopf, das Feld (und ein Hand-Scanner) bleibt, wie es war.

## Verwandte Elemente

- number-input – Zahlenfilter
- toggle – Ja/Nein-Filter
- dropdown – Auswahlfilter
