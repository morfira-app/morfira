# Planungsbüro (Architektur, Ingenieure) (`planungsbuero`)

> Architektur- und Ingenieurbüros: HOAI-Leistungsphasen mit ihren Anteilen, Pläne mit Index statt Überschreiben, Abschlagsrechnungen nach erbrachter Leistung.

## Überblick

Ein Planungsbüro rechnet in Leistungsphasen und dokumentiert in Plänen. Drei Begriffe tragen die App.

**1. Leistungsphasen (HOAI).** Die Honorarordnung teilt die Objektplanung in neun Leistungsphasen (LPH), jede mit einem Anteil am Gesamthonorar. Für Gebäude (§ 34 HOAI): LPH 1 Grundlagenermittlung 2 %, LPH 2 Vorplanung 7 %, LPH 3 Entwurfsplanung 15 %, LPH 4 Genehmigungsplanung 3 %, LPH 5 Ausführungsplanung 25 %, LPH 6 Vorbereitung der Vergabe 10 %, LPH 7 Mitwirkung bei der Vergabe 4 %, LPH 8 Objektüberwachung 32 %, LPH 9 Objektbetreuung 2 %.
- Seit 2021 sind die Honorartafeln Orientierungswerte; das Honorar wird in Textform frei vereinbart. Die Phasen und ihre Anteile sind trotzdem die übliche Gliederung von Vertrag, Fortschritt und Rechnung.
- Fürs Datenmodell: eine Tabelle `leistungsphase` (Nummer, Name, Anteil in %) und je Projekt die beauftragten Phasen mit **Fertigstellungsgrad**. Honorar je Phase = Gesamthonorar × Anteil; erbracht = Honorar je Phase × Fertigstellungsgrad.

**2. Pläne bekommen einen Index, sie werden nicht überschrieben.** Jede Änderung an einem versandten Plan ergibt einen neuen Planstand (Index a, b, c …) mit Datum, Änderungsgrund und Verteiler. Wer auf der Baustelle nach einem alten Stand gebaut hat, muss das nachweisen können.
- Fürs Datenmodell: eine Planliste mit Plannummer, Index, Datum, Änderung, Status und `uniqueGroups` über Plannummer + Index. Ein neuer Stand ist eine neue Zeile; versandte Stände festschreiben (`lock` auf `status` = `versandt`). Die Seite zeigt je Plan den neuesten Index.

**3. Abschlagsrechnungen nach erbrachter Leistung** (§ 15 Abs. 2 HOAI): Das Büro darf für nachgewiesene Leistungen Abschläge verlangen. Jede Abschlagsrechnung weist den **kumulierten** Stand aus — erbrachte Leistung bisher, abzüglich bereits berechneter Abschläge — nicht nur den Betrag dieses Monats. Am Ende steht die Schlussrechnung über alles.
- Fürs Datenmodell: Rechnung mit Art (`abschlag`/`schluss`), laufender Nummer je Projekt und dem Stand der Leistungsphasen zum Stichtag. Nummer erst beim Stellen vergeben, danach festschreiben.

## Voraussetzungen & Grenzen

- Leistungsphasen als eigene Tabelle mit Anteil — nicht als Freitext am Projekt; nur so rechnet die App Honorar und Fortschritt.
- Ein geänderter Plan ist ein neuer Index (neue Zeile), kein überschriebener Datensatz; versandte Stände festschreiben.
- Abschlagsrechnungen kumuliert: bisher erbracht minus bisher berechnet — der Kunde prüft genau diese Rechnung.
- Die Angaben sind Orientierung für den Aufbau einer App, keine Rechts- oder Steuerberatung. Was im einzelnen Betrieb gilt, klärt die Nutzerin mit ihrer Kammer, Lebensmittelüberwachung oder Steuerberatung.

## Beispiele

### Beispiel 1: Planliste mit Index (define_collection, Ausschnitt)

```jsonc
{ "collection": "plan",
  "fields": [
    { "name": "plannummer", "type": "text", "required": true },
    { "name": "index", "type": "text", "required": true },
    { "name": "datum", "type": "date", "required": true },
    { "name": "aenderung", "type": "text" },
    { "name": "status", "type": "select", "options": ["entwurf", "versandt"] }
  ],
  "uniqueGroups": [{ "fields": ["plannummer", "index"] }],
  "lock": { "field": "status", "values": ["versandt"] } }
```

## Verwandte Elemente

- design/seiten-anatomie
- element/table
