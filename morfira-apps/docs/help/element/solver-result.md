# Optimierung: Ergebnis (`solver-result`)

> Zeigt das Ergebnis eines `solve`-Schritts: Status, Zielwert, die Lösung als Tabelle und die Engpässe.

## Überblick

Der **Status steht zuerst und im Klartext**, weil man einer Zahl nicht ansieht, wie belastbar sie ist: „beste mögliche Lösung" ist etwas anderes als „gültige Lösung gefunden". Bei den schlechten Ausgängen zeigt das Element mehr als beim guten — welche Bedingung sich nicht erfüllen lässt, oder welcher Wert nicht zum Modell passt. „Es gibt keine Lösung" allein ist für einen Anwender nutzlos.

## Voraussetzungen & Grenzen

- Erwartet unter `source` ein Token, das ein Objekt `{ rows, metrics, explanation }` liefert — das Ergebnis eines `solve`-Schritts.
- Solange das Token unaufgelöst bleibt (noch kein Lauf), zeigt das Element „Noch kein Ergebnis" statt einer Fehlermeldung.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Bezeichnung | `config.label` | Text/Token | – | – | Überschrift über dem Ergebnis. (Fach: Inhalt) |
| Ergebnis | `config.source` | Text/Token | – | – | Token, das das Ergebnis eines solve-Schritts liefert ({ rows, metrics, explanation }) — etwa über die Ergebnis-Zuordnung einer Schaltfläche. (Fach: Daten, Kernfeld) |
| Höchstens Zeilen | `config.maxRows` | Zahl | – | `100` | Ab dieser Zahl wird die Tabelle gekürzt und der Rest gezählt. (Fach: Darstellung) |
| Engpässe zeigen | `config.showExplanation` | Ja/Nein | – | `true` | Zeigt die ausgelasteten Grenzen — die Antwort auf „warum nicht mehr?“. (Fach: Darstellung) |

## Beispiele

### Beispiel 1: Beispiel: Ergebnis einer Schaltflächen-Aktion

Die Schaltfläche schreibt das Ergebnis ihres Laufs über die Ergebnis-Zuordnung auf ein Element `lauf`:

```jsonc
{ "source": "${page.elements.lauf.value}", "maxRows": 50 }
```

## Tipps & Stolperfallen

- „Ausgelastete Grenzen" beantwortet die Frage, warum nicht mehr geht — oft die eigentliche Erkenntnis des Laufs.
- Bei `optimal` ist die Lösung beweisbar die beste; bei `feasible` nur eine gültige. Das Wort ist eine Zusage, keine Formulierung.

## Verwandte Elemente

- solver-input – die Werte zusammenstellen
- table – freiere Darstellung der Zeilen
