import type { HelpDetail, HelpExample, ParamRow } from './render.js';

/**
 * Help for the step `e_invoice` (ADR 0315/0316) — action and workflow share contract, verdict and
 * recipe; only the storage of the file and the target app differ. The assistant builds from this text
 * the query that delivers the contract — that is why every key the step knows stands here.
 */

export const E_INVOICE_SUMMARY =
  'Erzeugt aus Rechnungsdaten nach BT-Nummern der EN 16931 eine E-Rechnung (XRechnung CII/UBL, CII EN 16931 oder ZUGFeRD als PDF/A-3) und prüft sie beim Prüfdienst.';

export const E_INVOICE_OVERVIEW =
  'Die Rechnung kommt als **JSON, dessen Schlüssel die Business Terms der Norm sind** (`BT-1` Rechnungsnummer, `BT-44` Käufer, `BG-25` Positionen). So entsteht sie mit einem einzigen `json_build_object` aus den Tabellen der App, und eine Prüfmeldung wie „BR-DE-15 (BT-10)“ nennt genau den Schlüssel, der fehlt.\n\n' +
  '**Summen und Steuer rechnet der Schritt selbst** (Positionsbeträge, Nachlässe, Zuschläge, Aufschlüsselung je Steuersatz, Zahlbetrag nach Abzug von `BT-113`). Die App liefert sie nicht mit.\n\n' +
  '**Vor dem Erzeugen** prüft der Schritt die Pflichtangaben des Formats und die Steuerkategorien (dieselben Regelnummern wie der Prüfdienst). Fehlt etwas, bricht er mit Regel und BT-Nummer ab. **Danach** geht die Rechnung an den Prüfdienst (KoSIT-Validator, Overlay `docker-compose.morfira.einvoice.yml`).\n\n' +
  '**ZUGFeRD** (`format: "zugferd"` oder `"zugferd-xrechnung"`) ist ein PDF/A-3 mit der XML darin: Lesbar für Menschen, auslesbar für Programme. Den lesbaren Teil (`pdf`) liefert ein Bericht — `render_report` direkt davor, dann `pdf: { "source": "artifact" }`. In der Aktion **ersetzt** die Rechnung diesen Bericht: Der Lauf bietet ein PDF an, nicht zwei. Der Bericht bettet seine Schrift ein; ein PDF, das Schriften nur nennt (z. B. Helvetica), weist der Schritt ab (`PDFA-6.2.11.4.1`), auch mit Freigabe. Geprüft wird die XML, die im PDF steckt.\n\n' +
  '**Das Urteil** (`status`) hat drei Werte: `valid` (angenommen), `released` (abgelehnt, aber nur wegen Regeln aus `allowRules`) und `not_checked` (kein Prüfdienst eingerichtet oder erreichbar — nie „gültig“). Mit `validation: "required"` bricht der Schritt ohne Prüfdienst ab. Schemafehler (`XSD`) lassen sich nicht freigeben.';

export const E_INVOICE_CONSTRAINTS = [
  'Steuerkategorien: `S` (Regelsatz, Satz > 0), `Z` (Nullsatz, z. B. Photovoltaik), `E` (steuerfrei — Grund in `BG-23` Pflicht), `AE` (§ 13b, Grund wird ergänzt; Käufer braucht `BT-48` oder `BT-47`). Andere Kategorien kennt der Schritt noch nicht.',
  'Rechnungsarten (`BT-3`): 380 Rechnung, 326 Teilrechnung, 384 Rechnungskorrektur (mit `BG-3`), 386 Vorauszahlungsrechnung, 875 Teilrechnung Bauleistung, 876 Teilschlussrechnung, 877 Schlussrechnung. Welche Art für Abschlag und Schluss richtig ist, ist eine steuerliche Frage — der Schritt hält beides offen.',
  'XRechnung verlangt zusätzlich: `BT-10` (Leitweg-ID oder Bestellzeichen des Kunden), `BT-34`/`BT-49` (elektronische Adressen, E-Mail genügt), Verkäufer-Kontakt `BT-41`/`BT-42`/`BT-43`, Ort und PLZ beider Seiten, `BT-81` (Zahlungsart; bei 58 = Überweisung ein Konto in `BG-17`).',
  'Für Privatkunden ohne E-Rechnungspflicht genügt der Bericht allein (`render_report`) — ZUGFeRD schadet dort aber nicht: Das PDF sieht genauso aus.',
  'CII trägt nur **einen** Verweis auf eine Vorrechnung: Bei mehreren Abschlägen bleibt in `BG-3` der letzte, alle stehen zusätzlich im Rechnungstext (Hinweis `MORFIRA-CII-BG3`). UBL behält alle.',
  'Unbekannte Schlüssel werden abgewiesen — ein Tippfehler wie `BT-480` fällt nicht still weg.',
  'PostgreSQL nimmt höchstens 100 Argumente je Funktion — mehr als 50 Schlüssel passen nicht in ein `json_build_object`. Dann zwei Hälften verbinden: `jsonb_build_object(…) || jsonb_build_object(…)`.',
];

