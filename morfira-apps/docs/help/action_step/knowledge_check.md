# Wissen auf Widersprüche prüfen (`knowledge_check`)

> Lässt ein Modell die Abschnittspaare der Wissensbasis prüfen, die Morfira Core als möglichen Widerspruch vorgemerkt hat; das Urteil erscheint im Pflegebericht.

## Überblick

Der Prüflauf des inhaltlichen Gärtners. Morfira Core findet die Kandidaten **ohne Modell**: zwei Abschnitte, die sich ähneln und zur selben Sache verschiedene Werte nennen (Betrag, Prozent, Dauer, Maß, Uhrzeit, Menge — keine Daten). Dieser Schritt holt die noch nicht geprüften Paare über den Connector, legt jedes mit dem Text davor und danach einem Modell vor und gibt das Urteil zurück: **kein Widerspruch**, **Widerspruch** oder **veraltet** (mit der veralteten Seite). Core hält es am Inhalt beider Abschnitte fest — ändert jemand einen der beiden Texte, wird das Paar neu geprüft. Der Schritt ändert **nie** eine Notiz. Prüfen darf nur, wer bei Core zur Freigabe-Gruppe gehört; der Connector muss die Identität weiterreichen (`forwardEndUser`). Jedes Paar ist ein Modellaufruf und zählt im KI-Verbrauch als „Wissensprüfung“. Ohne eigenes Modell gilt das des Assistenten (Funktion `agent`). Ergebnis unter `${vars.resultKey}`: `checked`, `contradiction`, `outdated`, `none`, `failed` (ohne verwertbares Urteil, bleibt offen), `stale` (Text inzwischen geändert), `open` (danach noch ungeprüft), `truncated`.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| `httpConnectorId` | `httpConnectorId` | number | ja | – | HTTP-Connector zu Morfira Core (mit Identitäts-Weitergabe). |
| `collection` | `collection` | string | ja | – | Name der Wissens-Collection, token-aufgelöst (z. B. `${app.COLLECTION}`). |
| `limit` | `limit` | number | – | `10` | Höchstens so viele Paare je Lauf (1–20). |
| `resultKey` | `resultKey` | string | – | `pruefung` | Variable für die Zahlen des Laufs. |
| `model` | `model` | string | – | – | Modell, token-aufgelöst; leer ⇒ das Modell des Assistenten. Die App braucht die Freigabe des Modells. |

_Zusätzlich bei jedem Schritt verfügbar: `name` (Anzeigename im Flow), `onError` (`abort` = Lauf abbrechen · `skip` = Schritt überspringen · `retry` = erneut versuchen) und `retryMax` (Anzahl Wiederholungen bei `retry`)._

## Beispiele

### Beispiel 1: Zehn Paare prüfen und melden

```json
{ "type": "knowledge_check", "_httpConnectorName": "core-notes", "collection": "${app.COLLECTION}", "limit": 10, "model": "${app.PRUEF_MODELL}", "resultKey": "pruefung" }
```
Danach z. B. ein `notify` mit `${vars.pruefung.contradiction} Widersprüche, ${vars.pruefung.open} Paare offen`.

## Verwandte Elemente

- Pflegebericht der Wissens-App – zeigt die Befunde
- ai_generate – freier Text
