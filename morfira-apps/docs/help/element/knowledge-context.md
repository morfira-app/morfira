# Wissen zum Kontext (`knowledge-context`)

> Zeigt die Notizen aus Morfira Core, die an dieser Tabelle, einem ihrer Felder oder dem gerade bearbeiteten Datensatz hängen — und legt neue mit diesem Anker an.

## Überblick

Das Wissen kommt dorthin, wo gearbeitet wird: Neben dem Auftrag steht, was zu diesem Auftrag, zur Dachart oder zur Tabelle notiert ist. Eine Notiz hängt über ihre Eigenschaft `data_ref` an Daten — jede Ebene ausgeschrieben, z. B. `app:dach`, `app:dach/auftraege`, `app:dach/auftraege/dachart` oder `app:dach/auftraege#A-1042`. Das Element zeigt zuerst die Notizen zum Datensatz (`recordKey`, token-fähig; leer = erste Zeile der Datenquelle), dann die zum Feld (`field`), dann die zur Tabelle (`collection`). Ein Klick klappt den Text auf, „In Wissen öffnen“ springt in die Wissen-App (`notePage`). „Notiz anlegen“ hängt die neue Notiz an den genauesten Kontext und öffnet sie dort zum Schreiben. Umbenennen von App, Tabelle oder Feld zieht die Anker mit.

## Voraussetzungen & Grenzen

- Braucht die App-Variablen `WISSEN_CONNECTOR` (HTTP-Connector zu Morfira Core, z. B. ein freigegebener globaler) und `WISSEN_COLLECTION` (Wissensbereich) — dieselben wie der Anwender-Assistent. Ohne sie sagt das Element, dass kein Wissen eingerichtet ist.
- Was jemand sieht und anlegen darf, entscheidet Morfira Core mit seiner Identität: Eine private Notiz eines Kollegen erscheint nicht.
- Gefragt werden darf nur nach Tabellen, die ein solches Element auf einer sichtbaren Seite zeigt — die Maske ist die Berechtigung.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Titel | `config.title` | Text/Token | – | – | Kopfzeile über der Liste. Leer = „Wissen dazu“. (Fach: Inhalt) |
| Tabelle | `config.collection` | Text | – | – | Die Tabelle, um deren Wissen es geht (z. B. auftraege). Gezeigt werden die Notizen, die an ihr, an einem ihrer Felder oder am gewählten Datensatz hängen. Eine Tabelle einer anderen App mit deren Schema davor (stammdaten.kunden). (Fach: Daten, Kernfeld) |
| Datensatz-Schlüssel | `config.recordKey` | Text/Token | – | – | Token für den Datensatz, an dem gerade gearbeitet wird — dann stehen seine Notizen zuerst, und „Notiz anlegen“ hängt die neue an ihn. Leer → erste Zeile der Datenquelle, sonst nur das Wissen zur Tabelle. (Fach: Daten, Kernfeld) |
| Feld | `config.field` | Text | – | – | Optional: ein Feld der Tabelle (z. B. dachart). Notizen zu diesem Feld stehen vor den übrigen, und eine neue Notiz ohne Datensatz hängt an ihm. (Fach: Daten) |
| Notiz anlegen erlauben | `config.allowCreate` | Ja/Nein | – | `true` | Knopf „Notiz anlegen“: legt eine Notiz mit Anker an und öffnet sie in der Wissen-App. Ob jemand schreiben darf, entscheidet Morfira Core. (Fach: Verhalten) |
| Seite der Notiz | `config.notePage` | Text | – | `/wissen/notizen` | Wohin „In Wissen öffnen“ führt; die Notiz kommt als ?note_id= dazu. Vorgabe: die Notizen-Seite der App „Wissen“. (Fach: Verhalten, fortgeschritten) |

## Beispiele

### Beispiel 1: Wissen zum Auftrag auf der Detailseite

```json
{ "type": "knowledge-context", "config": { "collection": "auftraege", "recordKey": "${params.nr}", "field": "dachart" } }
```

## Verwandte Elemente

- knowledge – Fragen an das Wissen
- record-history – Verlauf eines Datensatzes