export function eInvoiceParams(engine: 'action' | 'workflow'): ParamRow[] {
  return [
    ...(engine === 'workflow'
      ? [
          {
            key: 'targetAppId',
            type: 'number',
            required: false,
            default: '',
            desc: 'Nur für Anlagen aus gespeicherten Dateien (`source: "resource"`): die App, aus der sie stammen.',
          },
        ]
      : []),
    {
      key: 'sourceKey',
      type: 'string',
      required: true,
      default: '',
      desc: 'Pfad zur Rechnung in den Variablen, z. B. `rechnung.0.bt` (erste Zeile einer Abfrage, Spalte `bt`). JSON-Text wird gelesen.',
    },
    {
      key: 'format',
      type: '"xrechnung-cii" | "xrechnung-ubl" | "cii" | "zugferd" | "zugferd-xrechnung"',
      required: false,
      default: 'xrechnung-cii',
      desc: 'XRechnung für deutsche Empfänger und öffentliche Auftraggeber; `cii` = EN 16931 ohne die deutschen Zusatzregeln; `zugferd` = PDF/A-3 mit `factur-x.xml` (EN 16931), der Regelfall unter Unternehmen; `zugferd-xrechnung` = PDF/A-3 mit `xrechnung.xml` (deutsche Zusatzregeln). Die beiden ZUGFeRD-Formate brauchen `pdf`.',
    },
    {
      key: 'pdf',
      type: 'Objekt',
      required: false,
      default: '',
      desc:
        engine === 'action'
          ? 'Nur bei ZUGFeRD: der lesbare Teil, dieselben Quellen wie ein Anhang. Meist `{ "source": "artifact" }` = der Bericht aus `render_report` davor — er wird durch die Rechnung ersetzt. Auch `resource` oder `var` (Datei-Hülle).'
          : 'Nur bei ZUGFeRD: der lesbare Teil — meist `{ "source": "var", "sourceKey": "bericht" }` (Ergebnis von `render_report`) oder `resource` mit `targetAppId`.',
    },
    {
      key: 'validation',
      type: '"auto" | "required"',
      required: false,
      default: 'auto',
      desc: '`auto`: ohne Prüfdienst „nicht geprüft“; `required`: ohne Prüfdienst abbrechen.',
    },
    {
      key: 'allowRules',
      type: 'string[]',
      required: false,
      default: '',
      desc: 'Regeln, deren Verstoß hingenommen wird (Urteil `released`), z. B. `["BR-AE-02"]`. Nie `XSD`.',
    },
    {
      key: 'attachments',
      type: 'Objekt[]',
      required: false,
      default: '',
      desc:
        engine === 'action'
          ? 'Eingebettete Anlagen (z. B. Leistungsverzeichnis) — dieselben Quellen wie bei `send_email`: `artifact`, `resource`, `var`. Erlaubt: PDF, PNG, JPEG, CSV, XLSX, ODS.'
          : 'Eingebettete Anlagen — Quellen `var` und `resource` (mit `targetAppId`). Erlaubt: PDF, PNG, JPEG, CSV, XLSX, ODS.',
    },
    {
      key: 'filename',
      type: 'string',
      required: false,
      default: '',
      desc: 'Dateiname der Rechnung (token-aufgelöst); leer ⇒ `<BT-1>.xml`, bei ZUGFeRD `<BT-1>.pdf`.',
    },
    {
      key: 'resultKey',
      type: 'string',
      required: engine === 'workflow',
      default: '',
      desc: 'Erhält `{ status, format, invoiceNumber, totals, issues, file, reportFile?, checkedBy, scenario }`. `file`/`reportFile` sind Datei-Hüllen für `save_resource` und `send_email`.',
    },
  ];
}

