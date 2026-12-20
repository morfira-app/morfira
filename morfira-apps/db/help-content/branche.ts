import type { HelpSpec } from './render.js';

/**
 * Industry guides (category `branche`, demo finding U17, ADR 0398): the interpretive knowledge of an
 * industry — what a technical term means and what follows from it for the data model. In the demo runs
 * exactly that was missing: for the village shop the assistant built an “expiry date” (Ablaufdatum) without the distinction
 * between best-before and use-by date, allergens as free text and an HACCP log
 * that could be overwritten. With generated apps this knowledge stays with the provider — here
 * it lives, for humans, build assistant (`get_config_help` with `branche.<thema>`, `search_help`), MCP
 * and skill export (ADR 0060).
 *
 * Conventions like the design guides (`guide: true`, illustrative ```jsonc excerpts). Legal
 * information is orientation for building, not legal advice — every guide says so itself.
 */

const KEINE_BERATUNG =
  'Die Angaben sind Orientierung für den Aufbau einer App, keine Rechts- oder Steuerberatung. Was im einzelnen Betrieb gilt, klärt die Nutzerin mit ihrer Kammer, Lebensmittelüberwachung oder Steuerberatung.';

export const BRANCHE_SPECS: Record<string, HelpSpec> = {
  lebensmittel: {
    label: 'Lebensmittel-Einzelhandel',
    guide: true,
    summary:
      'Dorfladen, Hofladen, Bäckerei-Theke: Mindesthaltbarkeits- vs. Verbrauchsdatum, die 14 Hauptallergene, HACCP-Protokolle, die man nicht überschreibt, und Bestellen in Gebinden.',
    overview:
      'Vier Begriffe tragen fast jede App für den Lebensmittelhandel. Wer sie verwechselt, baut eine ' +
      'App, die im Alltag falsch rechnet oder im Ernstfall nichts belegt.\n\n' +
      '**1. Mindesthaltbarkeitsdatum (MHD) und Verbrauchsdatum sind zwei verschiedene Dinge** ' +
      '(Art. 24 und Anhang X der Lebensmittelinformations-Verordnung, LMIV):\n' +
      '- **MHD** („mindestens haltbar bis“): Bis dahin behält die Ware ihre Eigenschaften. Danach darf ' +
      'sie weiter verkauft werden, wenn sie einwandfrei ist — der Laden prüft und verantwortet das; ' +
      'üblich ist ein Rabatt.\n' +
      '- **Verbrauchsdatum** („zu verbrauchen bis“, leicht verderbliche Ware wie Hackfleisch, frischer ' +
      'Fisch, Rohmilch): Danach gilt die Ware als nicht sicher und **darf nicht mehr verkauft werden**.\n' +
      '- Fürs Datenmodell: ein Datumsfeld **und** die Art (`select` mit `mhd`/`verbrauch`), nicht ein ' +
      'einziges „Ablaufdatum“. Die Liste „läuft ab“ trennt beides: MHD-Ware in den Abverkauf, ' +
      'Verbrauchsdatum-Ware aus dem Regal.\n\n' +
      '**2. Die 14 Hauptallergene** (Anhang II LMIV): glutenhaltiges Getreide, Krebstiere, Eier, ' +
      'Fisch, Erdnüsse, Soja, Milch (einschließlich Laktose), Schalenfrüchte (Nüsse), Sellerie, Senf, ' +
      'Sesam, Schwefeldioxid und Sulfite (ab 10 mg/kg bzw. l), Lupinen, Weichtiere.\n' +
      '- Die Pflicht zur Auskunft gilt auch für **lose Ware** an Theke und Backtheke — der Laden muss ' +
      'auf Nachfrage sagen können, was drin ist, und das schriftlich belegt haben.\n' +
      '- Fürs Datenmodell: **kein Freitext**. Entweder eine Tabelle `allergen` mit den 14 Einträgen und ' +
      'eine Zuordnung `artikel_allergen` (zwei Referenzen, `uniqueGroups` über beide), oder bei kleinem ' +
      'Sortiment 14 Ja/Nein-Felder. Nur so findet die Suche „alle Artikel ohne Milch“.\n\n' +
      '**3. HACCP-Protokolle werden ergänzt, nie überschrieben.** Kühltemperaturen, Wareneingangs- ' +
      'und Reinigungskontrollen sind Eigenkontrollen nach dem HACCP-Konzept (VO (EG) 852/2004). Ihr ' +
      'Wert bei einer Kontrolle hängt daran, dass ein Eintrag von gestern heute noch so dasteht.\n' +
      '- Fürs Datenmodell: Zeitpunkt (`datetime`, `auto` mit „jetzt“), Messwert, Grenzwert-Ampel, ' +
      'wer gemessen hat, und bei Abweichung die **Maßnahme**.\n' +
      '- Unveränderlich: `appendOnly: true` an der Tabelle — anlegen ja, ändern und löschen nie ' +
      '(ADR 0406). Eine Korrektur ist ein neuer Eintrag mit Verweis, keine Änderung. Auf der Seite ' +
      'gibt es dann keine Bearbeiten- und Löschen-Aktion.\n' +
      '- Die Maßnahme ist **Pflicht, sobald der Grenzwert überschritten ist** — als Regel im ' +
      'Datenmodell (`rules`, ADR 0405), nicht als Hinweis auf der Seite (siehe `design/fachregeln`).\n\n' +
      '**4. Bestellt wird in Gebinden, nicht in Stück.** Der Großhandel liefert die Kiste zu 12, den ' +
      'Karton zu 6. Zielbestand minus Bestand ergibt den Bedarf, **aufgerundet auf volle Gebinde** — ' +
      'das ist der Bestellvorschlag.\n' +
      '- Fürs Datenmodell: am Artikel `gebinde` (Zahl), `meldebestand` (ab hier bestellen) und ' +
      '`zielbestand` (bis hierher auffüllen). Der Bestand ist besser eine Summe über Buchungen ' +
      '(Wareneingang +, Verkauf −, Schwund −) als ein Feld, das man von Hand überschreibt.',
    constraints: [
      'MHD und Verbrauchsdatum nie in einem Feld ohne Art — sonst verkauft die App abgelaufenes Hackfleisch als „Abverkauf“.',
      'Allergene als Zuordnung oder Ja/Nein-Felder, nie als Freitext — Freitext lässt sich nicht verlässlich filtern.',
      'HACCP-Einträge mit `appendOnly` anlegen und auf der Seite ohne Bearbeiten/Löschen anbieten; Korrekturen sind neue Einträge.',
      'Bei Überschreitung ist die Maßnahme Pflicht — eine Regel im Datenmodell, keine Bitte im Formular.',
      'Bestellvorschläge auf volle Gebinde aufrunden; ein Vorschlag „7 Stück“ bei Gebinde 12 bestellt niemand.',
      KEINE_BERATUNG,
    ],
    examples: [
      {
        title: 'Artikel mit Haltbarkeit und Gebinde (define_collection, Ausschnitt)',
        body:
          '```jsonc\n' +
          '{ "collection": "artikel", "fields": [\n' +
          '  { "name": "bezeichnung", "type": "text", "required": true },\n' +
          '  { "name": "gebinde", "type": "number", "min": 1, "default": 1, "unit": "Stück" },\n' +
          '  { "name": "meldebestand", "type": "number", "min": 0 },\n' +
          '  { "name": "zielbestand", "type": "number", "min": 0 },\n' +
          '  { "name": "haltbarkeit_art", "type": "select", "options": ["mhd", "verbrauch", "keine"] }\n' +
          '] }\n' +
          '```\n\n' +
          'Das Datum selbst gehört an die **Charge** bzw. den Wareneingang, nicht an den Artikel — ' +
          'zwei Lieferungen desselben Joghurts haben zwei Daten.',
      },
      {
        title: 'Kühlprotokoll, das man nicht überschreiben kann',
        body:
          '```jsonc\n' +
          '{ "collection": "kuehlprotokoll",\n' +
          '  "fields": [\n' +
          '    { "name": "gemessen_am", "type": "datetime", "required": true },\n' +
          '    { "name": "geraet", "type": "reference", "reference": { "collection": "kuehlgeraet", "display": "name" } },\n' +
          '    { "name": "temperatur", "type": "number", "required": true, "unit": "°C" },\n' +
          '    { "name": "grenzwert", "type": "number", "required": true, "unit": "°C" },\n' +
          '    { "name": "massnahme", "type": "text" }\n' +
          '  ],\n' +
          '  "appendOnly": true,\n' +
          '  "rules": [{ "name": "massnahme_bei_ueberschreitung", "when": "temperatur > grenzwert",\n' +
          '    "check": "NOT(ISBLANK(massnahme))", "message": "Über dem Grenzwert gehört eine Maßnahme dazu." }] }\n' +
          '```',
      },
    ],
    related: ['design/element-wahl', 'element/record-form', 'element/table'],
  },

  handwerk: {
    label: 'Handwerksbetrieb',
    guide: true,
    summary:
      'Dachdecker, Maler, Elektriker: Lohnanteil nach § 35a EStG auf der Rechnung, Regie- vs. Pauschalarbeiten mit abgezeichnetem Stundenzettel, Aufmaß als Grundlage der Mengen.',
    overview:
      'Drei Dinge unterscheiden eine Handwerker-App von einer allgemeinen Auftragsverwaltung.\n\n' +
      '**1. Der Lohnanteil gehört getrennt auf die Rechnung (§ 35a EStG).** Privatkunden können 20 % ' +
      'der **Arbeitskosten** einer Handwerkerleistung im Haushalt von der Steuer abziehen (höchstens ' +
      '1.200 € im Jahr). Das geht nur, wenn die Rechnung Arbeit (samt Fahrt- und Maschinenkosten) und ' +
      'Material getrennt ausweist und unbar bezahlt wird.\n' +
      '- Fürs Datenmodell: jede Rechnungsposition mit einer **Art** (`select`: `lohn`, `material`, ' +
      '`fahrt`, `geraet`) statt nur einem Betrag; die Summe der Arbeitskosten steht auf der Rechnung ' +
      'als eigene Zeile. Gewerbliche Kunden brauchen sie nicht, schadet aber nie.\n\n' +
      '**2. Regie oder Pauschale.** Arbeiten werden entweder nach Einheitspreis/Pauschale (laut ' +
      'Angebot) oder **nach Aufwand** abgerechnet — „in Regie“ bzw. als Stundenlohnarbeit. Bei ' +
      'VOB-Verträgen ausdrücklich geregelt: Stundenlohnarbeiten müssen vor Beginn als solche ' +
      'vereinbart sein (§ 2 Abs. 10 VOB/B), und der Kunde bekommt die **Stundenzettel** zeitnah zum ' +
      'Abzeichnen (§ 15 Abs. 3 VOB/B). Auch ohne VOB ist der abgezeichnete Zettel der Beleg.\n' +
      '- Fürs Datenmodell: Zeiteinträge mit Auftrag, Mitarbeiter, Datum, Stunden, Tätigkeit und einem ' +
      'Kennzeichen `regie` (Ja/Nein); dazu ein Stundenzettel, der abgezeichnet wird (Status ' +
      '`offen` → `abgezeichnet` als Statuskette `transitions`, danach festgeschrieben). Nur ' +
      'abgezeichnete Regiestunden fließen in die Rechnung. Stunden in Viertelstunden und höchstens ' +
      'zehn am Tag sind Regeln im Datenmodell (`rules`, siehe `design/fachregeln`).\n\n' +
      '**3. Das Aufmaß ist die Grundlage der Mengen.** Vor Ort wird gemessen (m², lfm, Stück), samt ' +
      'Abzügen für Fenster und Türen; die Abrechnungsregeln stehen je Gewerk in der VOB/C ' +
      '(DIN 18299 ff.). Aus Angebotsposition × Aufmaßmenge wird die Rechnungsposition.\n' +
      '- Fürs Datenmodell: eine Tabelle `aufmass` mit Position (Referenz aufs Angebot), Länge, ' +
      'Breite bzw. Anzahl, Abzug und Bemerkung — die Menge errechnet sich daraus. Nicht die Menge von ' +
      'Hand in die Rechnung tippen: Bei Rückfragen des Kunden ist das Aufmaß der Beleg.',
    constraints: [
      'Rechnungspositionen tragen eine Art (Lohn, Material, Fahrt, Gerät); die Arbeitskosten stehen als eigene Summe auf der Rechnung.',
      'Regiestunden fließen erst in die Rechnung, wenn der Stundenzettel abgezeichnet ist.',
      'Mengen kommen aus dem Aufmaß, nicht aus einer Zahl, die jemand in die Rechnung tippt.',
      'Rechnungen selbst: Nummer erst beim Stellen (`auto.assignOn`, ADR 0394) und danach festgeschrieben (ADR 0320).',
      KEINE_BERATUNG,
    ],
    examples: [
      {
        title: 'Rechnungsposition mit Art (define_collection, Ausschnitt)',
        body:
          '```jsonc\n' +
          '{ "collection": "rechnungsposition", "fields": [\n' +
          '  { "name": "rechnung", "type": "reference", "reference": { "collection": "rechnung", "display": "nummer" } },\n' +
          '  { "name": "text", "type": "text", "required": true },\n' +
          '  { "name": "art", "type": "select", "options": ["lohn", "material", "fahrt", "geraet"], "required": true },\n' +
          '  { "name": "menge", "type": "number" },\n' +
          '  { "name": "einzelpreis", "type": "number", "unit": "€" }\n' +
          '] }\n' +
          '```\n\n' +
          'Die Rechnung zeigt darunter „davon Arbeitskosten (§ 35a EStG)“ als Summe über `art` in ' +
          '`lohn`, `fahrt`, `geraet`.',
      },
    ],
    related: ['design/seiten-anatomie', 'design/fachregeln', 'element/table'],
  },

  planungsbuero: {
    label: 'Planungsbüro (Architektur, Ingenieure)',
    guide: true,
    summary:
      'Architektur- und Ingenieurbüros: HOAI-Leistungsphasen mit ihren Anteilen, Pläne mit Index statt Überschreiben, Abschlagsrechnungen nach erbrachter Leistung.',
    overview:
      'Ein Planungsbüro rechnet in Leistungsphasen und dokumentiert in Plänen. Drei Begriffe tragen ' +
      'die App.\n\n' +
      '**1. Leistungsphasen (HOAI).** Die Honorarordnung teilt die Objektplanung in neun ' +
      'Leistungsphasen (LPH), jede mit einem Anteil am Gesamthonorar. Für Gebäude (§ 34 HOAI): LPH 1 ' +
      'Grundlagenermittlung 2 %, LPH 2 Vorplanung 7 %, LPH 3 Entwurfsplanung 15 %, LPH 4 ' +
      'Genehmigungsplanung 3 %, LPH 5 Ausführungsplanung 25 %, LPH 6 Vorbereitung der Vergabe 10 %, ' +
      'LPH 7 Mitwirkung bei der Vergabe 4 %, LPH 8 Objektüberwachung 32 %, LPH 9 Objektbetreuung 2 %.\n' +
      '- Seit 2021 sind die Honorartafeln Orientierungswerte; das Honorar wird in Textform frei ' +
      'vereinbart. Die Phasen und ihre Anteile sind trotzdem die übliche Gliederung von Vertrag, ' +
      'Fortschritt und Rechnung.\n' +
      '- Fürs Datenmodell: eine Tabelle `leistungsphase` (Nummer, Name, Anteil in %) und je Projekt ' +
      'die beauftragten Phasen mit **Fertigstellungsgrad**. Honorar je Phase = Gesamthonorar × Anteil; ' +
      'erbracht = Honorar je Phase × Fertigstellungsgrad.\n\n' +
      '**2. Pläne bekommen einen Index, sie werden nicht überschrieben.** Jede Änderung an einem ' +
      'versandten Plan ergibt einen neuen Planstand (Index a, b, c …) mit Datum, Änderungsgrund und ' +
      'Verteiler. Wer auf der Baustelle nach einem alten Stand gebaut hat, muss das nachweisen können.\n' +
      '- Fürs Datenmodell: eine Planliste mit Plannummer, Index, Datum, Änderung, Status und ' +
      '`uniqueGroups` über Plannummer + Index. Ein neuer Stand ist eine neue Zeile; versandte Stände ' +
      'festschreiben (`lock` auf `status` = `versandt`). Die Seite zeigt je Plan den neuesten Index.\n\n' +
      '**3. Abschlagsrechnungen nach erbrachter Leistung** (§ 15 Abs. 2 HOAI): Das Büro darf für ' +
      'nachgewiesene Leistungen Abschläge verlangen. Jede Abschlagsrechnung weist den **kumulierten** ' +
      'Stand aus — erbrachte Leistung bisher, abzüglich bereits berechneter Abschläge — nicht nur den ' +
      'Betrag dieses Monats. Am Ende steht die Schlussrechnung über alles.\n' +
      '- Fürs Datenmodell: Rechnung mit Art (`abschlag`/`schluss`), laufender Nummer je Projekt und ' +
      'dem Stand der Leistungsphasen zum Stichtag. Nummer erst beim Stellen vergeben, danach ' +
      'festschreiben.',
    constraints: [
      'Leistungsphasen als eigene Tabelle mit Anteil — nicht als Freitext am Projekt; nur so rechnet die App Honorar und Fortschritt.',
      'Ein geänderter Plan ist ein neuer Index (neue Zeile), kein überschriebener Datensatz; versandte Stände festschreiben.',
      'Abschlagsrechnungen kumuliert: bisher erbracht minus bisher berechnet — der Kunde prüft genau diese Rechnung.',
      KEINE_BERATUNG,
    ],
    examples: [
      {
        title: 'Planliste mit Index (define_collection, Ausschnitt)',
        body:
          '```jsonc\n' +
          '{ "collection": "plan",\n' +
          '  "fields": [\n' +
          '    { "name": "plannummer", "type": "text", "required": true },\n' +
          '    { "name": "index", "type": "text", "required": true },\n' +
          '    { "name": "datum", "type": "date", "required": true },\n' +
          '    { "name": "aenderung", "type": "text" },\n' +
          '    { "name": "status", "type": "select", "options": ["entwurf", "versandt"] }\n' +
          '  ],\n' +
          '  "uniqueGroups": [{ "fields": ["plannummer", "index"] }],\n' +
          '  "lock": { "field": "status", "values": ["versandt"] } }\n' +
          '```',
      },
    ],
    related: ['design/seiten-anatomie', 'element/table'],
  },
};
