# Agent (`agent`)

> Ein Agent des Core arbeitet auf der Seite: Die Person gibt ihm eine Aufgabe, sieht seine Schritte, kann ihn abbrechen und erfährt, wenn etwas auf eine Freigabe wartet.

## Überblick

Startet einen **Agenten aus Morfira Core** — angelegt unter *KI & Wissen › Agenten* oder im Agenten-Arbeitsplatz der App — mit Werkzeugen, Unteragenten, Wissen und Freigaben. Während er arbeitet, zeigt das Element, **welcher** Agent gerade dran ist und **welches** Werkzeug er nutzt (nie die Daten darin); ein Knopf bricht den Lauf sofort ab. Will der Agent etwas nach außen tun, wartet das als Freigabe in der *Aufsicht* bei der Person, die den Agenten verantwortet — das Element sagt es. Zwei Modi: **Chat** — die Person beschreibt die Aufgabe selbst; **Auftrag** — ein Knopf startet den festen Auftrag aus der Konfiguration, eine Eingabe der Person wird angehängt. Darunter klappen die letzten Läufe auf (die eigenen; App-Verwalter sehen alle). Nach einem Lauf fragt das Element „War das hilfreich?“: Daumen hoch oder runter gibt dem Ergebnis eine Rückmeldung, derselbe Daumen nimmt sie zurück. Sie zählt für den Agenten, nie für die Person.

## Voraussetzungen & Grenzen

- Setzt Morfira Core mit der Agenten-Brücke voraus (Core ADR-086). Ohne Core meldet das Element das, statt still nichts zu tun.
- **Agent, Auftrag und Variablen** liest der Server ausschließlich aus der Konfiguration — aus dem Browser reist nur die Eingabe. Variablen setzt er nur, soweit der Agent sie freigibt.
- Der Lauf geschieht **im Auftrag** der angemeldeten Person: Er steht im Nachweis des Core als „gestartet von“ und zählt gegen ihr KI-Kontingent (Art „Agent des Core“). Schließt sie die Seite, endet der Lauf mit.
- Ein pausierter Agent und der Not-Aus sperren den Knopf; das Element sagt, warum.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Bezeichnung | `config.label` | Text/Token | – | – | Titel über dem Agenten. (Fach: Inhalt, Kernfeld) |
| Auftrag | `config.instruction` | Text/Token | – | – | Was der Agent tun soll — fest vorgegeben, Tokens ${…} löst der Server auf. Im Modus „Auftrag“ startet ein Knopf genau das; die Eingabe der Person wird angehängt. Im Modus „Chat“ steht der Auftrag vor jeder Eingabe. (Fach: Inhalt, Kernfeld) |
| Platzhalter | `config.placeholder` | Text/Token | – | – | Grauer Hinweis im leeren Eingabefeld. (Fach: Inhalt) |
| Agent | `config.agent` | Text | – | – | Name des Agenten im Core (KI & Wissen › Agenten oder Agenten-Arbeitsplatz). Er bringt Werkzeuge, Unteragenten und Freigaben mit. (Fach: Daten, Kernfeld) |
| Variablen | `config.variables` | JSON | – | – | Variablen des Agenten als JSON, z. B. {"ton": "${app.TON}"} — nur, was der Agent freigibt; sonst lehnt der Core den Lauf ab. (Fach: Daten) |
| Beschriftung der Schaltfläche | `config.buttonLabel` | Text/Token | – | – | z. B. Starten (Fach: Darstellung) |
| Schritte zeigen | `config.showSteps` | Ja/Nein | – | `true` | Welche Agenten und Werkzeuge gerade arbeiten — nie deren Daten. (Fach: Darstellung) |
| Letzte Läufe zeigen | `config.showHistory` | Ja/Nein | – | `true` | Die eigenen Läufe dieses Agenten; App-Verwalter sehen alle. (Fach: Darstellung) |
| Modus | `config.mode` | Auswahl | – | `chat` | Chat: Die Person beschreibt, was der Agent tun soll. Auftrag: Ein Knopf startet den Auftrag aus der Konfiguration; eine Eingabe der Person wird angehängt. Optionen: `chat`, `auftrag` (Fach: Verhalten, Kernfeld) |

## Beispiele

### Beispiel 1: Wochenbericht auf Knopfdruck

```json
{ "type": "agent", "config": { "label": "Wochenbericht", "agent": "berichte", "mode": "auftrag", "instruction": "Erstelle den Wochenbericht für ${app.FIRMA} aus den Aufträgen dieser Woche.", "buttonLabel": "Bericht erstellen" } }
```

## Verwandte Elemente

- ai-chat – ein Modell ohne Werkzeuge im Gespräch
- council – mehrere Rollen beraten, ohne Werkzeuge
- agent-workspace – Agenten bauen und testen
