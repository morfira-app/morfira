# E-Rechnung erzeugen (`e_invoice`)

> Erzeugt aus Rechnungsdaten nach BT-Nummern der EN 16931 eine E-Rechnung (XRechnung CII/UBL, CII EN 16931 oder ZUGFeRD als PDF/A-3) und prüft sie beim Prüfdienst.

## Überblick

Die Rechnung kommt als **JSON, dessen Schlüssel die Business Terms der Norm sind** (`BT-1` Rechnungsnummer, `BT-44` Käufer, `BG-25` Positionen). So entsteht sie mit einem einzigen `json_build_object` aus den Tabellen der App, und eine Prüfmeldung wie „BR-DE-15 (BT-10)“ nennt genau den Schlüssel, der fehlt.

**Summen und Steuer rechnet der Schritt selbst** (Positionsbeträge, Nachlässe, Zuschläge, Aufschlüsselung je Steuersatz, Zahlbetrag nach Abzug von `BT-113`). Die App liefert sie nicht mit.

**Vor dem Erzeugen** prüft der Schritt die Pflichtangaben des Formats und die Steuerkategorien (dieselben Regelnummern wie der Prüfdienst). Fehlt etwas, bricht er mit Regel und BT-Nummer ab. **Danach** geht die Rechnung an den Prüfdienst (KoSIT-Validator, Overlay `docker-compose.morfira.einvoice.yml`).

**ZUGFeRD** (`format: "zugferd"` oder `"zugferd-xrechnung"`) ist ein PDF/A-3 mit der XML darin: Lesbar für Menschen, auslesbar für Programme. Den lesbaren Teil (`pdf`) liefert ein Bericht — `render_report` direkt davor, dann `pdf: { "source": "artifact" }`. In der Aktion **ersetzt** die Rechnung diesen Bericht: Der Lauf bietet ein PDF an, nicht zwei. Der Bericht bettet seine Schrift ein; ein PDF, das Schriften nur nennt (z. B. Helvetica), weist der Schritt ab (`PDFA-6.2.11.4.1`), auch mit Freigabe. Geprüft wird die XML, die im PDF steckt.

**Das Urteil** (`status`) hat drei Werte: `valid` (angenommen), `released` (abgelehnt, aber nur wegen Regeln aus `allowRules`) und `not_checked` (kein Prüfdienst eingerichtet oder erreichbar — nie „gültig“). Mit `validation: "required"` bricht der Schritt ohne Prüfdienst ab. Schemafehler (`XSD`) lassen sich nicht freigeben.

## Voraussetzungen & Grenzen