const SQL_EXAMPLE =
  '```sql\n' +
  'SELECT json_build_object(\n' +
  "  'BT-1', r.nummer, 'BT-2', r.datum, 'BT-3', '380', 'BT-9', r.faellig,\n" +
  "  'BT-10', coalesce(k.leitweg_id, r.ihr_zeichen),\n" +
  "  'BT-27', 'Dachdeckerei Ziegler GmbH', 'BT-31', 'DE999999999',\n" +
  "  'BT-34', 'rechnung@ziegler.example', 'BT-35', 'Hüttenweg 7', 'BT-37', 'Hannover',\n" +
  "  'BT-38', '30159', 'BT-40', 'DE',\n" +
  "  'BT-41', 'Büro', 'BT-42', '+49 511 000000', 'BT-43', 'buero@ziegler.example',\n" +
  "  'BT-44', k.name, 'BT-48', k.ust_id, 'BT-49', k.email, 'BT-50', k.strasse,\n" +
  "  'BT-52', k.ort, 'BT-53', k.plz, 'BT-55', 'DE', 'BT-72', r.leistungsdatum,\n" +
  "  'BT-81', '58', 'BG-17', json_build_array(json_build_object('BT-84', 'DE02120300000000202051')),\n" +
  "  'BG-25', (SELECT json_agg(json_build_object(\n" +
  "     'BT-126', p.pos, 'BT-153', p.text, 'BT-129', p.menge, 'BT-130', p.einheit,\n" +
  "     'BT-146', p.preis, 'BT-151', 'S', 'BT-152', 19) ORDER BY p.pos)\n" +
  '   FROM position p WHERE p.rechnung_id = r.id)\n' +
  ') AS bt\n' +
  'FROM rechnung r JOIN kunde k ON k.id = r.kunde_id\n' +
  'WHERE r.id = ${params.id}\n' +
  '```';

export function eInvoiceExamples(engine: 'action' | 'workflow'): HelpExample[] {
  return engine === 'action'
    ? [
        {
          title: 'XRechnung aus einer Abfrage erzeugen, ablegen und versenden',
          body:
            'Erst die Daten (`query` mit `resultKey: "rechnung"`):\n\n' +
            SQL_EXAMPLE +
            '\n\nDann der Schritt — die Rechnung wird ein Download-Artefakt, `save_resource` legt sie danach ab, `send_email` hängt sie mit `source: "artifact"` an:\n\n```json\n{ "type": "e_invoice", "sourceKey": "rechnung.0.bt", "format": "xrechnung-cii", "resultKey": "erechnung" }\n```',
        },
        {
          title: 'ZUGFeRD: Rechnungsbericht mit eingebetteter XML',
          body: 'Erst den Bericht der Rechnung rendern (`render_report`), dann wird daraus die E-Rechnung — sie ersetzt den Bericht als Download:\n\n```json\n[\n  { "type": "render_report", "reportId": 12, "filename": "Rechnung.pdf" },\n  { "type": "e_invoice", "sourceKey": "rechnung.0.bt", "format": "zugferd", "pdf": { "source": "artifact" }, "resultKey": "erechnung" }\n]\n```',
        },
        {
          title: 'Schlussrechnung mit Leistungsverzeichnis',
          body: 'Abschläge als `BG-3` (`BT-25`, `BT-26`) und ihr Bruttobetrag als `BT-113`; das Leistungsverzeichnis aus `render_report` wird eingebettet:\n\n```json\n{ "type": "e_invoice", "sourceKey": "rechnung.0.bt", "attachments": [{ "source": "artifact", "filename": "Leistungsverzeichnis.pdf" }], "resultKey": "erechnung" }\n```',
        },
      ]
    : [
        {
          title: 'Rechnung erzeugen und ablegen',
          body: 'Nach einer `query` mit `resultKey: "rechnung"` (Abfrage wie in der Aktion):\n\n```json\n{ "type": "e_invoice", "sourceKey": "rechnung.0.bt", "resultKey": "erechnung" }\n```\n\nDanach `save_resource` mit `sourceKey: "erechnung.file"` (und für den Prüfbericht `erechnung.reportFile`).',
        },
        {
          title: 'ZUGFeRD aus dem Rechnungsbericht',
          body: '`render_report` mit `resultKey: "bericht"`, dann:\n\n```json\n{ "type": "e_invoice", "sourceKey": "rechnung.0.bt", "format": "zugferd", "pdf": { "source": "var", "sourceKey": "bericht" }, "resultKey": "erechnung" }\n```',
        },
      ];
}

