# Lebensmittel-Einzelhandel (`lebensmittel`)

> Dorfladen, Hofladen, Bäckerei-Theke: Mindesthaltbarkeits- vs. Verbrauchsdatum, die 14 Hauptallergene, HACCP-Protokolle, die man nicht überschreibt, und Bestellen in Gebinden.

## Überblick

Vier Begriffe tragen fast jede App für den Lebensmittelhandel. Wer sie verwechselt, baut eine App, die im Alltag falsch rechnet oder im Ernstfall nichts belegt.

**1. Mindesthaltbarkeitsdatum (MHD) und Verbrauchsdatum sind zwei verschiedene Dinge** (Art. 24 und Anhang X der Lebensmittelinformations-Verordnung, LMIV):
- **MHD** („mindestens haltbar bis“): Bis dahin behält die Ware ihre Eigenschaften. Danach darf sie weiter verkauft werden, wenn sie einwandfrei ist — der Laden prüft und verantwortet das; üblich ist ein Rabatt.
- **Verbrauchsdatum** („zu verbrauchen bis“, leicht verderbliche Ware wie Hackfleisch, frischer Fisch, Rohmilch): Danach gilt die Ware als nicht sicher und **darf nicht mehr verkauft werden**.
- Fürs Datenmodell: ein Datumsfeld **und** die Art (`select` mit `mhd`/`verbrauch`), nicht ein einziges „Ablaufdatum“. Die Liste „läuft ab“ trennt beides: MHD-Ware in den Abverkauf, Verbrauchsdatum-Ware aus dem Regal.

**2. Die 14 Hauptallergene** (Anhang II LMIV): glutenhaltiges Getreide, Krebstiere, Eier, Fisch, Erdnüsse, Soja, Milch (einschließlich Laktose), Schalenfrüchte (Nüsse), Sellerie, Senf, Sesam, Schwefeldioxid und Sulfite (ab 10 mg/kg bzw. l), Lupinen, Weichtiere.
- Die Pflicht zur Auskunft gilt auch für **lose Ware** an Theke und Backtheke — der Laden muss auf Nachfrage sagen können, was drin ist, und das schriftlich belegt haben.
- Fürs Datenmodell: **kein Freitext**. Entweder eine Tabelle `allergen` mit den 14 Einträgen und eine Zuordnung `artikel_allergen` (zwei Referenzen, `uniqueGroups` über beide), oder bei kleinem Sortiment 14 Ja/Nein-Felder. Nur so findet die Suche „alle Artikel ohne Milch“.

**3. HACCP-Protokolle werden ergänzt, nie überschrieben.** Kühltemperaturen, Wareneingangs- und Reinigungskontrollen sind Eigenkontrollen nach dem HACCP-Konzept (VO (EG) 852/2004). Ihr Wert bei einer Kontrolle hängt daran, dass ein Eintrag von gestern heute noch so dasteht.
- Fürs Datenmodell: Zeitpunkt (`datetime`, `auto` mit „jetzt“), Messwert, Grenzwert-Ampel, wer gemessen hat, und bei Abweichung die **Maßnahme**.
- Unveränderlich: `appendOnly: true` an der Tabelle — anlegen ja, ändern und löschen nie (ADR 0406). Eine Korrektur ist ein neuer Eintrag mit Verweis, keine Änderung. Auf der Seite gibt es dann keine Bearbeiten- und Löschen-Aktion.
- Die Maßnahme ist **Pflicht, sobald der Grenzwert überschritten ist** — als Regel im Datenmodell (`rules`, ADR 0405), nicht als Hinweis auf der Seite (siehe `design/fachregeln`).

**4. Bestellt wird in Gebinden, nicht in Stück.** Der Großhandel liefert die Kiste zu 12, den Karton zu 6. Zielbestand minus Bestand ergibt den Bedarf, **aufgerundet auf volle Gebinde** — das ist der Bestellvorschlag.
- Fürs Datenmodell: am Artikel `gebinde` (Zahl), `meldebestand` (ab hier bestellen) und `zielbestand` (bis hierher auffüllen). Der Bestand ist besser eine Summe über Buchungen (Wareneingang +, Verkauf −, Schwund −) als ein Feld, das man von Hand überschreibt.

## Voraussetzungen & Grenzen

- MHD und Verbrauchsdatum nie in einem Feld ohne Art — sonst verkauft die App abgelaufenes Hackfleisch als „Abverkauf“.
- Allergene als Zuordnung oder Ja/Nein-Felder, nie als Freitext — Freitext lässt sich nicht verlässlich filtern.
- HACCP-Einträge mit `appendOnly` anlegen und auf der Seite ohne Bearbeiten/Löschen anbieten; Korrekturen sind neue Einträge.
- Bei Überschreitung ist die Maßnahme Pflicht — eine Regel im Datenmodell, keine Bitte im Formular.
- Bestellvorschläge auf volle Gebinde aufrunden; ein Vorschlag „7 Stück“ bei Gebinde 12 bestellt niemand.
- Die Angaben sind Orientierung für den Aufbau einer App, keine Rechts- oder Steuerberatung. Was im einzelnen Betrieb gilt, klärt die Nutzerin mit ihrer Kammer, Lebensmittelüberwachung oder Steuerberatung.

## Beispiele

### Beispiel 1: Artikel mit Haltbarkeit und Gebinde (define_collection, Ausschnitt)

```jsonc
{ "collection": "artikel", "fields": [
  { "name": "bezeichnung", "type": "text", "required": true },
  { "name": "gebinde", "type": "number", "min": 1, "default": 1, "unit": "Stück" },
  { "name": "meldebestand", "type": "number", "min": 0 },
  { "name": "zielbestand", "type": "number", "min": 0 },
  { "name": "haltbarkeit_art", "type": "select", "options": ["mhd", "verbrauch", "keine"] }
] }
```

Das Datum selbst gehört an die **Charge** bzw. den Wareneingang, nicht an den Artikel — zwei Lieferungen desselben Joghurts haben zwei Daten.

### Beispiel 2: Kühlprotokoll, das man nicht überschreiben kann

```jsonc
{ "collection": "kuehlprotokoll",
  "fields": [
    { "name": "gemessen_am", "type": "datetime", "required": true },
    { "name": "geraet", "type": "reference", "reference": { "collection": "kuehlgeraet", "display": "name" } },
    { "name": "temperatur", "type": "number", "required": true, "unit": "°C" },
    { "name": "grenzwert", "type": "number", "required": true, "unit": "°C" },
    { "name": "massnahme", "type": "text" }
  ],
  "appendOnly": true,
  "rules": [{ "name": "massnahme_bei_ueberschreitung", "when": "temperatur > grenzwert",
    "check": "NOT(ISBLANK(massnahme))", "message": "Über dem Grenzwert gehört eine Maßnahme dazu." }] }
```

## Verwandte Elemente

- design/element-wahl
- element/record-form
- element/table
