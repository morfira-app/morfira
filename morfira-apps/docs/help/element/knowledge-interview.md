# Interview (`knowledge-interview`)

> Die KI fragt, der Mensch antwortet: Ein Programm sucht in den Daten einer Tabelle, was sich nur mit Erfahrung erklären lässt, die KI stellt je Befund eine Frage, und jede Antwort wird eine Notiz an Feld oder Tabelle.

## Überblick

Firmenwissen bleibt ungeschrieben, weil Dokumentieren eine eigene Tätigkeit ist. Das Interview dreht die Initiative um. **Befunde ohne KI:** Ein Profiler liest eine Stichprobe der Tabelle (bis 5 000 Zeilen) mit der Leserolle ihrer App und meldet: Werte in anderer Form („21.10.18“ neben „21.10.2018“), Lücken in der Nummerierung, ein Datum, das sich häuft, Kürzel ohne erklärte Bedeutung, vereinzelte negative Zahlen, fast einmalige Werte mit Doppelten und Felder, die meist leer bleiben — höchstens zwölf je Durchgang. **Je Befund eine Frage:** Die KI formuliert in einem Aufruf zu jedem Befund genau eine Frage, mit Zahl oder Beispiel und nie eine, die man ohne Blick in die Daten stellen könnte. **Die Antwort ist die Notiz:** „Festhalten“ legt sie in den Worten der Person an, verankert am Feld (`data_ref`, wie „Wissen zum Kontext“), mit der Herkunft darunter. Eine beantwortete Frage erscheint beim nächsten Mal als „bereits beantwortet“.

## Voraussetzungen & Grenzen

- Braucht die App-Variablen `WISSEN_CONNECTOR` und `WISSEN_COLLECTION` und eine konfigurierte KI; die App „Wissen“ bringt das Element unter Notizen → Interview mit.
- Gefragt wird nur über Tabellen, die die Person sehen darf (Rolle in der App, Tabelle auf einer ihrer Seiten); auf einer Seite, die sie nur lesen darf, gibt es kein Interview. Eine feste Tabelle am Element lässt nur Fragen zu ihr zu.
- Werte vertraulicher Felder (Datenmodell: personenbezogen oder vertraulich) liest der Profiler nicht — dort zählt er nur, wie oft das Feld gefüllt ist. Jeder Durchgang ist ein KI-Aufruf (Verbrauchsart „Interview“); der Datenschutz für externe Modelle gilt wie überall.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Titel | `config.title` | Text/Token | – | – | Kopfzeile über dem Interview. Leer = „Interview“. (Fach: Inhalt) |
| Tabelle | `config.collection` | Text/Token | – | – | Die Tabelle, über die gefragt wird (z. B. auftraege). Leer = die Person wählt unter allen Tabellen, die sie sehen darf. Eine feste Tabelle lässt nur Fragen zu ihr zu. (Fach: Daten, Kernfeld) |
| App der Tabelle | `config.app` | Text/Token | – | – | Kürzel der App, der die Tabelle gehört. Leer = diese App. (Fach: Daten) |
| Modell der Fragen | `config.aiModel` | core-model | – | – | Leer = Standardmodell der Funktion „Erzeugen“. Tokens erlaubt; eingesetzt wird am Server. Die Fragen hängen vor allem an den Befunden, nicht am Modell — ein kleines genügt. (Fach: Verhalten, fortgeschritten) |
| Seite der Notiz | `config.notePage` | Text/Token | – | `/wissen/notizen` | Wohin „In Wissen öffnen“ nach dem Festhalten führt; die Notiz kommt als ?note_id= dazu. Tokens wie ${app.APP_SLUG} werden aufgelöst. (Fach: Verhalten, fortgeschritten) |

## Beispiele

### Beispiel 1: In der Wissen-App, Tabelle aus der Adresse

```json
{ "type": "knowledge-interview", "config": { "app": "${params.app}", "collection": "${params.table}", "notePage": "/${app.APP_SLUG}/notizen" } }
```

### Beispiel 2: In einer Fach-App, feste Tabelle

```json
{ "type": "knowledge-interview", "config": { "collection": "auftraege" } }
```

## Verwandte Elemente

- knowledge-coverage – Wissen in den Apps
- knowledge-context – Wissen zum Kontext
