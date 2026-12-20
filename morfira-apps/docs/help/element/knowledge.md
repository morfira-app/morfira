# Wissens-Frage (`knowledge`)

> Beantwortet Fragen auf Basis hinterlegten Wissens (RAG in Morfira Core).

## Überblick

Stellt Fragen gegen ein RAG-Setup aus Morfira Core (`knowledgeBase`; leer = instanzweites Standardmodell) und zeigt die Antwort. `uploadActionId` erlaubt optional das Einreichen neuer Dokumente in die Wissensbasis über eine Aktion.

## Voraussetzungen & Grenzen

- Die Wissensbasis lebt in Morfira Core — befüllt über dessen Ingestion (bzw. die `uploadActionId`-Aktion), nicht über die Datenquelle des Elements.
- Die Antwort erscheint als Markdown. Zitiert sie eine Fundstelle als `[1]`, wird daraus ein Link — mit **Fundstelle verlinken auf** an die Notiz **und** den Abschnitt (`section=`), den der Notiz-Editor anspringt. Eine Datei-Quelle bleibt ohne Link; eine Nummer, die es nicht gibt, bleibt Text.
- Mit **Bewerten über Aktion** (`feedbackActionId`) stehen unter jeder Antwort 👍/👎. 👎 fragt „Was stimmt nicht?“ und, gibt es eine Belegnotiz, „Wie wäre es richtig?“ — nur mit dieser Angabe legt Core einen **Vorschlag an der Notiz** an, eingefügt am Ende des zitierten Abschnitts. Die Aktion ruft Cores `/api/v1/notes/answer-feedback` über einen Connector mit `forwardEndUser`.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Titel | `config.title` | Text/Token | – | – | Überschrift über der Wissensansicht. (Fach: Inhalt, Kernfeld) |
| Platzhalter | `config.placeholder` | Text/Token | – | – | (Fach: Inhalt, fortgeschritten) |
| Leertext | `config.emptyText` | Text/Token | – | – | (Fach: Inhalt, fortgeschritten) |
| Wissensbasis (Core-Setup) | `config.knowledgeBase` | core-model | – | – | RAG-Setup in Morfira Core wählen (leer = instanzweites Standardmodell). (Fach: Daten, Kernfeld) |
| Temperatur | `config.temperature` | Zahl | – | – | 0–1; niedriger = faktentreuer. (Fach: Daten, fortgeschritten) |
| Maximale Höhe | `config.maxHeight` | Text | – | `400px` | z. B. 400px (Fach: Darstellung, fortgeschritten) |
| Hochladen über Aktion | `config.uploadActionId` | Zahl | – | – | Aktion, die eine hochgeladene Datei in die Wissensbasis aufnimmt (z. B. load_resource + http_request an Cores Ingestion). Leer = kein Upload. (Fach: Verhalten, fortgeschritten) |
| Ernten über Aktion | `config.harvestActionId` | Zahl | – | – | Aktion, die aus der letzten Antwort einen Notiz-Entwurf macht (Cores /api/v1/notes/harvest). Leer = kein Knopf. (Fach: Verhalten, fortgeschritten) |
| Fundstelle verlinken auf | `config.sourceLinkPrefix` | Text | – | – | Adresse, an die die Notiz-Kennung angehängt wird, dazu section=<Abschnitt> — der Notiz-Editor springt an die Überschrift. Tokens erlaubt — ${app.APP_SLUG} ist das Kürzel dieser App. Leer = Fundstellen werden genannt, aber nicht verlinkt. (Fach: Verhalten, fortgeschritten) |
| Bewerten über Aktion | `config.feedbackActionId` | Zahl | – | – | Aktion, die 👍/👎 an Core gibt (/api/v1/notes/answer-feedback). Sie bekommt rating, session_id, message_no, setup, question, comment, correction, document_id und heading. Ein 👎 mit der richtigen Angabe wird ein Vorschlag an der Belegnotiz. Leer = keine Bewertung. (Fach: Verhalten, fortgeschritten) |

## Beispiele

### Beispiel 1: Handbuch-Frage

```json
{ "type": "knowledge", "config": { "title": "Frage zum Handbuch", "temperature": 0.2 } }
```

## Verwandte Elemente

- ai-chat – freier Chat
- ai-summary – Zusammenfassung
