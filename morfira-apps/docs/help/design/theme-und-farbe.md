# Theme & Farbe (`theme-und-farbe`)

> Preset nach Domäne wählen, Akzentfarbe als Signal statt Dekor einsetzen — und alles muss im Dark-Mode lesbar bleiben.

## Überblick

Farbe ist Bedeutung, nicht Schmuck. Der Weg zu einem stimmigen Auftritt:

- **Jede App bekommt sofort ein Theme** (`set_app_theme`), gewählt aus den kuratierten Presets nach Domäne: Geschäft/Finanzen → `corporate-blue`, Daten/Reporting → `clear-teal`, Betrieb/Monitoring → `dark-technical`, Gesundheit/Nachhaltigkeit → `fresh-green`, Fertigung/Logistik → `warm-amber`, Wissen/KI → `calm-violet`.
- **Eigene Hexwerte nur, wenn die Nutzerin eine Markenfarbe nennt** — dann als Akzent über dem nächstliegenden Preset, nicht als frei erfundene Palette.
- **Die Akzentfarbe ist ein Signal:** primäre Aktion, aktiver Zustand, Markierung. Wenn alles akzentfarben ist, ist nichts mehr wichtig.
- **Semantische Farben nicht umdeuten:** Rot bleibt Fehler/Gefahr, Grün bleibt Erfolg, Gelb/Amber bleibt Warnung — auch in Status-Elementen und Tabellen-Badges.
- **Dark-Mode mitdenken:** Die Presets bringen dafür einen **zweiten** Akzent mit (`accentDark`) — eine Farbe, die auf Weiß trägt, kann auf der dunklen Fläche durchfallen. Wer eigene Werte setzt, prüft beide Modi im Erscheinungsbild-Editor: Er zeigt sie nebeneinander und rechnet den Kontrast aus. Reines Schwarz/Weiß als Fläche vermeiden.
- **Der Grundton bestimmt mehr als der Akzent:** `neutral` (Schiefer, Grau, Zink, Stein) legt Flächen, Text und Rahmen fest — das ist der Teil, der eine App wirklich anders aussehen lässt. Der Akzent setzt nur Zeichen.
- **Der Tabellen-Stil gehört auf die App, nicht an jede Tabelle:** Zeilenhöhe, Zebra, Trennlinien, Kopfzeile und bündige Ziffern werden einmal gesetzt und vererbt; ein einzelnes Element darf abweichen.
- **Icons sparsam und konsistent:** ein Icon-Stil, Icons nur, wo sie schneller sind als das Wort (Aktionen, Status) — nicht vor jedem Label eins.
- **Die Optik-Generation entscheidet, welche Plattform-Vorgaben gelten** (`generation` im Theme): Eine App ohne Angabe bleibt bei 1 und sieht aus wie an dem Tag, an dem sie gebaut wurde; eine neu angelegte App beginnt bei der aktuellen Generation. Eine bestehende App stellt im Erscheinungsbild-Editor um („Auf die aktuelle Optik umstellen“) und zurück — der Editor sagt, was sich dabei sichtbar ändert. `set_app_theme` lässt sie stehen, wenn der Aufruf sie nicht nennt.
- **Ab Generation 2 trägt der Akzent die ganze App:** Speichern-Knöpfe, Verweise, gewählte Zeilen, Fokusringe, aktive Reiter und Diagramme ohne eigene Farben nehmen die Akzentfarbe statt eines festen Blaus. Als Schrift (Verweis, Reiter) wird der Akzent so abgestuft, dass er 4,5:1 erreicht. Darum Diagramm- und Knopffarben **nicht** von Hand setzen — eine gesetzte Farbe gewinnt immer und bleibt beim nächsten Theme-Wechsel stehen.
- **Ab Generation 2 hat jede Seite eine Überschrift:** Beginnt sie nicht mit einem Kopf (ein Seitenkopf `page-header` oder ein Text mit Überschrift oben links), setzt die Plattform den Seitentitel darüber — abschaltbar je Seite („Überschrift zeigen“). Mehr in `design.seiten-anatomie`.
- **Ab Generation 2 stehen Datenflächen auf einer Karte:** Tabellen, Diagramme, Reiter, Kacheln, Formulare, Kalender und Aufgabenlisten tragen dieselbe Abschnittskarte mit Titelzeile auf dem eingesenkten Seitengrund. Der Tabellen-Stil der App (Kopfzeile, Zebra) wird erst auf dieser Fläche sichtbar; die Tabellen-Optik `card` ist darin überflüssig. Abwählbar je Element („Als Karte zeigen“).
- **Ab Generation 2 gibt es einen Stil** (`stil` im Theme, ein Regler mit zwei fertigen Belegungen): **`sachlich`** (Vorgabe — Rahmen, knappe Rundung, ruhiger Grund) für dichte Arbeitsanwendungen: Disposition, Buchhaltung, Lager, Stammdaten; **`weich`** (Schatten statt Rahmen, runde Ecken und Plaketten, getönter Seitengrund, etwas größere Titel und Abstände) für kundennahe, ruhige Oberflächen: Termine, Beratung, Portale. Im Zweifel `sachlich`. Der Stil ist unabhängig vom Preset — ein Preset stellt ihn nie um. Kopf, Linien und Hover der Tabellen folgen ab Generation 2 dem Grundton der App.

