# Rechenvorschrift ausführen (`js_transform`)

> Führt eine gespeicherte JavaScript-Rechenvorschrift in einer Sandbox aus und legt Ergebnis und Status unter `resultKey` ab.

## Überblick

Für deterministische Berechnungen, die zu vielschichtig für eine Formel sind: Staffelrabatte, Umrechnungen, mehrstufige Bewertungen. Der typische Weg: Ein Sprachmodell schreibt die Vorschrift, ein Mensch prüft sie unter **Bausteine → Rechenvorschriften** per Testlauf, danach nutzt dieser Step sie.

Die Vorschrift läuft in einer abgeschotteten JavaScript-Umgebung: **kein Netz, kein Dateisystem, keine Uhr, kein Zufall**. `Date.now()` liefert immer `0`, `Math.random()` immer `0.5` — dieselbe Eingabe ergibt damit immer dasselbe Ergebnis.

## Voraussetzungen & Grenzen

- Die Vorschrift muss eine Funktion `transform(input)` definieren und einen JSON-fähigen Wert zurückgeben (Zahl, Text, Objekt, Array — **keine** Funktion).
- Der Code wird **nicht** hier eingetragen, sondern unter *Bausteine → Rechenvorschriften* gepflegt. Dieser Step wählt nur aus. Das ist Absicht: So läuft nur, was jemand angesehen und getestet hat.
- Zeitlimit je Vorschrift (Standard 1000 ms), Speicherlimit 16 MB, Ergebnis höchstens 256 KB. Eine Endlosschleife wird abgebrochen.
- Kein Zugriff auf andere Steps, die Datenbank oder das Internet — was die Vorschrift braucht, kommt über `input` hinein.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Rechenvorschrift | `fn` | Auswahl | ja | – | Name der gespeicherten Vorschrift dieser App. |
| Eingabe | `input` | Text/Token | – | `{}` | Token-Template. Ein einzelner Ausdruck wie `${vars.zeile}` übergibt das Objekt; zusammengesetztes JSON geht ebenso. Lässt sich das Ergebnis nicht als JSON lesen, reist es als Zeichenkette. |
| Ergebnis-Schlüssel | `resultKey` | Text | ja | – | Ziel in `vars`. |
| Fehler bricht ab | `failOnError` | Ja/Nein | – | `true` | Aus: Die Aktion läuft weiter, der Status steht in `${vars.<resultKey>.ok}`. |

## Ergebnis

Unter `resultKey` liegt immer ein Objekt:

```jsonc
{
  "ok": true,              // false bei Fehler in der Vorschrift
  "value": { "endpreis": 508.98 },
  "error": null,           // bei ok:false der Fehlertext
  "durationMs": 3,
  "codeHash": "9f2c…"      // welche Fassung gerechnet hat
}
```

## Beispiele

### Beispiel 1: Staffelrabatt auf eine Zeile

```json
{ "type": "js_transform", "name": "Rabatt rechnen", "onError": "abort", "fn": "staffelrabatt", "input": "${vars.zeile}", "resultKey": "preis" }
```

Die gespeicherte Vorschrift dazu:

```jsonc
function transform(input) {
  const netto = input.menge * input.einzelpreis;
  const rabatt = input.kundengruppe === 'A' ? 0.15 : input.kundengruppe === 'B' ? 0.08 : 0;
  return {
    netto: Math.round(netto * 100) / 100,
    rabatt,
    endpreis: Math.round(netto * (1 - rabatt) * 100) / 100,
  };
}
```

Danach steht `${vars.preis.value.endpreis}` den folgenden Steps zur Verfügung.

### Beispiel 2: Fehler selbst behandeln

```json
{ "type": "js_transform", "name": "Bewertung", "onError": "abort", "fn": "risikobewertung", "input": "${vars.antrag}", "resultKey": "bewertung", "failOnError": false }
```

Anschließend verzweigt ein `condition`-Step auf `${vars.bewertung.ok}` und behandelt den Fehlerfall eigens.

## Tipps & Stolperfallen

- **Das Ergebnis steht unter `.value`**, nicht direkt unter dem Schlüssel: `${vars.preis.value.endpreis}`, nicht `${vars.preis.endpreis}`.
- **Die Sandbox schützt das System, nicht das Ergebnis.** Sie verhindert Schaden an der Instanz — ob die Vorschrift *richtig* rechnet, zeigt nur der Testlauf. Das gilt besonders für Code, den eine KI geschrieben hat.
- **Zeit und Zufall sind eingefroren.** Wer den heutigen Tag braucht, übergibt ihn über `input` (z. B. `${sys.TODAY}`) — `new Date()` im Code hilft nicht.
- **Eine Vorschrift deaktivieren** ist der schnelle Riegel, wenn sie sich als falsch erweist: Der Step scheitert dann deterministisch, statt weiter falsch zu rechnen.

## Verwandte Schritte

- `transform` – Feldweise Umformung ohne eigenen Code
- `wasm_transform` – vorkompilierte Transform aus einem Skill
- `condition` – auf `${vars.<resultKey>.ok}` verzweigen
