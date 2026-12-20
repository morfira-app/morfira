# KI-Gremium (`council`)

> Mehrere KI-Rollen beraten dieselbe Frage; die Seite zeigt Synthese, Einigkeit und jede Stimme einzeln.

## Überblick

Ruft ein **Council-Setup** aus Morfira Core auf (dort `mode: council`, Rollen und Verfahren werden dort konfiguriert) und stellt das Ergebnis dar: die zusammengeführte Antwort mit Einigkeits-Kennzahl, die Punkte mit Einigkeit und die strittigen, dann jede Rolle als eigene Karte mit ihrer Haltung. Ausgefallene Rollen bleiben sichtbar — ein Rat, dem eine Stimme fehlte, soll nicht vollständiger aussehen, als er war. Das Protokoll (jede Runde im Volltext) klappt darunter auf, standardmäßig nur für Administratoren.

## Voraussetzungen & Grenzen

- Setzt ein Setup mit `mode: council` in Morfira Core voraus. Ein gewöhnliches Modell liefert nur eine Stimme; das Element meldet das als Fehler, statt eine Vergleichsansicht mit einer Spalte zu zeigen.
- Die Beratung läuft **auf Knopfdruck**, nicht beim Laden der Seite — jeder Lauf kostet n Rollen × m Runden LLM-Aufrufe.
- Es dauert. Ein Rat aus fünf Rollen über drei Runden braucht Minuten, nicht Sekunden; das Element zeigt währenddessen einen Wartezustand.
- Kein Streaming: Die Verbindung läuft über die OpenAI-Chat-Schnittstelle, und Cores Mitglieder-Ereignisse überleben sie nicht. Zwischenstände einzelner Rollen sind deshalb nicht sichtbar.
- Der Konsenswert misst Übereinstimmung, nicht Richtigkeit — fünf Stimmen können sich einig und gemeinsam falsch sein. Steht „nicht bestimmbar", konnte keine Haltung zugeordnet werden; das ist **nicht** dasselbe wie Uneinigkeit.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Bezeichnung | `config.label` | Text/Token | – | – | Titel über dem Gremium. (Fach: Inhalt, Kernfeld) |
| Frage | `config.question` | Text/Token | – | – | Worüber beraten werden soll. Tokens ${…} werden aufgelöst. (Fach: Inhalt, Kernfeld) |
| System-Prompt | `config.systemPrompt` | Text/Token | – | – | Zusätzliche Anweisung an alle Rollen. Die Rollen selbst stehen im Council-Setup in Morfira Core. (Fach: Inhalt) |
| Council-Setup | `config.model` | core-model | – | – | Ein Setup mit mode 'council' aus Morfira Core. Ein gewöhnliches Modell liefert nur eine Stimme — das Element meldet das als Fehler. (Fach: Daten, Kernfeld) |
| Beschriftung der Schaltfläche | `config.buttonLabel` | Text/Token | – | – | z. B. Gremium befragen (Fach: Darstellung) |
| Protokoll für alle sichtbar | `config.protocolForEveryone` | Ja/Nein | – | `false` | Aus zeigt das Protokoll nur Administratoren — es trägt Modellnamen und Token-Verbrauch, also Betriebsdaten. (Fach: Verhalten, fortgeschritten) |

## Beispiele

### Beispiel 1: Entscheidung von mehreren Seiten beleuchten

```json
{ "type": "council", "config": { "label": "Zweitmeinung", "question": "Sollen wir ${page.vorhaben} umsetzen?", "model": "@core/produktentscheidung" } }
```

## Verwandte Elemente

- ai-chat – eine Stimme im Dialog
- ai-summary – Verdichtung statt Beratung
- workflow_step council – dieselbe Beratung im Ablauf, mit Verzweigung