## Voraussetzungen & Grenzen

- Presets sind kuratiert und gegen appThemeSchema validiert — geratene Hexwerte umgehen die Kuratierung und landen schnell bei unlesbarem Kontrast.
- Ein Theme je App, nicht je Seite: Wechselnde Farbwelten innerhalb einer App lesen sich als Bruch.
- Die Kaskade ist Instanz → App → Element. Was eine App nicht selbst setzt, erbt sie — „nicht gesetzt" heißt erben, nicht „aus".
- Freies CSS gibt es nicht: Farben, Schrift und Tabellen-Stil kommen aus geprüften Werten, nie aus Rohtext.
- Die Optik-Generation gehört der App und wird nicht von der Instanz geerbt; Verwaltungsseiten und die festen Bestandteile (Core-Verwaltung, Wissen) bleiben bei 1. Eine App wird nur umgestellt, wenn jemand es will — nie nebenbei.
- Der Stil gehört wie die Generation der App (keine Instanz-Vorgabe) und wirkt erst ab Generation 2; in einer App der Generation 1 bleibt er ohne Wirkung. Werte gibt es nur zwei — keine Einzelwerte für Rundung, Schatten oder Schriftgrößen.

## Beispiele

### Beispiel 1: Tabellen-Stil für die ganze App

Alle Listen dieser App eng, mit Linien und bündigen Zahlen:

```jsonc
// theme.table gilt für jede Tabelle der App; ein Element darf abweichen
{ "density": "compact", "table": { "grid": "both", "numberFont": "tabular" } }
```

### Beispiel 2: Preset plus Markenakzent

Die Nutzerin nennt „unser Grün ist #1B7F4D":

```jsonc
// set_app_theme: Preset trägt die Palette, der Markenwert nur den Akzent
{ "preset": "fresh-green", "accent": "#1B7F4D" }
```

## Tipps & Stolperfallen

- Im Zweifel `corporate-blue` — es ist die neutralste Wahl und wirkt nie falsch.
- Status-Farben kommen aus den Status-/Badge-Konfigurationen der Elemente, nicht aus dem App-Theme.
- Nach dem Theme-Wechsel eine daten-dichte Seite ansehen (Tabelle mit Badges): Dort zeigt sich zuerst, ob Kontraste tragen.
- Der Erscheinungsbild-Editor zeigt hell und dunkel nebeneinander und prüft die Lesbarkeit nach WCAG AA — ein Blick dorthin ersetzt das Raten.
- `check_app` meldet einen zu schwachen Akzent unter `appearance`; im Seiten-Editor steht derselbe Befund in der Problemliste.

## Verwandte Elemente

- design/seiten-anatomie
- design/feinschliff
- element/status
- element/table
