# Agenten-Arbeitsplatz (`agent-workspace`)

> Agenten des Core bauen, testen und beobachten — links die Hierarchie, rechts der gewählte Agent mit Reitern statt JSON.

## Überblick

Zeigt die Agenten, die die angemeldete Person sehen darf, als Baum (Unteragenten eingerückt; ⏸ pausiert, ⏱ läuft nach Zeitplan, 💡 ein Vorschlag für die Arbeitsanweisung wartet). Ein Agent öffnet sich mit den Reitern **Steckbrief**, **Anweisung**, **Werkzeuge** (aus dem Katalog des Core; rot = wirkt nach außen und wartet immer auf eine Freigabe, für andere lässt sich die Freigabe zusätzlich verlangen; ganze MCP-Server; *Werkzeuge dieser App anschließen*), **Wissen & Team**, **Zeitplan & Grenzen**, **Ausgabe** (Feld-Editor für das Ausgabe-Schema), **Parameter** (welche Variablen Schritte, Elemente und persönliche Ableitungen setzen dürfen: fest, Auswahl, frei), **Testlauf** (live, abbrechbar; als **Probelauf** denkt und liest der Agent wie sonst, und was er ändern würde, wird mit Werkzeug und Argumenten aufgelistet statt getan — keine Freigabe, keine Vorlage in einer App, kein Gedächtnis-Eintrag) und **Läufe** (mit Werkzeug-Kette und der Rückmeldung am Ergebnis; „Wiederholen …“ startet einen Lauf mit geänderter Aufgabe neu, und der neue Lauf verweist auf den alten — das darf auch, wer den Lauf nur verantwortet oder gestartet hat). Ein Team-Agent mit Verantwortlichem kann diesen **fragen**, statt zu raten: Sein Lauf endet mit der Frage, sie erscheint in der **Aufsicht** und in der Glocke, und die Antwort setzt die Arbeit in einem neuen Lauf fort. Der Steckbrief nennt, wie weit der Agent von selbst handelt, und welche Werkzeuge nach außen wirken. **Geführt einrichten** legt einen Agenten in vier Schritten an: Ziel aus einer Vorlage (Mahnlauf, Bestellvorschlag, Wochenbericht), Werkzeuge der App anschließen, Zeitplan wählen, Probelauf ansehen — erst danach schaltet die Person den Zeitplan ein. **Wer was darf, entscheidet der Server:** Administratoren alles; App-Verwalter die Agenten ihrer App; jede Person ihre persönlichen Agenten — und, wenn der Administrator es erlaubt, das Ableiten eines eigenen Agenten aus einer **Vorlage**. Denselben Arbeitsplatz gibt es ohne Element unter **/agenten**.

## Voraussetzungen & Grenzen

- Setzt Morfira Core mit der Agenten-Brücke voraus (Core ADR-086).
- Einen Zeitplan schalten nur Menschen ein — ein Agent mit Zeitplan braucht einen Verantwortlichen.
- Die Kategorie eines Werkzeugs (Freigabe ja/nein) legt der Core fest; hier lässt sich Freigabe nur **zusätzlich** verlangen.
- Ein Probelauf arbeitet mit dem echten Modell und liest echte Daten — er kostet Kontingent, zählt aber nicht in die Kennzahlen des Agenten.
- Das Modell eines Agenten vergibt ein Administrator; ohne Modell lässt sich ein Agent anlegen und vorbereiten, aber nicht laufen lassen.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Nur Agenten dieser App | `config.app` | Text | – | – | Kürzel einer App: Der Arbeitsplatz zeigt dann nur ihre Agenten, und neue gehören ihr. Leer: alle Agenten, die die Person sehen darf. Was jemand bearbeiten darf, entscheidet der Server (Administratoren alles, App-Verwalter die Agenten ihrer App). (Fach: Daten, Kernfeld) |

## Beispiele

### Beispiel 1: Agenten einer App auf ihrer Verwaltungsseite

```json
{ "type": "agent-workspace", "config": { "app": "dach" } }
```

## Verwandte Elemente

- agent – einen Agenten auf einer Seite laufen lassen
- agent-overview – was die Agenten tun und was ansteht
