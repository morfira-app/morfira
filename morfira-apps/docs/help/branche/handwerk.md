# Handwerksbetrieb (`handwerk`)

> Dachdecker, Maler, Elektriker: Lohnanteil nach § 35a EStG auf der Rechnung, Regie- vs. Pauschalarbeiten mit abgezeichnetem Stundenzettel, Aufmaß als Grundlage der Mengen.

## Überblick

Drei Dinge unterscheiden eine Handwerker-App von einer allgemeinen Auftragsverwaltung.

**1. Der Lohnanteil gehört getrennt auf die Rechnung (§ 35a EStG).** Privatkunden können 20 % der **Arbeitskosten** einer Handwerkerleistung im Haushalt von der Steuer abziehen (höchstens 1.200 € im Jahr). Das geht nur, wenn die Rechnung Arbeit (samt Fahrt- und Maschinenkosten) und Material getrennt ausweist und unbar bezahlt wird.
- Fürs Datenmodell: jede Rechnungsposition mit einer **Art** (`select`: `lohn`, `material`, `fahrt`, `geraet`) statt nur einem Betrag; die Summe der Arbeitskosten steht auf der Rechnung als eigene Zeile. Gewerbliche Kunden brauchen sie nicht, schadet aber nie.

**2. Regie oder Pauschale.** Arbeiten werden entweder nach Einheitspreis/Pauschale (laut Angebot) oder **nach Aufwand** abgerechnet — „in Regie“ bzw. als Stundenlohnarbeit. Bei VOB-Verträgen ausdrücklich geregelt: Stundenlohnarbeiten müssen vor Beginn als solche vereinbart sein (§ 2 Abs. 10 VOB/B), und der Kunde bekommt die **Stundenzettel** zeitnah zum Abzeichnen (§ 15 Abs. 3 VOB/B). Auch ohne VOB ist der abgezeichnete Zettel der Beleg.
- Fürs Datenmodell: Zeiteinträge mit Auftrag, Mitarbeiter, Datum, Stunden, Tätigkeit und einem Kennzeichen `regie` (Ja/Nein); dazu ein Stundenzettel, der abgezeichnet wird (Status `offen` → `abgezeichnet` als Statuskette `transitions`, danach festgeschrieben). Nur abgezeichnete Regiestunden fließen in die Rechnung. Stunden in Viertelstunden und höchstens zehn am Tag sind Regeln im Datenmodell (`rules`, siehe `design/fachregeln`).

**3. Das Aufmaß ist die Grundlage der Mengen.** Vor Ort wird gemessen (m², lfm, Stück), samt Abzügen für Fenster und Türen; die Abrechnungsregeln stehen je Gewerk in der VOB/C (DIN 18299 ff.). Aus Angebotsposition × Aufmaßmenge wird die Rechnungsposition.
- Fürs Datenmodell: eine Tabelle `aufmass` mit Position (Referenz aufs Angebot), Länge, Breite bzw. Anzahl, Abzug und Bemerkung — die Menge errechnet sich daraus. Nicht die Menge von Hand in die Rechnung tippen: Bei Rückfragen des Kunden ist das Aufmaß der Beleg.

## Voraussetzungen & Grenzen

- Rechnungspositionen tragen eine Art (Lohn, Material, Fahrt, Gerät); die Arbeitskosten stehen als eigene Summe auf der Rechnung.
- Regiestunden fließen erst in die Rechnung, wenn der Stundenzettel abgezeichnet ist.
- Mengen kommen aus dem Aufmaß, nicht aus einer Zahl, die jemand in die Rechnung tippt.
- Rechnungen selbst: Nummer erst beim Stellen (`auto.assignOn`, ADR 0394) und danach festgeschrieben (ADR 0320).
- Die Angaben sind Orientierung für den Aufbau einer App, keine Rechts- oder Steuerberatung. Was im einzelnen Betrieb gilt, klärt die Nutzerin mit ihrer Kammer, Lebensmittelüberwachung oder Steuerberatung.

## Beispiele

### Beispiel 1: Rechnungsposition mit Art (define_collection, Ausschnitt)

```jsonc
{ "collection": "rechnungsposition", "fields": [
  { "name": "rechnung", "type": "reference", "reference": { "collection": "rechnung", "display": "nummer" } },
  { "name": "text", "type": "text", "required": true },
  { "name": "art", "type": "select", "options": ["lohn", "material", "fahrt", "geraet"], "required": true },
  { "name": "menge", "type": "number" },
  { "name": "einzelpreis", "type": "number", "unit": "€" }
] }
```

Die Rechnung zeigt darunter „davon Arbeitskosten (§ 35a EStG)“ als Summe über `art` in `lohn`, `fahrt`, `geraet`.

## Verwandte Elemente

- design/seiten-anatomie
- design/fachregeln
- element/table
