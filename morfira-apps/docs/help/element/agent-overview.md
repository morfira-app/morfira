# Agenten-Übersicht (`agent-overview`)

> Eine Kachel je Agent: Zustand, letzter und nächster Lauf, was wartet, Tageslimit — mit Pausieren und Abbrechen.

## Überblick

Zeigt die Agenten des Core, die die angemeldete Person **verantwortet oder verwaltet**, als Kacheln. Jede Kachel nennt den Zustand (aktiv, pausiert, aus), wie weit der Agent von selbst handelt (liest nur, schlägt vor, handelt mit Freigabe, handelt nach Regeln — abgeleitet aus seinen Werkzeugen und Regeln, nicht einstellbar), den letzten Lauf mit seinem Ausgang, den nächsten Lauf, der von selbst startet, die Läufe im Zeitraum mit dem Anteil der Eingriffe, offene Aufgaben und das Tageslimit. Der Punkt links oben fasst es zusammen: rot nach einem fehlgeschlagenen Lauf, gelb, wenn eine Freigabe oder eine Rückfrage wartet oder der Agent pausiert ist, sonst grün; Kacheln, die jemanden brauchen, stehen vorn.

**Was man von hier tut:** einen Agenten **pausieren** oder fortsetzen — auch wer ihn nur verantwortet, hält so seinen Zeitplan an —, einen **laufenden Lauf abbrechen** und in den **Arbeitsplatz** springen. Wartet eine Freigabe oder eine Rückfrage des Agenten, führt die Kachel in die **Aufsicht**: Entschieden und geantwortet wird dort — eine Freigabe auch mit korrigierten Werten —, gebaut im Arbeitsplatz. Dieses Element zeigt und hält an. Hat ein Mensch dasselbe Werkzeug oft freigegeben und nie abgelehnt, schlägt die Kachel eine Freigabe-Regel vor und führt zu den Regeln des Agenten; anlegen und die Bedingungen setzen muss man sie selbst. Die Rückmeldungen auf seine Ergebnisse (hilfreich oder nicht) stehen ebenfalls dort.

**Auswahl als Wert:** Ein Klick auf den Namen wählt den Agenten; er steht dann in `${page.elements.<ref>.value.agent}`. Eine Tabelle mit der Datenquelle `agent-runs` und diesem Token als `agent` zeigt daneben seine Läufe — ohne Auswahl die aller Agenten.

Die Seite **Seiten verwalten** legt mit „Agenten-Cockpit“ eine fertige Seite an: Kennzahlen, diese Übersicht, Läufe je Tag und die letzten Läufe.

## Voraussetzungen & Grenzen

- Wer was sieht, entscheidet der Server bei jedem Aufruf: Agenten, die die Person verantwortet oder deren App sie verwaltet, und ihr eigener persönlicher Agent. Wer nichts davon ist, sieht keine Kachel.
- Abbrechen kann, wer den Lauf gestartet hat oder den Agenten verantwortet — der Verwalter der App sieht, dass etwas läuft, bricht es aber nicht ab.
- Der nächste Lauf steht nur da, wo wirklich einer startet: Zeitplan an, Agent aktiv und nicht pausiert, kein Not-Aus.
- Starten lässt sich ein Agent hier nicht — ein Lauf braucht einen Auftrag; dafür gibt es das Element `agent`.
- Setzt Morfira Core mit den Kennzahlen der Agenten voraus (Core ADR-113). Ohne Core bleibt das Element leer und sagt das.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Bezeichnung | `config.label` | Text/Token | – | – | Titel über den Kacheln. (Fach: Inhalt, Kernfeld) |
| Umfang | `config.scope` | Auswahl | – | `app` | Welche Agenten als Kacheln erscheinen. Jede Person sieht nur, was sie verantwortet oder verwaltet — der Umfang grenzt ein, er erweitert nichts. Optionen: `app`, `all` (Fach: Daten, Kernfeld) |
| Zeitraum in Tagen | `config.days` | Zahl | – | `30` | Über wie viele Tage Läufe und Eingriffe gezählt werden (höchstens 366). (Fach: Daten) |

## Beispiele

### Beispiel 1: Die Agenten dieser App, daneben die Läufe des gewählten

```jsonc
{ "element_type": "agent-overview", "ref_name": "agenten", "config": { "scope": "app", "days": 30 } }
{ "element_type": "table",
  "data_source": { "type": "agent-runs", "agent": "${page.elements.agenten.value.agent}", "days": 14 } }
```

## Verwandte Elemente

- agent-workspace – Agenten bauen und testen
- agent – einen Agenten auf einer Seite laufen lassen
