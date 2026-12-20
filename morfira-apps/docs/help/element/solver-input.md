# Optimierung: Eingabe (`solver-input`)

> Stellt die **Werte** eines Optimierungsmodells zusammen und stellt sie als ein Objekt für den `solve`-Schritt bereit.

## Überblick

Die Arbeitsteilung ist der Kern: **Zeilen** (Aufträge, Maschinen, Posten) kommen aus einer Datenquelle, die einmal verdrahtet wird (`rowBindings`); **skalare Werte** (Budget, Kapazität, Termin) gibt der Anwender bei jedem Lauf ein. Der zusammengesetzte Wert steht unter `${page.elements.<ref>.value}` und geht unverändert in den Schritt — derselbe Weg, den auch eine KI-Antwort nimmt.

## Voraussetzungen & Grenzen

- Das Element zeigt **nur die Parameter** des Modells, nie seine Restriktionen. Der Endpunkt gibt nichts anderes her: Wer das Formular ausfüllt, soll Werte liefern, nicht erfahren, wie gerechnet wird.
- Das Modell muss aktiv sein. Ein inaktives meldet sich als Ladefehler — das ist gewollt, denn ein Formular zu einem gesperrten Modell führte nur in einen Schritt, der ohnehin scheitert.
- Zeilen, die sich nicht als JSON lesen lassen, werden weggelassen statt geraten. Der `solve`-Schritt meldet den fehlenden Pflichtparameter dann mit Fundstelle.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Bezeichnung | `config.label` | Text/Token | – | – | Überschrift über den Feldern. Leer ⇒ die Bezeichnung des Modells. (Fach: Inhalt) |
| Hilfetext | `config.helpText` | Text/Token | – | – | Erklärung unter der Überschrift. Leer ⇒ die Beschreibung des Modells. (Fach: Inhalt) |
| Modell | `config.model` | Text | – | – | Name eines Optimierungsmodells aus Bausteine → Optimierungsmodelle. Das Element zeigt dessen Parameter — nie seine Restriktionen. (Fach: Daten, Kernfeld) |
| Zeilen-Verdrahtung | `config.rowBindings` | JSON | – | – | Je Zeilen-Parameter ein Token, das die Zeilen liefert — z. B. {"auftraege": "${page.elements.tabelle.rows}"}. Skalare Werte gibt der Anwender selbst ein. (Fach: Daten, Kernfeld) |

## Beispiele

### Beispiel 1: Beispiel: Tabelle liefert die Zeilen, der Anwender das Budget

Eine Tabelle auf derselben Seite (`ref_name: posten`) liefert die Auswahl, das Budget kommt aus dem Formular:

```jsonc
{
  "model": "auswahl",
  "rowBindings": { "items": "${page.elements.posten.rows}" }
}
```

Eine Schaltfläche übergibt das Ergebnis an eine Aktion mit `solve`-Schritt: `{"$fromJson": "${page.elements.eingabe.value}"}`.

## Tipps & Stolperfallen

- Die Beschriftungen der Felder kommen aus den Beschreibungen im Modell — wer sie dort pflegt, pflegt sie hier mit.
- Die Zeilenzahl unter dem Formular ist der Beleg, dass die Verdrahtung ankommt. Steht dort 0, stimmt das Token nicht.

## Verwandte Elemente

- solver-result – das Ergebnis zeigen
- table – die Quelle der Zeilen
