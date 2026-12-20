import type { HelpSpec } from './render.js';

/**
 * Help content for the report blocks (report editor). Parameters from the Zod schemas in
 * packages/zod-schemas/src/report.ts (discriminated union reportBlockSchema). Values are
 * `${token}`-capable; tables/charts bind data via `dataSource` or `sourceKey`.
 */
export const REPORT_BLOCK_SPECS: Record<string, HelpSpec> = {
  heading: {
    label: 'Überschrift',
    summary: 'Eine Abschnitts-Überschrift in drei Größenstufen.',
    overview:
      'Strukturiert den Bericht in Abschnitte. `content` ist token-fähig (z. B. `${vars.titel}`) und kann ein `$i18n`-Locale-Objekt sein. `level` bestimmt die Größe (1 = größte).',
    params: [
      {
        key: 'content',
        type: 'Text/Token',
        required: false,
        default: '',
        desc: 'Überschriftstext (token-fähig, mehrsprachig via $i18n).',
      },
      {
        key: 'level',
        type: 'Zahl',
        required: false,
        default: '1',
        desc: '1, 2 oder 3 — Größenstufe.',
      },
      {
        key: 'align',
        type: 'Auswahl',
        required: false,
        default: 'left',
        desc: '`left` · `center` · `right`.',
      },
      {
        key: 'color',
        type: 'Farbe',
        required: false,
        default: '#111827',
        desc: 'Textfarbe (Hex).',
      },
    ],
    examples: [
      {
        title: 'Rechnungs-Titel',
        body: 'Ein Bericht beginnt mit einer großen Überschrift:\n\n```json\n{ "id": "b1", "type": "heading", "content": "Rechnung ${vars.rechnungsnummer}", "level": 1, "align": "center" }\n```',
      },
    ],
    tips: [
      'Für Lauftexte besser den `text`-Block nutzen — `heading` ist nur für kurze Titel gedacht.',
    ],
    related: [
      'text – Fließtext unter einer Überschrift',
      'divider – Trennlinie zur optischen Gliederung',
    ],
  },

  text: {
    label: 'Text',
    summary: 'Ein Fließtext-Absatz mit Schrift- und Ausrichtungsoptionen.',
    overview:
      'Der Standard-Textblock für Absätze. `content` ist token-fähig und mehrsprachig (`$i18n`). Über `fontSize`, `bold`, `italic`, `align` und `color` wird die Darstellung gesteuert.',
    params: [
      {
        key: 'content',
        type: 'Text/Token',
        required: false,
        default: '',
        desc: 'Absatztext (token-fähig, mehrsprachig).',
      },
      {
        key: 'fontSize',
        type: 'Zahl',
        required: false,
        default: '11',
        desc: 'Schriftgröße in pt (6–72).',
      },
      { key: 'bold', type: 'Ja/Nein', required: false, default: 'false', desc: 'Fettdruck.' },
      { key: 'italic', type: 'Ja/Nein', required: false, default: 'false', desc: 'Kursiv.' },
      {
        key: 'align',
        type: 'Auswahl',
        required: false,
        default: 'left',
        desc: '`left` · `center` · `right`.',
      },
      {
        key: 'color',
        type: 'Farbe',
        required: false,
        default: '#111827',
        desc: 'Textfarbe (Hex).',
      },
    ],
    examples: [
      {
        title: 'Anschreiben mit Token',
        body: '```json\n{ "id": "b1", "type": "text", "content": "Sehr geehrte/r ${vars.kunde},\\nanbei Ihre Rechnung.", "fontSize": 11 }\n```',
      },
    ],
    tips: [
      'Zeilenumbrüche im Text werden übernommen.',
      'Für Listen den `list`-Block verwenden, für Feldpaare den `keyValue`-Block.',
    ],
    related: [
      'heading – Überschrift',
      'keyValue – Feld-Wert-Paare',
      'callout – hervorgehobener Kasten',
    ],
  },

  keyValue: {
    label: 'Feld-Wert-Paare',
    summary: 'Eine zweispaltige Liste aus Beschriftung und Wert (Dokumentenkopf).',
    overview:
      'Ideal für Dokumentenköpfe wie „Kunde: …, Rechnungsnr.: …". `rows` ist eine Liste aus `{ label, value }`; die Werte sind token-fähig. `labelWidth` steuert die Breite der Label-Spalte.',
    params: [
      {
        key: 'rows',
        type: 'Liste',
        required: false,
        default: '[]',
        desc: 'Paare `{ label, value }`; `value` ist token-fähig.',
      },
      {
        key: 'labelWidth',
        type: 'Zahl',
        required: false,
        default: '120',
        desc: 'Breite der Label-Spalte in pt (40–400).',
      },
      {
        key: 'fontSize',
        type: 'Zahl',
        required: false,
        default: '10',
        desc: 'Schriftgröße (6–24).',
      },
      { key: 'color', type: 'Farbe', required: false, default: '#111827', desc: 'Textfarbe.' },
    ],
    examples: [
      {
        title: 'Rechnungskopf',
        body: '```json\n{\n  "id": "b1",\n  "type": "keyValue",\n  "rows": [\n    { "label": "Kunde", "value": "${vars.kunde}" },\n    { "label": "Rechnungsnr.", "value": "${vars.rechnungsnummer}" },\n    { "label": "Datum", "value": "${sys.TODAY}" }\n  ],\n  "labelWidth": 110\n}\n```',
      },
    ],
    tips: [
      'Für tabellarische Datensätze (mehrere Zeilen aus einer Abfrage) den `table`-Block nutzen.',
    ],
    related: ['table – datengetriebene Tabelle', 'text – Fließtext'],
  },

  list: {
    label: 'Aufzählung',
    summary: 'Eine gepunktete oder nummerierte Liste.',
    overview:
      'Stellt `items` als Bullet- oder nummerierte Liste dar. Jeder Eintrag ist token-fähig und mehrsprachig. `ordered` schaltet zwischen Punkten und Nummern um.',
    params: [
      {
        key: 'items',
        type: 'Liste',
        required: false,
        default: '[]',
        desc: 'Einträge (token-fähig, mehrsprachig).',
      },
      {
        key: 'ordered',
        type: 'Ja/Nein',
        required: false,
        default: 'false',
        desc: 'true = nummeriert, false = gepunktet.',
      },
      {
        key: 'fontSize',
        type: 'Zahl',
        required: false,
        default: '11',
        desc: 'Schriftgröße (6–24).',
      },
      { key: 'color', type: 'Farbe', required: false, default: '#111827', desc: 'Textfarbe.' },
    ],
    examples: [
      {
        title: 'Leistungsumfang',
        body: '```json\n{ "id": "b1", "type": "list", "ordered": true, "items": ["Beratung", "Umsetzung", "Schulung"] }\n```',
      },
    ],
    related: ['text – Fließtext', 'keyValue – Feld-Wert-Paare'],
  },

  table: {
    label: 'Tabelle',
    summary: 'Eine datengetriebene Tabelle aus einer Datenquelle oder aus Action-Variablen.',
    overview:
      'Der zentrale Datenblock. Die Zeilen kommen entweder aus einer eigenen `dataSource` (SQL/Connector, beim Rendern read-only aufgelöst) oder aus `${vars.<sourceKey>}` (von einer Aktion übergeben). `columns` legt Reihenfolge, Header, Breite, Ausrichtung, Zellformat und optionale Summen fest.',
    params: [
      {
        key: 'dataSource',
        type: 'Objekt',
        required: false,
        default: '',
        desc: 'Eigene Datenquelle (SQL/Connector). Alternativ `sourceKey`.',
      },
      {
        key: 'sourceKey',
        type: 'Text',
        required: false,
        default: '',
        desc: 'Variablen-Schlüssel mit Zeilen-Array (aus Action-`vars`).',
      },
      {
        key: 'columns',
        type: 'Liste',
        required: false,
        default: '[]',
        desc: 'Spalten `{ field, header, width?, align, format, summary }`.',
      },
      {
        key: 'columns[].format',
        type: 'Auswahl',
        required: false,
        default: 'text',
        desc: '`text` · `number` · `currency` · `date`.',
      },
      {
        key: 'columns[].summary',
        type: 'Auswahl',
        required: false,
        default: 'none',
        desc: '`none` · `sum` · `avg` · `count` (Summenzeile).',
      },
      {
        key: 'fontSize',
        type: 'Zahl',
        required: false,
        default: '9',
        desc: 'Schriftgröße (5–24).',
      },
      {
        key: 'striped',
        type: 'Ja/Nein',
        required: false,
        default: 'true',
        desc: 'Abwechselnde Zeilenfarbe.',
      },
      {
        key: 'showSummary',
        type: 'Ja/Nein',
        required: false,
        default: 'false',
        desc: 'Summenzeile am Tabellenende anzeigen.',
      },
    ],
    examples: [
      {
        title: 'Positionen aus Action-Variable',
        body: 'Eine Aktion legt die Positionen unter `vars.positionen` ab; die Tabelle zeigt sie mit Summenzeile:\n\n```json\n{\n  "id": "b1",\n  "type": "table",\n  "sourceKey": "positionen",\n  "showSummary": true,\n  "columns": [\n    { "field": "bezeichnung", "header": "Position" },\n    { "field": "menge", "header": "Menge", "align": "right", "format": "number" },\n    { "field": "betrag", "header": "Betrag", "align": "right", "format": "currency", "summary": "sum" }\n  ]\n}\n```',
      },
    ],
    tips: [
      'Nur `dataSource` ODER `sourceKey` setzen — `sourceKey` ist der Weg, wenn die Daten aus dem auslösenden Aktions-Lauf stammen.',
      '`format: "currency"`/`"date"` formatiert nur die Anzeige; der Rohwert bleibt für Summen erhalten.',
    ],
    related: ['chart – dieselben Daten als Diagramm', 'kpi – einzelne Kennzahl'],
  },

  chart: {
    label: 'Diagramm',
    summary: 'Ein Balken-, Linien- oder Tortendiagramm (als SVG gerendert).',
    overview:
      'Visualisiert Reihen aus `dataSource`/`sourceKey`. Je Datenzeile werden `labelField` (Beschriftung) und `valueField` (Wert) gelesen. `chartType` wählt die Darstellung.',
    params: [
      {
        key: 'chartType',
        type: 'Auswahl',
        required: false,
        default: 'bar',
        desc: '`bar` · `line` · `pie`.',
      },
      {
        key: 'dataSource',
        type: 'Objekt',
        required: false,
        default: '',
        desc: 'Eigene Datenquelle. Alternativ `sourceKey`.',
      },
      {
        key: 'sourceKey',
        type: 'Text',
        required: false,
        default: '',
        desc: 'Variablen-Schlüssel mit Zeilen-Array.',
      },
      {
        key: 'labelField',
        type: 'Text',
        required: false,
        default: 'label',
        desc: 'Spalte für die Beschriftung je Reihe.',
      },
      {
        key: 'valueField',
        type: 'Text',
        required: false,
        default: 'value',
        desc: 'Spalte für den numerischen Wert.',
      },
      {
        key: 'color',
        type: 'Farbe',
        required: false,
        default: '#2563eb',
        desc: 'Primärfarbe der Reihen.',
      },
      {
        key: 'height',
        type: 'Zahl',
        required: false,
        default: '180',
        desc: 'Höhe in pt (60–500).',
      },
      {
        key: 'title',
        type: 'Text/Token',
        required: false,
        default: '',
        desc: 'Diagrammtitel (token-fähig).',
      },
    ],
    examples: [
      {
        title: 'Umsatz pro Monat',
        body: '```json\n{ "id": "b1", "type": "chart", "chartType": "bar", "sourceKey": "umsatzReihe", "labelField": "monat", "valueField": "umsatz", "title": "Umsatz 2026" }\n```',
      },
    ],
    related: ['table – dieselben Daten als Tabelle'],
  },

  kpi: {
    label: 'Kennzahl',
    summary: 'Eine einzelne, hervorgehobene Kennzahl mit Beschriftung.',
    overview:
      'Zeigt einen großen Wert mit Label — etwa eine Gesamtsumme oder einen Status. `value` ist ein token-fähiger String (z. B. `${vars.gesamt}`).',
    params: [
      {
        key: 'label',
        type: 'Text/Token',
        required: false,
        default: '',
        desc: 'Beschriftung (token-fähig, mehrsprachig).',
      },
      {
        key: 'value',
        type: 'Text/Token',
        required: false,
        default: '',
        desc: 'Anzuzeigender Wert (token-fähig).',
      },
      {
        key: 'color',
        type: 'Farbe',
        required: false,
        default: '#2563eb',
        desc: 'Akzentfarbe des Werts.',
      },
    ],
    examples: [
      {
        title: 'Rechnungssumme',
        body: '```json\n{ "id": "b1", "type": "kpi", "label": "Gesamtbetrag", "value": "${vars.gesamt} €" }\n```',
      },
    ],
    related: ['callout – hervorgehobener Kasten', 'table – Summenzeile in der Tabelle'],
  },

  image: {
    label: 'Bild',
    summary:
      'Ein Bild (Logo, Grafik) als PNG oder JPEG — aus einer URL, einer eigenen Ressource oder einer Data-URL.',
    overview:
      'Bettet ein Bild ein — typisch ein Firmenlogo im Kopf. `src` ist eine öffentliche http(s)-URL, die Adresse einer eigenen Ressource der App (`/api/resources/…`) oder eine Data-URL (token-fähig). Der Server lädt das Bild vor dem Rendern selbst und druckt nur PNG und JPEG. Ohne `width`/`height` wird die Originalgröße verwendet.',
    params: [
      {
        key: 'src',
        type: 'Text/Token',
        required: false,
        default: '',
        desc: 'Öffentliche Bild-URL, eigene Ressource (`/api/resources/…`) oder Data-URL — PNG/JPEG (token-fähig).',
      },
      {
        key: 'width',
        type: 'Zahl',
        required: false,
        default: '',
        desc: 'Breite in pt (optional).',
      },
      { key: 'height', type: 'Zahl', required: false, default: '', desc: 'Höhe in pt (optional).' },
      {
        key: 'align',
        type: 'Auswahl',
        required: false,
        default: 'left',
        desc: '`left` · `center` · `right`.',
      },
    ],
    examples: [
      {
        title: 'Logo im Kopf',
        body: '```json\n{ "id": "b1", "type": "image", "src": "${app.LOGO_URL}", "width": 140, "align": "right" }\n```',
      },
    ],
    tips: [
      'Sehr große Bilder per `width`/`height` begrenzen, sonst sprengen sie das Seitenlayout.',
      'Ein Bild, das nicht geladen werden darf oder kann (lokaler Pfad, interne Adresse, SVG, nicht erreichbar), erscheint als Platzhalter „Bild nicht verfügbar“; der genaue Grund steht im Server-Protokoll.',
      'Ein Bild aus dem Intranet als Ressource der App hochladen, statt es über seine interne Adresse einzubinden — interne Adressen holt der Server ab Werk nicht.',
    ],
    related: ['watermark – diagonales Wasserzeichen', 'qrcode – QR-Code'],
  },

  qrcode: {
    label: 'QR-Code',
    summary: 'Ein QR-Code aus einem (token-fähigen) Wert.',
    overview:
      'Erzeugt einen QR-Code aus `value` — z. B. eine Zahlungs-URL oder Belegnummer. Die Matrix wird direkt als Vektor gezeichnet (kein externes Bild).',
    params: [
      {
        key: 'value',
        type: 'Text/Token',
        required: false,
        default: '',
        desc: 'Zu kodierender Inhalt (token-fähig).',
      },
      {
        key: 'size',
        type: 'Zahl',
        required: false,
        default: '120',
        desc: 'Kantenlänge in pt (40–400).',
      },
      {
        key: 'align',
        type: 'Auswahl',
        required: false,
        default: 'left',
        desc: '`left` · `center` · `right`.',
      },
      { key: 'color', type: 'Farbe', required: false, default: '#000000', desc: 'Modulfarbe.' },
    ],
    examples: [
      {
        title: 'Zahlungslink',
        body: '```json\n{ "id": "b1", "type": "qrcode", "value": "https://pay.example/${vars.rechnungsnummer}", "size": 100 }\n```',
      },
    ],
    related: ['image – Bild', 'keyValue – Feldpaare daneben'],
  },

  callout: {
    label: 'Hinweis-Kasten',
    summary: 'Ein farbig hinterlegter Hinweis- oder Summen-Kasten.',
    overview:
      'Hebt eine Information optisch hervor (z. B. Zahlungshinweis, Gesamtsumme). `title` und `content` sind token-fähig; `background`, `borderColor` und `color` bestimmen die Farbgebung.',
    params: [
      {
        key: 'title',
        type: 'Text/Token',
        required: false,
        default: '',
        desc: 'Kasten-Titel (token-fähig).',
      },
      {
        key: 'content',
        type: 'Text/Token',
        required: false,
        default: '',
        desc: 'Kasten-Inhalt (token-fähig).',
      },
      {
        key: 'background',
        type: 'Farbe',
        required: false,
        default: '#eff6ff',
        desc: 'Hintergrundfarbe.',
      },
      {
        key: 'borderColor',
        type: 'Farbe',
        required: false,
        default: '#3b82f6',
        desc: 'Rahmenfarbe.',
      },
      { key: 'color', type: 'Farbe', required: false, default: '#1e3a8a', desc: 'Textfarbe.' },
      {
        key: 'fontSize',
        type: 'Zahl',
        required: false,
        default: '10',
        desc: 'Schriftgröße (6–24).',
      },
    ],
    examples: [
      {
        title: 'Zahlungshinweis',
        body: '```json\n{ "id": "b1", "type": "callout", "title": "Zahlungsziel", "content": "Bitte bis ${vars.faellig_am} überweisen." }\n```',
      },
    ],
    related: ['kpi – einzelne Kennzahl', 'text – Fließtext'],
  },

  divider: {
    label: 'Trennlinie',
    summary: 'Eine horizontale Trennlinie zur optischen Gliederung.',
    overview:
      'Zieht eine dünne horizontale Linie über die volle Breite. Nur die Farbe ist konfigurierbar.',
    params: [
      { key: 'color', type: 'Farbe', required: false, default: '#d1d5db', desc: 'Linienfarbe.' },
    ],
    examples: [
      {
        title: 'Abschnittstrennung',
        body: '```json\n{ "id": "b1", "type": "divider", "color": "#e5e7eb" }\n```',
      },
    ],
    related: ['spacer – vertikaler Abstand', 'heading – Überschrift'],
  },

  spacer: {
    label: 'Abstand',
    summary: 'Ein vertikaler Leerraum fester Höhe.',
    overview:
      'Fügt vertikalen Abstand zwischen Blöcken ein, ohne Inhalt. `height` steuert die Höhe.',
    params: [
      { key: 'height', type: 'Zahl', required: false, default: '16', desc: 'Höhe in pt (0–400).' },
    ],
    examples: [
      {
        title: 'Lücke vor der Unterschrift',
        body: '```json\n{ "id": "b1", "type": "spacer", "height": 48 }\n```',
      },
    ],
    related: ['divider – Trennlinie', 'pageBreak – Seitenumbruch'],
  },

  signature: {
    label: 'Unterschriftslinie',
    summary: 'Eine Unterschriftslinie mit Beschriftung (Verträge/Formulare).',
    overview:
      'Zeichnet eine Linie zum Unterschreiben mit darunterliegendem Label. `width` steuert die Linienlänge, `align` die Position.',
    params: [
      {
        key: 'label',
        type: 'Text/Token',
        required: false,
        default: '',
        desc: 'Beschriftung unter der Linie (token-fähig).',
      },
      {
        key: 'align',
        type: 'Auswahl',
        required: false,
        default: 'left',
        desc: '`left` · `center` · `right`.',
      },
      {
        key: 'width',
        type: 'Zahl',
        required: false,
        default: '220',
        desc: 'Linienlänge in pt (80–500).',
      },
    ],
    examples: [
      {
        title: 'Unterschriftsfeld',
        body: '```json\n{ "id": "b1", "type": "signature", "label": "Ort, Datum, Unterschrift", "width": 260 }\n```',
      },
    ],
    related: ['spacer – Abstand davor', 'columns – zwei Unterschriften nebeneinander'],
  },

  columns: {
    label: 'Spalten-Layout',
    summary: 'Ein mehrspaltiges Layout — je Spalte eine Liste von Blöcken nebeneinander.',
    overview:
      'Ordnet Blöcke nebeneinander an (z. B. zwei Unterschriften, Logo neben Adresse). `columns` ist eine Liste von Spalten, jede Spalte eine Liste von Leaf-Blöcken. Verschachtelte Spalten sind bewusst nicht möglich.',
    params: [
      {
        key: 'columns',
        type: 'Liste<Liste>',
        required: false,
        default: '[]',
        desc: 'Je Spalte eine geordnete Liste von Blöcken (kein `columns`-Block darin).',
      },
      {
        key: 'gap',
        type: 'Zahl',
        required: false,
        default: '12',
        desc: 'Spaltenabstand in pt (0–48).',
      },
    ],
    examples: [
      {
        title: 'Zwei Unterschriften',
        body: '```json\n{\n  "id": "b1",\n  "type": "columns",\n  "columns": [\n    [ { "id": "b2", "type": "signature", "label": "Auftraggeber" } ],\n    [ { "id": "b3", "type": "signature", "label": "Auftragnehmer" } ]\n  ]\n}\n```',
      },
    ],
    tips: ['In Spalten sind nur Leaf-Blöcke erlaubt — kein weiterer `columns`-Block.'],
    related: ['signature – Unterschriftslinie', 'keyValue – Feldpaare'],
  },

  watermark: {
    label: 'Wasserzeichen',
    summary: 'Ein diagonales Wasserzeichen über die ganze Seite (z. B. „ENTWURF").',
    overview:
      'Legt einen großen, diagonalen Text fixiert über die Seite. Typisch für „ENTWURF"/„KOPIE". `rotate` steuert den Winkel.',
    params: [
      {
        key: 'text',
        type: 'Text/Token',
        required: false,
        default: 'ENTWURF',
        desc: 'Wasserzeichen-Text (token-fähig).',
      },
      {
        key: 'color',
        type: 'Farbe',
        required: false,
        default: '#e5e7eb',
        desc: 'Farbe (meist hellgrau).',
      },
      {
        key: 'fontSize',
        type: 'Zahl',
        required: false,
        default: '72',
        desc: 'Schriftgröße (20–200).',
      },
      {
        key: 'rotate',
        type: 'Zahl',
        required: false,
        default: '-45',
        desc: 'Drehwinkel in Grad (−90 bis 90).',
      },
    ],
    examples: [
      {
        title: 'Entwurfs-Stempel',
        body: '```json\n{ "id": "b1", "type": "watermark", "text": "ENTWURF", "rotate": -45 }\n```',
      },
    ],
    tips: ['Helle Farbe wählen, damit der Inhalt darunter lesbar bleibt.'],
    related: ['image – Logo/Grafik'],
  },

  pageBreak: {
    label: 'Seitenumbruch',
    summary: 'Erzwingt an dieser Stelle einen Wechsel auf eine neue Seite.',
    overview:
      'Ein reiner Marker ohne Optionen — alle folgenden Blöcke beginnen auf einer neuen Seite.',
    params: [],
    examples: [
      {
        title: 'Anhang auf neuer Seite',
        body: 'Vor dem Anhang-Abschnitt:\n\n```json\n{ "id": "b1", "type": "pageBreak" }\n```',
      },
    ],
    related: ['spacer – Abstand statt Umbruch'],
  },
};
