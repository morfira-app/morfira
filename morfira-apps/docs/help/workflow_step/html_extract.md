# Webseite auslesen (`html_extract`)

> Liest eine HTML-Seite über Selektoren zu **Zeilen** — deklarativ, ohne Browser.

## Überblick

Der überwiegende Teil dessen, wofür man nach Browser-Automatisierung ruft, ist eine statische Seite hinter einem Link: eine Preisliste, ein Verzeichnis, eine Ergebnistabelle. `rowSelector` benennt die sich wiederholende Einheit (leer ⇒ eine Zeile aus dem ganzen Dokument), `fields` bildet Feldnamen auf Selektoren ab. Ein Selektor liest den **Text** (`td.name`), ein **Attribut** (`td.name a@href`) oder ein Attribut der Zeile selbst (`@data-id`). Adress-Attribute werden gegen `baseUrl` absolut gemacht. **Die Seite holt der Schritt nicht selbst** — davor gehört `http_request` (Header, Auth, SSRF-Schutz, Größengrenze).

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `sourceKey` | `sourceKey` | string | ja | – | Variable mit dem HTML (Punkt-Pfade erlaubt, z. B. `antwort.body`). |
| `rowSelector` | `rowSelector` | string | – | – | Die sich wiederholende Einheit; leer ⇒ eine Zeile. |
| `fields` | `fields` | object | ja | – | Feldname → Selektor (`sel` · `sel@attr` · `@attr`). |
| `baseUrl` | `baseUrl` | string | – | – | Basis für relative Adressen (token-aufgelöst). |
| `resultKey` | `resultKey` | string | ja | – | Variable für das Zeilen-Array. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`). Im Workflow dazu `logText`: eine Protokollzeile für Anwender (Token-Vorlage, nach dem Schritt aufgelöst) — sie erscheint im Protokoll des Laufs in „Meine Aufgaben“ und in der Status-Matrix; Rohausgaben sehen Anwender nie._

## Beispiele

### Beispiel 1: Preisliste einer Seite auslesen

```json
{ "type": "html_extract", "sourceKey": "antwort.body", "rowSelector": "table tbody tr", "fields": { "name": "td.name", "link": "td.name a@href", "preis": "td.preis" }, "baseUrl": "${vars.seiteUrl}", "resultKey": "artikel" }
```

## Tipps & Stolperfallen

- Ein fehlendes Element ergibt `null`, kein leeres Feld — der Unterschied zwischen „nicht da" und „leer" bleibt erhalten.
- Skript- und Style-Inhalte fließen **nicht** in den Text ein.
- Seiten, die ihren Inhalt erst per JavaScript aufbauen oder eine Anmeldung verlangen, erreicht dieser Schritt nicht — dafür ist ein echter Browser nötig, und der gehört außerhalb des Backend-Prozesses.

## Verwandte Elemente

- http_request – Seite holen
- transform – Zeilen umformen