export const E_INVOICE_DETAILS: HelpDetail[] = [
  {
    title: 'Alle Schlüssel des Vertrags',
    body:
      '**Kopf:** `BT-1` Nummer · `BT-2` Datum · `BT-3` Art · `BT-5` Währung (Vorgabe EUR) · `BT-7` Steuerdatum · `BT-9` fällig am · `BT-10` Käuferreferenz/Leitweg-ID · `BT-11` Projekt · `BT-12` Vertrag · `BT-13` Bestellung · `BT-20` Zahlungsbedingungen · `BG-1` Notizen `[{ BT-21?, BT-22 }]` · `BG-3` Vorrechnungen `[{ BT-25, BT-26? }]`.\n\n' +
      '**Verkäufer:** `BT-27` Name · `BT-28` Handelsname · `BT-29`/`BT-29-1` Kennung · `BT-30`/`BT-30-1` Registernummer · `BT-31` USt-IdNr. · `BT-32` Steuernummer · `BT-33` Rechtsform · `BT-34`/`BT-34-1` elektronische Adresse · `BT-35`, `BT-36`, `BT-162` Straße · `BT-37` Ort · `BT-38` PLZ · `BT-39` Region · `BT-40` Land · `BT-41`–`BT-43` Kontakt.\n\n' +
      '**Käufer:** `BT-44` Name · `BT-45` Handelsname · `BT-46`/`BT-46-1` Kennung · `BT-47`/`BT-47-1` Registernummer · `BT-48` USt-IdNr. · `BT-49`/`BT-49-1` elektronische Adresse · `BT-50`, `BT-51`, `BT-163` Straße · `BT-52` Ort · `BT-53` PLZ · `BT-54` Region · `BT-55` Land · `BT-56`–`BT-58` Kontakt.\n\n' +
      '**Lieferung:** `BT-70` Empfänger · `BT-72` Leistungsdatum · `BT-73`/`BT-74` Abrechnungszeitraum · `BT-75`–`BT-80` Lieferanschrift.\n\n' +
      '**Zahlung:** `BT-81` Art (58 Überweisung) · `BT-82` Text · `BT-83` Verwendungszweck · `BG-17` Konten `[{ BT-84 IBAN, BT-85?, BT-86? BIC }]` · `BT-113` bereits gezahlt.\n\n' +
      '**Nachlässe/Zuschläge:** `BG-20` `[{ BT-92 Betrag | BT-93 Grundlage + BT-94 Prozent, BT-95 Kategorie, BT-96 Satz, BT-97 Grund | BT-98 Code }]` · `BG-21` ebenso mit `BT-99`–`BT-105`.\n\n' +
      '**Steuerbefreiung:** `BG-23` `[{ BT-118 Kategorie, BT-119? Satz, BT-120 Grund, BT-121? Code }]` — nur Gründe, die Beträge rechnet der Schritt.\n\n' +
      '**Begleitdokumente:** `BG-24` `[{ BT-122 Kennung, BT-123? Beschreibung, BT-124? Adresse }]` (Dateien über `attachments`).\n\n' +
      '**Positionen `BG-25`:** `BT-126` Nr. · `BT-127` Notiz · `BT-129` Menge · `BT-130` Einheit (UN/ECE Rec 20: `H87` Stück, `HUR` Stunde, `MTK` m², `MTR` m, `LS` pauschal — gängige deutsche Schreibweisen wie „Std“, „m“, „m²“, „Stk“, „pauschal“ übersetzt der Schritt selbst und meldet es als Hinweis `MORFIRA-UNIT`) · `BT-132` Bestellposition · `BT-133` Kostenstelle · `BT-134`/`BT-135` Zeitraum · `BT-146` Nettopreis · `BT-148` Bruttopreis · `BT-149`/`BT-150` Preiseinheit · `BT-151` Kategorie · `BT-152` Satz · `BT-153` Bezeichnung · `BT-154` Beschreibung · `BT-155`/`BT-156` Artikelnummern · `BG-32` Eigenschaften `[{ BT-160, BT-161 }]`.\n\n' +
      'Beträge dürfen Zahl oder Zahl-Text sein (`numeric` aus PostgreSQL kommt als Text). Textfelder nehmen auch eine Zahl (etwa die Positionsnummer `BT-126` aus einer Ganzzahl-Spalte); eine PLZ mit führender Null gehört aber in eine Text-Spalte — als Zahl hat sie die Null schon verloren.',
  },
  {
    title: 'Meldungen lesen und beheben',
    body: 'Jede Meldung in `issues` trägt `rule`, `bt` (die betroffenen Schlüssel), `message` und `source` (`precheck`, `validator`, `generator`). Bricht der Schritt ab, steht dasselbe in der Fehlermeldung: `e_invoice: the invoice is incomplete — BR-DE-15 (BT-10): …`. Behoben wird in der Abfrage, die den Vertrag liefert — der Schlüssel aus `bt` ist der, der fehlt oder falsch ist.\n\n`CONTRACT` heißt: Das JSON passt nicht zum Vertrag (unbekannter Schlüssel, falscher Typ). `MORFIRA-UNIT` als Fehler heißt: Die Einheit ist weder ein UN/ECE-Code noch eine bekannte Schreibweise — in der Abfrage auf den Code abbilden. `LIBRARY` heißt: Die Bibliothek hat die Daten abgelehnt, obwohl die Vorprüfung durchging — erst das genannte Feld prüfen, dann melden. Hinweise (`level: "info"`) wie `MORFIRA-CII-BG3` beschreiben Umformungen des Schritts.\n\nBei ZUGFeRD: `MORFIRA-PDF-MISSING` (kein `pdf` angegeben), `PDFA-6.2.11.4.1` (Schrift nicht eingebettet — den Bericht mit `render_report` erzeugen), `MORFIRA-PDF-ENCRYPTED`, `MORFIRA-PDF-INVALID`. Diese vier lassen sich nicht freigeben. `MORFIRA-PDF-IGNORED` warnt, wenn `pdf` bei einem XML-Format steht.',
  },
  {
    title: 'Eine Rechnungs-App: festschreiben, aufbewahren, nachweisen',
    body:
      '**Eine ganze Rechnungs-App** beginnt am besten mit der Vorlage **„Rechnungen (Handwerk)“** aus der Galerie: Kunden mit Formatwunsch und Leitweg-ID, lückenlose Nummer, Festschreiben, Versenden, Storno und Rechnungseingang sind dort schon verdrahtet und lassen sich in der eigenen Kopie anpassen.\n\n' +
      '**Die Kette in einer bestehenden App:** `query` (Vertrag nach BT-Nummern) → bei Geschäftskunden `render_report` → `e_invoice` mit `format: "zugferd"` und `pdf: { "source": "artifact" }` (öffentliche Auftraggeber: `xrechnung-cii` mit Leitweg-ID in `BT-10`; Privatkunden: der Bericht allein) → `save_resource` mit `sourceKey: "<resultKey>.file"` und `retainYears: 8` → `send_email` mit `attachments: [{ "source": "artifact" }]` und `resultKey` → den Versandnachweis (`messageId`, `sentAt`, `to`) am Rechnungsdatensatz eintragen. Lehnt ein Kunde die Annahme ab, gilt die Pflicht als erfüllt, wenn der Versuch nachweisbar ist.\n\n' +
      '**Festschreiben:** Die Rechnungstabelle bekommt `lock` (Sperrfeld z. B. `status`, Werte ab „Festgeschrieben“, `editable` nur Versandnachweis und Zahldatum) und `retention: { years: 8 }`, die Positionen ebenso. Die Nummer ist das Schlüsselfeld mit `auto: { kind: "sequence", format: "R-{YYYY}-{0000}", reset: "yearly", gapless: true }`. Danach ändert kein Weg der Plattform die Rechnung mehr — korrigiert wird mit einer **Stornorechnung** (`BT-3` 384, `BG-3` mit der Nummer der ursprünglichen Rechnung), nie durch Bearbeiten. Beispieldaten nur als Entwurf: Eine festgeschriebene Zeile lässt sich bis zum Ende der Frist nicht löschen.\n\n' +
      '**Prüfen vor dem Festschreiben:** `e_invoice` prüft zuerst und bricht mit Befund ab. Wer festschreibt, ruft den Schritt darum vor dem Sperren auf — eine eigene „Prüfen“-Aktion, die man überspringen kann, wird übersprungen.\n\n' +
      'Das „Probleme“-Panel und `check_app` melden eine ZUGFeRD-Rechnung ohne Sichtteil oder ohne Bericht davor und eine Rechnung, die versendet, aber nicht mit Frist abgelegt wird.',
  },
  {
    title: 'Öffentliche Auftraggeber: XRechnung, Leitweg-ID, OZG-RE',
    body:
      '**Format:** `xrechnung-cii` (oder `xrechnung-ubl`), also reines XML. Die Portale der öffentlichen Hand nehmen kein PDF; die OZG-RE des Bundes lehnt auch ZUGFeRD als PDF ab. Die **Leitweg-ID** aus dem Auftrag gehört in `BT-10` (`99…` = Bund, `01…`–`16…` = ein Land oder eine Kommune).\n\n' +
      '**Prüfziffer:** Die letzten zwei Ziffern sichern die ganze ID. KoSIT verlangt nur, dass `BT-10` gesetzt ist — eine vertippte Leitweg-ID wäre eine gültige XRechnung und fiele erst beim Portal auf, nach dem Festschreiben. Der Schritt prüft sie darum selbst und warnt mit `MORFIRA-LEITWEG-ID`. Steht eine Leitweg-ID in einem PDF-Format, rät `MORFIRA-LEITWEG-FORMAT` zu `xrechnung-cii`.\n\n' +
      '**Einreichen beim Bund (OZG-RE):** einmal kostenlos registrieren und den Übertragungskanal freischalten. Per E-Mail geht die XRechnung an die Einreichungs-Adresse des eigenen Kontos — in der App als E-Mail des Kunden eintragen, dann versendet `send_email` wie bei jedem anderen Kunden. Oder die abgelegte Datei im Portal hochladen. Peppol nimmt die OZG-RE auch an, das braucht aber einen Peppol-Anbieter; die Plattform hat keinen eigenen Zugang. Länder und Kommunen betreiben eigene Rechnungseingänge — deren Vorgabe gilt.\n\n' +
      '**Bruttopreise:** Die Norm rechnet netto (`BT-146` Nettopreis, `BT-148` ist der Preis vor Rabatt, nicht inklusive Steuer). Wer brutto kalkuliert, rechnet in der Abfrage auf netto um.',
  },
];

