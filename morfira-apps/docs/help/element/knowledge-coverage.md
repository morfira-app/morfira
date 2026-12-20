# Wissen in den Apps (`knowledge-coverage`)

> Zeigt je Tabelle, wie viel Wissen aus Morfira Core an ihr, ihren Feldern und Datensätzen hängt — und welche Anker auf eine App, Tabelle oder ein Feld zeigen, die es nicht mehr gibt.

## Überblick

Die Übersicht für die Pflege des Wissens: Oben steht, wie viele Tabellen überhaupt Wissen haben („7 von 12 Tabellen haben Wissen“), darunter je App jede Tabelle mit der Zahl ihrer Notizen, den Feldern mit Wissen und den Datensätzen mit Wissen. „Nur Tabellen ohne Wissen“ zeigt, wo eine Notiz fehlt. Darunter die **Anker ohne Ziel**: Eine Notiz hängt über ihre Eigenschaft `data_ref` an einer App, Tabelle oder einem Feld (`app:dach/auftraege/dachart`), die es nicht mehr gibt — meist, weil umbenannt wurde, als Morfira Core nicht erreichbar war. Jeder Befund nennt die Notizen; ein Administrator kann den Anker an eine vorhandene Stelle derselben Ebene hängen. Ein Datensatz-Anker gilt nie als tot: Ein gelöschter Auftrag macht das Wissen über den Kunden nicht falsch.

## Voraussetzungen & Grenzen

- Braucht die App-Variablen `WISSEN_CONNECTOR` und `WISSEN_COLLECTION` — dieselben wie der Anwender-Assistent; die App „Wissen“ bringt sie mit.
- Gezählt wird, was die Person in Morfira Core sehen darf, und gezeigt werden nur Tabellen aus Apps, in denen sie eine Rolle hat, und dort nur die, die eine ihrer sichtbaren Seiten zeigt.
- Umhängen ist dem Administrator vorbehalten: Es schreibt in jede Notiz mit diesem Anker, auch in private und solche im Papierkorb — wie das Umbenennen selbst.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Titel | `config.title` | Text/Token | – | – | Kopfzeile über der Übersicht. Leer = „Wissen in den Apps“. (Fach: Inhalt) |
| Seite der Notiz | `config.notePage` | Text/Token | – | `/wissen/notizen` | Wohin ein Klick auf eine Notiz mit totem Anker führt; die Notiz kommt als ?note_id= dazu, Tokens wie ${app.APP_SLUG} werden aufgelöst. Vorgabe: die Notizen-Seite der App „Wissen“. (Fach: Verhalten, fortgeschritten) |
| Seite des Interviews | `config.interviewPage` | Text/Token | – | – | Seite mit einem Interview-Element. Gesetzt, führt je Tabelle „Interview führen“ dorthin, mit ?app= und ?table=. Leer = kein Link. (Fach: Verhalten, fortgeschritten) |

## Beispiele

### Beispiel 1: Auf der Pflege-Seite der Wissen-App

```json
{ "type": "knowledge-coverage", "config": { "notePage": "/wissen/notizen" } }
```

## Verwandte Elemente

- knowledge-context – Wissen zum Kontext
