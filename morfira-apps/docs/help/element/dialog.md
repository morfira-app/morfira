# Dialog / Drawer (`dialog`)

> Ein Modal- oder Drawer-Fenster, das eingebettete Kind-Elemente über den Event-Bus ein- und ausblendet.

## Überblick

Rendert seine Kind-Elemente (Element-IDs in `config.children`, wie beim `container`) in einem Overlay — zentriert (`variant: modal`) oder als seitliches Panel (`variant: drawer`). Geöffnet und geschlossen wird über den **Event-Bus**: ein Button oder eine Tabellen-Row-Action feuert per `emit_event` den konfigurierten `openEvent`; ein optionaler `closeEvent` schließt ihn wieder. Backdrop-Klick, Escape und das ×-Symbol schließen ebenfalls. Solange geschlossen, rendert das Element nichts.

## Voraussetzungen & Grenzen

- Nebeneinander: `slotSpan` (1–12, Zwölftel der Fachbreite) **am Kind** setzen, z. B. ISBN 8 + Knopf 4, Autor 6 + Verlag 4 + Jahr 2. Ohne `slotSpan` steht jedes Kind voll breit in seiner Zeile; in einem schmalen Fach rücken die Kinder von selbst untereinander (ADR 0370).
- Die Kind-Elemente müssen auf der Seite existieren, dürfen aber **nicht zusätzlich im Layout** platziert werden (sonst erscheinen sie doppelt) — genau wie Container-Kinder.
- Zum Öffnen braucht es einen Auslöser: ein `button`/Row-Action mit `emit_event` und `eventName = openEvent`.
- „Schließen bei Erfolg": die Submit-Aktion des inneren Formulars emittiert per `emit_event`-Step den `closeEvent`.

## Optionen & Parameter

| Option | Schlüssel | Typ | Pflicht | Standard | Beschreibung |
|--------|-----------|-----|---------|----------|--------------|
| Titel | `config.title` | Text/Token | – | – | Steht in der Kopfzeile des Dialogs. (Fach: Inhalt, Kernfeld) |
| Kind-Elemente | `config.children` | JSON | – | – | Elemente im Dialog — sie stehen nicht zusätzlich im Seitenlayout. Im Editor über die Karte pflegen oder auf der Leinwand hineinziehen. Gespeichert als Array von Element-IDs, z. B. [12, 13]. (Fach: Inhalt, Kernfeld) |
| Stil | `config.variant` | Auswahl | – | `modal` | Optionen: `modal`, `drawer` (Fach: Darstellung) |
| Maximalbreite | `config.width` | Text | – | – | z. B. 32rem (Fach: Darstellung, fortgeschritten) |
| Öffnen bei Ereignis | `config.openEvent` | Text | – | `open-dialog` | Custom-Event-Name; ein Button/Row-Action öffnet den Dialog per emit_event mit diesem Namen. (Fach: Verhalten, Kernfeld) |
| Schließen bei Ereignis | `config.closeEvent` | Text | – | – | Optional: Custom-Event, das den Dialog schließt (z. B. von einer Submit-Aktion emittiert — schließt bei Erfolg). (Fach: Verhalten, fortgeschritten) |
| Öffnen bei Seiten-Parameter | `config.openIfParam` | Text | – | – | Beim Laden öffnen, wenn dieser Seiten-Param nicht leer ist (Edit-Flow: Row-Action navigiert mit ?<param>=…, Formular nutzt prefillFromParams). (Fach: Verhalten, fortgeschritten) |
| Beim Laden geöffnet | `config.openOnLoad` | Ja/Nein | – | `false` | (Fach: Verhalten, fortgeschritten) |

## Beispiele

### Beispiel 1: Bearbeiten-Drawer (Referenzname `edit_dialog`)

```json
{ "type": "dialog", "config": { "title": "Bearbeiten", "variant": "drawer", "openEvent": "open-edit", "closeEvent": "saved", "children": [42] } }
```

Ein Button mit `action.type = emit_event` und `eventName = open-edit` öffnet ihn; die Submit-Aktion des Formulars emittiert `saved` und schließt ihn. Ein Formular, das direkt in die Tabelle schreibt (ohne Aktion), schließt ihn mit `successEvent: "saved"` (ADR 0304).

## Verwandte Elemente

- container – Layout-Gruppe (immer sichtbar)
- button – Auslöser über `emit_event`
- record-form – typischer Inhalt eines Bearbeiten-Dialogs