export const E_INVOICE_RELATED = [
  'save_resource – Rechnung und Prüfbericht ablegen',
  'send_email – Rechnung versenden',
  'render_report – PDF der Rechnung (Sichtteil für ZUGFeRD, Leistungsverzeichnis)',
];

// ── e_invoice_read (ADR 0319) ─────────────────────────────────────────────────

export const E_INVOICE_READ_SUMMARY =
  'Liest eine eingehende E-Rechnung — XRechnung/EN 16931 als XML (CII oder UBL) oder ein PDF mit eingebetteter Rechnung (ZUGFeRD/Factur-X) — nach BT-Nummern, prüft sie beim Prüfdienst und erzeugt auf Wunsch eine lesbare Ansicht.';

export const E_INVOICE_READ_OVERVIEW =
  '**Vor OCR und Vision:** Eine E-Rechnung ist schon strukturiert — sie zu raten wäre schlechter als sie zu lesen. Der Schritt erkennt selbst, was vorliegt: reine XML, ein PDF mit `factur-x.xml`/`xrechnung.xml`/`zugferd-invoice.xml` oder **keine** E-Rechnung. Im letzten Fall bricht er nicht ab, sondern liefert `kind: "none"` mit Grund — dahinter folgt `ai_vision_extract` (Bedingung auf `${vars.eingang.kind}`).\n\n' +
  '**Die Angaben** stehen unter `invoice` mit denselben BT-Schlüsseln wie beim Erzeugen (`BT-1` Nummer, `BT-27` Verkäufer, `BG-25` Positionen), dazu was nur eine fremde Rechnung trägt: Summen (`BT-106` … `BT-115`), die volle Steueraufschlüsselung (`BG-23`), Nachlässe je Position (`BG-27`/`BG-28`). Beträge sind Zahlen. Das Wichtigste steht zusätzlich vorn: `invoiceNumber`, `seller`, `payable`, `currency`, `dueDate`.\n\n' +
  '**Gelesen wird, was die Rechnung sagt** — Summen werden nicht neu gerechnet. Passen sie nicht zu den Positionen, steht eine Warnung mit der Regel des Prüfers in `issues` (`BR-CO-10/13/14/15/16`). Elemente, die die Norm nicht kennt (Erweiterungen, Factur-X EXTENDED), stehen mit Pfad in `unread` — nichts verschwindet still.\n\n' +
  '**Das Urteil** (`status`): `valid` (Prüfdienst nimmt an), `invalid` (lehnt ab — **kein Abbruch**: wer eine Rechnung zurückweist, braucht ihren Inhalt) oder `not_checked`. `validation: "off"` fragt keinen Prüfdienst, `"required"` bricht ohne ihn ab.\n\n' +
  '**Das Original** bleibt unverändert. `sha256` ist seine Prüfsumme; stammt die Datei aus einer gespeicherten Ressource, vergleicht der Schritt sie mit der beim Ablegen gespeicherten (Fehler-Hinweis `MORFIRA-READ-CHECKSUM`, wenn sie abweicht).';