- Steuerkategorien: `S` (Regelsatz, Satz > 0), `Z` (Nullsatz, z. B. Photovoltaik), `E` (steuerfrei — Grund in `BG-23` Pflicht), `AE` (§ 13b, Grund wird ergänzt; Käufer braucht `BT-48` oder `BT-47`). Andere Kategorien kennt der Schritt noch nicht.
- Rechnungsarten (`BT-3`): 380 Rechnung, 326 Teilrechnung, 384 Rechnungskorrektur (mit `BG-3`), 386 Vorauszahlungsrechnung, 875 Teilrechnung Bauleistung, 876 Teilschlussrechnung, 877 Schlussrechnung. Welche Art für Abschlag und Schluss richtig ist, ist eine steuerliche Frage — der Schritt hält beides offen.
- XRechnung verlangt zusätzlich: `BT-10` (Leitweg-ID oder Bestellzeichen des Kunden), `BT-34`/`BT-49` (elektronische Adressen, E-Mail genügt), Verkäufer-Kontakt `BT-41`/`BT-42`/`BT-43`, Ort und PLZ beider Seiten, `BT-81` (Zahlungsart; bei 58 = Überweisung ein Konto in `BG-17`).
- Für Privatkunden ohne E-Rechnungspflicht genügt der Bericht allein (`render_report`) — ZUGFeRD schadet dort aber nicht: Das PDF sieht genauso aus.
- CII trägt nur **einen** Verweis auf eine Vorrechnung: Bei mehreren Abschlägen bleibt in `BG-3` der letzte, alle stehen zusätzlich im Rechnungstext (Hinweis `MORFIRA-CII-BG3`). UBL behält alle.
- Unbekannte Schlüssel werden abgewiesen — ein Tippfehler wie `BT-480` fällt nicht still weg.
- PostgreSQL nimmt höchstens 100 Argumente je Funktion — mehr als 50 Schlüssel passen nicht in ein `json_build_object`. Dann zwei Hälften verbinden: `jsonb_build_object(…) || jsonb_build_object(…)`.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `targetAppId` | `targetAppId` | number | – | – | Nur für Anlagen aus gespeicherten Dateien (`source: "resource"`): die App, aus der sie stammen. |
| `sourceKey` | `sourceKey` | string | ja | – | Pfad zur Rechnung in den Variablen, z. B. `rechnung.0.bt` (erste Zeile einer Abfrage, Spalte `bt`). JSON-Text wird gelesen. |
| `format` | `format` | "xrechnung-cii" \| "xrechnung-ubl" \| "cii" \| "zugferd" \| "zugferd-xrechnung" | – | `xrechnung-cii` | XRechnung für deutsche Empfänger und öffentliche Auftraggeber; `cii` = EN 16931 ohne die deutschen Zusatzregeln; `zugferd` = PDF/A-3 mit `factur-x.xml` (EN 16931), der Regelfall unter Unternehmen; `zugferd-xrechnung` = PDF/A-3 mit `xrechnung.xml` (deutsche Zusatzregeln). Die beiden ZUGFeRD-Formate brauchen `pdf`. |
| `pdf` | `pdf` | Objekt | – | – | Nur bei ZUGFeRD: der lesbare Teil — meist `{ "source": "var", "sourceKey": "bericht" }` (Ergebnis von `render_report`) oder `resource` mit `targetAppId`. |
| `validation` | `validation` | "auto" \| "required" | – | `auto` | `auto`: ohne Prüfdienst „nicht geprüft“; `required`: ohne Prüfdienst abbrechen. |
| `allowRules` | `allowRules` | string[] | – | – | Regeln, deren Verstoß hingenommen wird (Urteil `released`), z. B. `["BR-AE-02"]`. Nie `XSD`. |
| `attachments` | `attachments` | Objekt[] | – | – | Eingebettete Anlagen — Quellen `var` und `resource` (mit `targetAppId`). Erlaubt: PDF, PNG, JPEG, CSV, XLSX, ODS. |
| `filename` | `filename` | string | – | – | Dateiname der Rechnung (token-aufgelöst); leer ⇒ `<BT-1>.xml`, bei ZUGFeRD `<BT-1>.pdf`. |
| `resultKey` | `resultKey` | string | ja | – | Erhält `{ status, format, invoiceNumber, totals, issues, file, reportFile?, checkedBy, scenario }`. `file`/`reportFile` sind Datei-Hüllen für `save_resource` und `send_email`. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`). Im Workflow dazu `logText`: eine Protokollzeile für Anwender (Token-Vorlage, nach dem Schritt aufgelöst) — sie erscheint im Protokoll des Laufs in „Meine Aufgaben“ und in der Status-Matrix; Rohausgaben sehen Anwender nie._

## Beispiele

### Beispiel 1: Rechnung erzeugen und ablegen

Nach einer `query` mit `resultKey: "rechnung"` (Abfrage wie in der Aktion):

```json
{ "type": "e_invoice", "sourceKey": "rechnung.0.bt", "resultKey": "erechnung" }
```

Danach `save_resource` mit `sourceKey: "erechnung.file"` (und für den Prüfbericht `erechnung.reportFile`).

### Beispiel 2: ZUGFeRD aus dem Rechnungsbericht

`render_report` mit `resultKey: "bericht"`, dann:

```json
{ "type": "e_invoice", "sourceKey": "rechnung.0.bt", "format": "zugferd", "pdf": { "source": "var", "sourceKey": "bericht" }, "resultKey": "erechnung" }
```

## Vertiefung

<details>
<summary>Alle Schlüssel des Vertrags</summary>

**Kopf:** `BT-1` Nummer · `BT-2` Datum · `BT-3` Art · `BT-5` Währung (Vorgabe EUR) · `BT-7` Steuerdatum · `BT-9` fällig am · `BT-10` Käuferreferenz/Leitweg-ID · `BT-11` Projekt · `BT-12` Vertrag · `BT-13` Bestellung · `BT-20` Zahlungsbedingungen · `BG-1` Notizen `[{ BT-21?, BT-22 }]` · `BG-3` Vorrechnungen `[{ BT-25, BT-26? }]`.

**Verkäufer:** `BT-27` Name · `BT-28` Handelsname · `BT-29`/`BT-29-1` Kennung · `BT-30`/`BT-30-1` Registernummer · `BT-31` USt-IdNr. · `BT-32` Steuernummer · `BT-33` Rechtsform · `BT-34`/`BT-34-1` elektronische Adresse · `BT-35`, `BT-36`, `BT-162` Straße · `BT-37` Ort · `BT-38` PLZ · `BT-39` Region · `BT-40` Land · `BT-41`–`BT-43` Kontakt.

**Käufer:** `BT-44` Name · `BT-45` Handelsname · `BT-46`/`BT-46-1` Kennung · `BT-47`/`BT-47-1` Registernummer · `BT-48` USt-IdNr. · `BT-49`/`BT-49-1` elektronische Adresse · `BT-50`, `BT-51`, `BT-163` Straße · `BT-52` Ort · `BT-53` PLZ · `BT-54` Region · `BT-55` Land · `BT-56`–`BT-58` Kontakt.

**Lieferung:** `BT-70` Empfänger · `BT-72` Leistungsdatum · `BT-73`/`BT-74` Abrechnungszeitraum · `BT-75`–`BT-80` Lieferanschrift.

**Zahlung:** `BT-81` Art (58 Überweisung) · `BT-82` Text · `BT-83` Verwendungszweck · `BG-17` Konten `[{ BT-84 IBAN, BT-85?, BT-86? BIC }]` · `BT-113` bereits gezahlt.

**Nachlässe/Zuschläge:** `BG-20` `[{ BT-92 Betrag | BT-93 Grundlage + BT-94 Prozent, BT-95 Kategorie, BT-96 Satz, BT-97 Grund | BT-98 Code }]` · `BG-21` ebenso mit `BT-99`–`BT-105`.

**Steuerbefreiung:** `BG-23` `[{ BT-118 Kategorie, BT-119? Satz, BT-120 Grund, BT-121? Code }]` — nur Gründe, die Beträge rechnet der Schritt.

**Begleitdokumente:** `BG-24` `[{ BT-122 Kennung, BT-123? Beschreibung, BT-124? Adresse }]` (Dateien über `attachments`).

**Positionen `BG-25`:** `BT-126` Nr. · `BT-127` Notiz · `BT-129` Menge · `BT-130` Einheit (UN/ECE Rec 20: `H87` Stück, `HUR` Stunde, `MTK` m², `MTR` m, `LS` pauschal — gängige deutsche Schreibweisen wie „Std“, „m“, „m²“, „Stk“, „pauschal“ übersetzt der Schritt selbst und meldet es als Hinweis `MORFIRA-UNIT`) · `BT-132` Bestellposition · `BT-133` Kostenstelle · `BT-134`/`BT-135` Zeitraum · `BT-146` Nettopreis · `BT-148` Bruttopreis · `BT-149`/`BT-150` Preiseinheit · `BT-151` Kategorie · `BT-152` Satz · `BT-153` Bezeichnung · `BT-154` Beschreibung · `BT-155`/`BT-156` Artikelnummern · `BG-32` Eigenschaften `[{ BT-160, BT-161 }]`.

Beträge dürfen Zahl oder Zahl-Text sein (`numeric` aus PostgreSQL kommt als Text). Textfelder nehmen auch eine Zahl (etwa die Positionsnummer `BT-126` aus einer Ganzzahl-Spalte); eine PLZ mit führender Null gehört aber in eine Text-Spalte — als Zahl hat sie die Null schon verloren.

</details>

<details>
<summary>Meldungen lesen und beheben</summary>

Jede Meldung in `issues` trägt `rule`, `bt` (die betroffenen Schlüssel), `message` und `source` (`precheck`, `validator`, `generator`). Bricht der Schritt ab, steht dasselbe in der Fehlermeldung: `e_invoice: the invoice is incomplete — BR-DE-15 (BT-10): …`. Behoben wird in der Abfrage, die den Vertrag liefert — der Schlüssel aus `bt` ist der, der fehlt oder falsch ist.

`CONTRACT` heißt: Das JSON passt nicht zum Vertrag (unbekannter Schlüssel, falscher Typ). `MORFIRA-UNIT` als Fehler heißt: Die Einheit ist weder ein UN/ECE-Code noch eine bekannte Schreibweise — in der Abfrage auf den Code abbilden. `LIBRARY` heißt: Die Bibliothek hat die Daten abgelehnt, obwohl die Vorprüfung durchging — erst das genannte Feld prüfen, dann melden. Hinweise (`level: "info"`) wie `MORFIRA-CII-BG3` beschreiben Umformungen des Schritts.

Bei ZUGFeRD: `MORFIRA-PDF-MISSING` (kein `pdf` angegeben), `PDFA-6.2.11.4.1` (Schrift nicht eingebettet — den Bericht mit `render_report` erzeugen), `MORFIRA-PDF-ENCRYPTED`, `MORFIRA-PDF-INVALID`. Diese vier lassen sich nicht freigeben. `MORFIRA-PDF-IGNORED` warnt, wenn `pdf` bei einem XML-Format steht.

</details>

<details>
<summary>Eine Rechnungs-App: festschreiben, aufbewahren, nachweisen</summary>

**Eine ganze Rechnungs-App** beginnt am besten mit der Vorlage **„Rechnungen (Handwerk)“** aus der Galerie: Kunden mit Formatwunsch und Leitweg-ID, lückenlose Nummer, Festschreiben, Versenden, Storno und Rechnungseingang sind dort schon verdrahtet und lassen sich in der eigenen Kopie anpassen.

**Die Kette in einer bestehenden App:** `query` (Vertrag nach BT-Nummern) → bei Geschäftskunden `render_report` → `e_invoice` mit `format: "zugferd"` und `pdf: { "source": "artifact" }` (öffentliche Auftraggeber: `xrechnung-cii` mit Leitweg-ID in `BT-10`; Privatkunden: der Bericht allein) → `save_resource` mit `sourceKey: "<resultKey>.file"` und `retainYears: 8` → `send_email` mit `attachments: [{ "source": "artifact" }]` und `resultKey` → den Versandnachweis (`messageId`, `sentAt`, `to`) am Rechnungsdatensatz eintragen. Lehnt ein Kunde die Annahme ab, gilt die Pflicht als erfüllt, wenn der Versuch nachweisbar ist.

**Festschreiben:** Die Rechnungstabelle bekommt `lock` (Sperrfeld z. B. `status`, Werte ab „Festgeschrieben“, `editable` nur Versandnachweis und Zahldatum) und `retention: { years: 8 }`, die Positionen ebenso. Die Nummer ist das Schlüsselfeld mit `auto: { kind: "sequence", format: "R-{YYYY}-{0000}", reset: "yearly", gapless: true }`. Danach ändert kein Weg der Plattform die Rechnung mehr — korrigiert wird mit einer **Stornorechnung** (`BT-3` 384, `BG-3` mit der Nummer der ursprünglichen Rechnung), nie durch Bearbeiten. Beispieldaten nur als Entwurf: Eine festgeschriebene Zeile lässt sich bis zum Ende der Frist nicht löschen.

**Prüfen vor dem Festschreiben:** `e_invoice` prüft zuerst und bricht mit Befund ab. Wer festschreibt, ruft den Schritt darum vor dem Sperren auf — eine eigene „Prüfen“-Aktion, die man überspringen kann, wird übersprungen.

Das „Probleme“-Panel und `check_app` melden eine ZUGFeRD-Rechnung ohne Sichtteil oder ohne Bericht davor und eine Rechnung, die versendet, aber nicht mit Frist abgelegt wird.

</details>

<details>
<summary>Öffentliche Auftraggeber: XRechnung, Leitweg-ID, OZG-RE</summary>

**Format:** `xrechnung-cii` (oder `xrechnung-ubl`), also reines XML. Die Portale der öffentlichen Hand nehmen kein PDF; die OZG-RE des Bundes lehnt auch ZUGFeRD als PDF ab. Die **Leitweg-ID** aus dem Auftrag gehört in `BT-10` (`99…` = Bund, `01…`–`16…` = ein Land oder eine Kommune).

**Prüfziffer:** Die letzten zwei Ziffern sichern die ganze ID. KoSIT verlangt nur, dass `BT-10` gesetzt ist — eine vertippte Leitweg-ID wäre eine gültige XRechnung und fiele erst beim Portal auf, nach dem Festschreiben. Der Schritt prüft sie darum selbst und warnt mit `MORFIRA-LEITWEG-ID`. Steht eine Leitweg-ID in einem PDF-Format, rät `MORFIRA-LEITWEG-FORMAT` zu `xrechnung-cii`.

**Einreichen beim Bund (OZG-RE):** einmal kostenlos registrieren und den Übertragungskanal freischalten. Per E-Mail geht die XRechnung an die Einreichungs-Adresse des eigenen Kontos — in der App als E-Mail des Kunden eintragen, dann versendet `send_email` wie bei jedem anderen Kunden. Oder die abgelegte Datei im Portal hochladen. Peppol nimmt die OZG-RE auch an, das braucht aber einen Peppol-Anbieter; die Plattform hat keinen eigenen Zugang. Länder und Kommunen betreiben eigene Rechnungseingänge — deren Vorgabe gilt.

**Bruttopreise:** Die Norm rechnet netto (`BT-146` Nettopreis, `BT-148` ist der Preis vor Rabatt, nicht inklusive Steuer). Wer brutto kalkuliert, rechnet in der Abfrage auf netto um.

</details>

## Verwandte Elemente

- save_resource – Rechnung und Prüfbericht ablegen
- send_email – Rechnung versenden
- render_report – PDF der Rechnung (Sichtteil für ZUGFeRD, Leistungsverzeichnis)
