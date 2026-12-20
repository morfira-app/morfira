# Suche (`search`)

> Ein Suchfeld über die App-Datensätze (Record-Store) mit Trefferliste.

## Überblick

Durchsucht die in `collections` (kommagetrennt; leer = alle) genannten Tabellen der App und zeigt Treffer mit `displayField` als Titel. Mit `linkTemplate` navigiert ein Klick auf den Treffer — Tokens: `${record_key}`, `${collection}` und die Datenfelder.

## Voraussetzungen & Grenzen

- Sucht ausschließlich im App-Record-Store — externe Quellen (SQL-Connector/API) werden nicht durchsucht.
- Das Element publiziert keinen Wert für andere Elemente — es zeigt Treffer und navigiert; für „Suchbegriff filtert eine Tabelle" stattdessen ein Eingabe-Element mit Referenznamen verwenden.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Platzhalter | `config.placeholder` | Text/Token | – | – | z. B. Suchen … (Fach: Inhalt) |
| Tabellen | `config.collections` | Text | – | – | Kommagetrennt. Leer → alle Tabellen der App durchsuchen. (Fach: Daten) |
| Anzeigefeld | `config.displayField` | Text | – | – | Datenfeld, das je Treffer als Titel gezeigt wird (Default: record_key). (Fach: Daten) |
| Max. Treffer | `config.maxResults` | Zahl | – | `25` | (Fach: Ordnung) |
| Verlinkung | `config.linkTemplate` | Text/Token | – | – | Optionales Navigationsziel beim Klick auf einen Treffer. Tokens: ${record_key}, ${collection} und Datenfelder. (Fach: Verhalten, fortgeschritten) |

## Beispiele

### Beispiel 1: Kontaktsuche mit Sprung zur Detailseite

```json
{ "type": "search", "config": { "collections": "kontakte", "displayField": "name", "linkTemplate": "/kontakt?record_key=${record_key}" } }
```

## Verwandte Elemente

- table – gefilterte Liste
- saved-views – gespeicherte Filter
