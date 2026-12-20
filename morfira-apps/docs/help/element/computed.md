# Berechnetes Feld (`computed`)

> Berechnet einen Wert aus anderen Element-Werten der Seite (ohne eigene Abfrage).

## Überblick

Wertet `expression` im Browser aus, in der Formelsprache der Plattform (Schreibweise wie im deutschen Excel): Die **Referenznamen** anderer Elemente der Seite sind darin Variablen (z. B. `netto * 1,19`, wenn ein Element den Referenznamen `netto` trägt). Das Ergebnis wird nach `format` formatiert — ohne zusätzlichen DB-Roundtrip, bei jeder Wertänderung sofort aktualisiert. Ein unbekannter Name erscheint als `#NAME?`, ein unlesbarer Ausdruck mit Hinweis.

## Voraussetzungen & Grenzen

- Variablen sind Referenznamen — **keine** `${…}`-Token-Syntax im Ausdruck.
- Funktionen deutsch oder englisch: `WENN`/`IF`, `UND`/`AND`, `ODER`/`OR`, `NICHT`/`NOT`, `ISTLEER`/`ISBLANK`, `RUNDEN`/`ROUND`, `SUMME`/`SUM`, `MITTELWERT`/`AVERAGE`, `MIN`, `MAX`, `ABS`, `VERKETTEN`/`CONCAT`; Text mit `&` verketten.
- Argumente mit `;` trennen; das Komma ist Dezimalzeichen (`1,19` und `1.19` gelten beide).
- Ein leeres Feld bleibt leer: `netto * 1,19` zeigt „—“, solange `netto` leer ist. Teilen durch 0 ergibt ebenfalls leer.
- Vergleiche mit `=`, `<>`, `<`, `>`, `<=`, `>=`; Text vergleicht ohne Groß/klein.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Bezeichnung | `config.label` | Text | – | – | Benennt das Rechenergebnis. (Fach: Inhalt, Kernfeld) |
| Ausdruck | `config.expression` | Text | – | – | Rechnet mit den Werten anderer Elemente: Referenznamen sind Variablen, z. B. preis * menge. Schreibweise wie in Excel: WENN(menge > 0; preis * menge; 0), RUNDEN(x; 2), SUMME, MIN, MAX, UND, ODER, NICHT, ISTLEER (auch englisch: IF, ROUND …). Argumente mit „;“ trennen, Dezimalkomma ist erlaubt. Ein leeres Feld bleibt leer, statt als 0 zu zählen. (Fach: Daten, Kernfeld) |
| Format | `config.format` | Auswahl | – | `number` | Zahl, Währung oder Prozent — bestimmt, wie das Ergebnis geschrieben wird. Optionen: `number`, `currency`, `percent`, `text` (Fach: Darstellung, Kernfeld) |
| Nachkommastellen | `config.decimals` | Zahl | – | `2` | (Fach: Darstellung) |
| Währungssymbol | `config.currencySymbol` | Text | – | `€` | nur wenn `format` = `currency` (Fach: Darstellung) |
| Präfix | `config.prefix` | Text | – | – | (Fach: Darstellung, fortgeschritten) |
| Suffix | `config.suffix` | Text | – | – | (Fach: Darstellung, fortgeschritten) |

## Beispiele

### Beispiel 1: Bruttobetrag (Element mit Referenzname `netto`)

```json
{ "type": "computed", "config": { "expression": "netto * 1,19", "format": "currency", "label": "Brutto" } }
```

### Beispiel 2: Zielerreichung in Prozent

```json
{ "type": "computed", "config": { "expression": "WENN(soll > 0; RUNDEN(ist / soll * 100; 1); 0)", "format": "number", "suffix": " %", "label": "Zielerreichung" } }
```

## Vertiefung

<details>
<summary>Anti-Beispiel: Token-Syntax im Ausdruck</summary>

So **nicht** — `${…}`-Tokens werden hier nicht aufgelöst; Referenznamen direkt als Variablen verwenden:

```jsonc
{ "type": "computed", "config": { "expression": "${row.netto} * 1.19" } }
```

</details>

<details>
<summary>Anti-Beispiel: Schreibweise anderer Ausdruckssprachen</summary>

So **nicht** — `==`, `? :`, `and`/`or` und `,` als Argument-Trenner gibt es nicht; der Ausdruck wird als „nicht lesbar“ gemeldet:

```jsonc
{ "type": "computed", "config": { "expression": "menge == 0 ? 0 : round(preis * menge, 2)" } }
```

Richtig: `WENN(menge = 0; 0; RUNDEN(preis * menge; 2))`.

</details>

## Verwandte Elemente

- kpi – Kennzahl aus Daten
- text – freier Text
