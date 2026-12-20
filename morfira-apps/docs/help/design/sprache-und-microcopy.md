# Sprache & Microcopy (`sprache-und-microcopy`)

> Titel benennen das Ergebnis, Labels sind kurz und deutsch, Leerzustände sagen den nächsten Schritt — und nirgends steht Platzhaltertext.

## Überblick

Text ist Teil des Designs. Regeln, die eine App gebaut statt generiert wirken lassen:

- **Seitentitel benennen das Ergebnis**, nicht die Technik: „Offene Anträge", nicht „Antrags-Tabelle" oder „Seite 1".
- **Knöpfe tragen Verben** im Infinitiv: „Genehmigen", „Antrag stellen", „Exportieren" — nicht „OK", „Submit" oder Substantive.
- **Labels kurz und konsequent deutsch**, dieselbe Sache heißt überall gleich (nicht „Kunde" hier und „Klient" dort). Fachbegriffe der Nutzerin schlagen Techniksprache: „Tabelle" statt „Collection".
- **Leerzustände sind Wegweiser:** Eine leere Liste sagt, WARUM sie leer ist und WAS zu tun ist („Noch keine Anträge — der erste entsteht über ‚Antrag stellen‘."), nie nur „Keine Daten".
- **Zahlen mit Einheit und deutschem Format** (1.234,56 €; 12.03.2026) — das Format regelt die Spalten-/Feldkonfiguration, nicht der Text.
- **Nie Platzhalter ausliefern:** Kein „Lorem ipsum", kein „TODO", keine Beispiel-Kategorienliste, die der Fachlichkeit nicht entspricht. Lieber ein Feld weniger als ein erfundenes.

## Voraussetzungen & Grenzen

- Die Sprache der App ist die Sprache ihrer Nutzer — Feld-KEYS bleiben technisch (lowercase, `kunden_nr`), LABELS sind menschlich („Kunden-Nr.").
- Ein KI-Klassifikations-Prompt in einer Action zählt auch als Microcopy: echte Kategorien der Fachlichkeit, nie Beispielwerte stehen lassen.

## Beispiele

### Beispiel 1: Leerzustand mit nächstem Schritt

Der Unterschied zwischen Sackgasse und Wegweiser:

```jsonc
// ✗ "Keine Daten."
// ✓ als emptyText der Tabelle:
{ "options": { "emptyText": "Noch keine Anträge — der erste entsteht über ‚Antrag stellen‘." } }
```

## Tipps & Stolperfallen

- Titel-Test: Würde die Nutzerin den Begriff am Telefon so sagen? Wenn nicht, umbenennen.
- Die Seiten-Hilfe (`update_page` mit `help`) ist der Ort für den EINEN erklärenden Absatz — nicht ein Dauertext-Element oben auf der Seite.
- Statuswerte so speichern, wie Anwender sie lesen — benannt wie die Fachlichkeit spricht: „Offen / In Arbeit / Erledigt", nicht „in_arbeit" oder „NEW / APPROVED_1" (Punkt 1 in `design.feinschliff`).

## Verwandte Elemente

- design/seiten-anatomie
- design/feinschliff
- element/text
- element/record-form