export const E_INVOICE_READ_CONSTRAINTS = [
  'Gelesen werden UBL 2.1 (Invoice, CreditNote) und CII D16B nach EN 16931, also XRechnung und Factur-X/ZUGFeRD 2.x. ZUGFeRD 1.0 erkennt der Schritt und meldet es als `none`.',
  'Fremde XML mit DOCTYPE oder Entitäten wird nicht gelesen (`none`) — eine E-Rechnung braucht beides nie.',
  'Eingebettete Anlagen (`BT-125`) stehen nicht in `invoice`, sondern als Datei-Hüllen in `attachments` — `save_resource` mit `sourceKey: "eingang.attachments.0"` legt eine ab.',
  'Die Ansicht (`render: true`) setzt jeden Wert der Rechnung als Text; Platzhalter wie `${…}` aus einer fremden Rechnung werden nie ausgewertet.',
];

export function eInvoiceReadParams(engine: 'action' | 'workflow'): ParamRow[] {
  return [
    ...(engine === 'workflow'
      ? [
          {
            key: 'targetAppId',
            type: 'number',
            required: false,
            default: '',
            desc: 'Die App, aus der die gespeicherte Datei stammt (bei `file.source: "resource"`, dem Regelfall nach einem Eingangskanal).',
          },
        ]
      : []),
    {
      key: 'file',
      type: 'Objekt',
      required: true,
      default: '',
      desc:
        engine === 'action'
          ? 'Die eingehende Rechnung, dieselben Quellen wie ein Anhang: `{ "source": "resource", "resourceId": "${params.datei}" }`, `{ "source": "var", "sourceKey": "datei" }` (Datei-Hülle) oder `{ "source": "artifact" }`.'
          : 'Die eingehende Rechnung: `{ "source": "resource", "resourceId": "${vars.resourceId}" }` (mit `targetAppId`) oder `{ "source": "var", "sourceKey": "datei" }`.',
    },
    {
      key: 'validation',
      type: '"auto" | "required" | "off"',
      required: false,
      default: 'auto',
      desc: '`auto`: prüfen, wenn ein Prüfdienst da ist; `required`: ohne Prüfdienst abbrechen; `off`: nicht prüfen.',
    },
    {
      key: 'render',
      type: 'boolean',
      required: false,
      default: 'false',
      desc:
        engine === 'action'
          ? 'Lesbare Ansicht als PDF — wird ein Download des Laufs (wie ein Bericht).'
          : 'Lesbare Ansicht als PDF unter `resultKey.view` (Datei-Hülle für `save_resource`/`send_email`).',
    },
    {
      key: 'resultKey',
      type: 'string',
      required: engine === 'workflow',
      default: '',
      desc: 'Erhält `{ kind, invoiceNumber, seller, payable, currency, dueDate, status, invoice, attachments, issues, unread, sha256, … }`; bei keiner E-Rechnung `{ kind: "none", reason, sha256 }`.',
    },
  ];
}

