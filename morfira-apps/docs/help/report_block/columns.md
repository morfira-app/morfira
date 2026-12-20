# Spalten-Layout (`columns`)

> Ein mehrspaltiges Layout — je Spalte eine Liste von Blöcken nebeneinander.

## Überblick

Ordnet Blöcke nebeneinander an (z. B. zwei Unterschriften, Logo neben Adresse). `columns` ist eine Liste von Spalten, jede Spalte eine Liste von Leaf-Blöcken. Verschachtelte Spalten sind bewusst nicht möglich.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `columns` | `columns` | Liste<Liste> | – | `[]` | Je Spalte eine geordnete Liste von Blöcken (kein `columns`-Block darin). |
| `gap` | `gap` | Zahl | – | `12` | Spaltenabstand in pt (0–48). |

## Beispiele

### Beispiel 1: Zwei Unterschriften

```json
{
  "id": "b1",
  "type": "columns",
  "columns": [
    [ { "id": "b2", "type": "signature", "label": "Auftraggeber" } ],
    [ { "id": "b3", "type": "signature", "label": "Auftragnehmer" } ]
  ]
}
```

## Tipps & Stolperfallen

- In Spalten sind nur Leaf-Blöcke erlaubt — kein weiterer `columns`-Block.

## Verwandte Elemente

- signature – Unterschriftslinie
- keyValue – Feldpaare