export function eInvoiceReadExamples(engine: 'action' | 'workflow'): HelpExample[] {
  return engine === 'action'
    ? [
        {
          title: 'Hochgeladene Rechnung lesen und als Ansicht anbieten',
          body: '```json\n{ "type": "e_invoice_read", "file": { "source": "resource", "resourceId": "${params.datei}" }, "render": true, "resultKey": "eingang" }\n```\n\nDanach z. B. `upsert_record` in die Eingangsrechnungen mit `${vars.eingang.invoiceNumber}`, `${vars.eingang.seller}`, `${vars.eingang.payable}`.',
        },
      ]
    : [
        {
          title: 'Rechnungseingang per Mail: erst lesen, sonst OCR',
          body: 'Workflow auf `resource:uploaded` (Eingangskanal), erster Schritt:\n\n```json\n{ "type": "e_invoice_read", "targetAppId": 3, "file": { "source": "resource", "resourceId": "${vars.resourceId}" }, "resultKey": "eingang" }\n```\n\nDann eine Bedingung auf `${vars.eingang.kind}` — bei `e-invoice` die Angaben übernehmen, bei `none` weiter mit `ai_vision_extract`.',
        },
      ];
}

export const E_INVOICE_READ_DETAILS: HelpDetail[] = [
  {
    title: 'Zusätzliche Schlüssel einer gelesenen Rechnung',
    body:
      '**Summen (BG-22):** `BT-106` Positionen · `BT-107` Nachlässe · `BT-108` Zuschläge · `BT-109` netto · `BT-110` Steuer · `BT-111` Steuer in Steuerwährung · `BT-112` brutto · `BT-113` gezahlt · `BT-114` Rundung · `BT-115` Zahlbetrag.\n\n' +
      '**Steuer (BG-23):** `[{ BT-116 Basis, BT-117 Betrag, BT-118 Kategorie, BT-119 Satz, BT-120/121 Befreiungsgrund }]`. Kategorien neben S/Z/E/AE: `K` innergemeinschaftlich, `G` Ausfuhr, `O` nicht steuerbar, `L`/`M` Kanaren/Ceuta.\n\n' +
      '**Je Position:** `BT-131` Nettobetrag · `BT-147` Preisnachlass · `BG-27`/`BG-28` Nachlässe/Zuschläge · `BT-157` Artikelkennung · `BT-158` Klassifikation · `BT-159` Herkunftsland · `BT-128` Objektkennung.\n\n' +
      '**Weitere:** `BT-6` Steuerwährung · `BT-7`/`BT-8` Steuerdatum · `BT-14`–`BT-18` Bezüge (Auftrag, Lieferschein, Ausschreibung, Objekt) · `BT-19` Buchungsreferenz · `BG-10` Zahlungsempfänger (`BT-59`–`BT-61`) · `BG-11` Steuervertreter (`BT-62`–`BT-69`) · Karte (`BT-87`/`BT-88`) · Lastschrift (`BT-89`–`BT-91`).\n\n' +
      'Darf ein BT mehrfach vorkommen, im Vertrag aber nur einfach (Verkäuferkennung `BT-29`, Klassifikation `BT-158`), steht der erste Wert unter dem Schlüssel und jeder weitere in `BT-29*` als Liste.',
  },
  {
    title: 'Meldungen beim Lesen',
    body: '`BR-CO-*` (Warnung): Summen passen nicht zu den Positionen. `MORFIRA-READ-UNREAD` (Hinweis): Elemente außerhalb der Norm, siehe `unread`. `MORFIRA-READ-CHECKSUM` (Fehler): Die gespeicherte Datei hat sich seit dem Ablegen verändert. `MORFIRA-NO-SCENARIO` (Warnung): Für diese Spezifikation (`BT-24`) hat der Prüfdienst keine Regeln. Dazu die Meldungen des Prüfdienstes mit ihren Regelnummern.',
  },
];

export const E_INVOICE_READ_RELATED = [
  'ai_vision_extract – wenn es keine E-Rechnung ist',
  'save_resource – Ansicht, Anlagen oder Prüfbericht ablegen',
  'e_invoice – E-Rechnung erzeugen',
];
