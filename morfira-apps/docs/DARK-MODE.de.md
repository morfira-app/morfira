[English](DARK-MODE.md) · **Deutsch**

# Dark-Mode — verbindliches Mapping & Ausnahmen (Regel 19b)

> Aus `CLAUDE.md` (Coding-Regel 19b) hierher verschoben (2026-07-02). Die Kurzregel steht in
> `CLAUDE.md`; hier das vollständige Farb-Mapping, die semantischen Tokens und die Ausnahmen.

19a. **Builder-Shells UI-identisch halten (verbindlich).** Die vier Editor-Seiten **Page-Builder** (`EditorShell`), **Aktionen** (`ActionBuilderShell`), **Berichte** (`ReportBuilderShell`) und **Workflows** (`WorkflowBuilderShell`) bieten dem Nutzer **dieselbe** UI-Erfahrung und müssen optisch deckungsgleich bleiben. Gemeinsames, einzuhaltendes Layout: **Toolbar oben über die volle Breite** (Titel/Steuerung links, Dirty-Indikator + identischer Speichern-Button rechts, Historie-Toggle gleich gestaltet) → darunter `[Objektliste links (`*ManagerBar`, `w-52`) | Mitte (Canvas + Baustein-Palette unten) | Eigenschaften-Panel rechts (`w-72`, weiß)]`. Die **Manager-Bars** teilen Header-, „Neu"- und Listen-Item-Optik; die **Baustein-Paletten** (`EditorToolbox`/`BlockPalette`/FlowEditor-Palette) teilen Kachelgröße, Schriftgrößen/-stärken, `grid grid-cols-5`, Header- und Footer-Stil sowie das `max-h-56`-Höhenlimit. Eine Änderung an Chrome/Layout/Tile-Stil eines Builders wird **im selben Schritt** in den anderen dreien nachgezogen — kein Builder darf optisch divergieren. **Strukturell durchgesetzt:** das geteilte `features/builder-shell/BuilderShellLayout.tsx` liefert Rahmen, Toolbar-Chrome (Titel-/Steuer-Slot · Dirty-Indikator · identischer Speichern-Button), Fehlerleiste, die Spalten-Hüllen (`BuilderManagerColumn`/`BuilderPropertiesColumn`/`BuilderFullBleedPanel`) sowie die Toolbar-Bausteine `BuilderToolbarToggle`/`BuilderToolbarDivider`; alle vier Shells komponieren **diese** Hülle und liefern nur ihre builder-spezifischen Steuer-Elemente (`toolbarStart`) + Editor-Körper. Chrome-Änderungen am Layout wirken damit automatisch auf alle vier — ein neuer Builder-artiger Editor nutzt `BuilderShellLayout`, baut kein eigenes Chrome nach.

## Dokumentierte Ausnahmen (bewusst hell in beiden Farbschemata)

Nicht jede helle Fläche ist ein Versäumnis. Diese bleiben hell, weil sie **kein UI-Element sind,
sondern ein Abbild von Papier** — der Berichts-Editor zeigt, wie das erzeugte PDF aussieht, und
ein PDF ist weiß, unabhängig vom gewählten Farbschema. Ein dunkles Blatt hier wäre keine
Anpassung, sondern eine Falschaussage über das Ergebnis.

| Stelle | Warum hell |
|---|---|
| `report-builder/ReportCanvas.tsx` — das Blatt (`bg-white`) | Vorschau des A4-Bogens; der Rahmen ringsum ist dark-mode-fähig. |
| `report-builder/ReportBlockView.tsx` — Block-Darstellungen auf dem Blatt | Liegen **auf** dem Blatt: Tabellenzeilen, Platzhalter-Rahmen, Bildkästen. |
| `admin/WurzelAushang.tsx` — der Aushang „Diesem Server vertrauen“ | Ein Blatt zum Drucken (ADR 0584): QR-Code und Fingerabdruck schwarz auf weiß, auch am Bildschirm so, wie es aus dem Drucker kommt. |

Seit ADR 0096 gilt das auch für das **Erscheinungsbild**: Der Bericht bekommt Akzent, Grundton und
Tabellen-Stil der App mit, löst sie aber **immer hell** auf (`reportPalette`). Ein dunkles Blatt
wäre keine Anpassung an das Farbschema, sondern eine Falschaussage über das Ergebnis — dieselbe
Begründung, aus der die Vorschau hier steht.

Der Wächter `dark-mode-coverage.test.ts` führt genau diese Dateien als Ausnahmeliste. Wer eine
weitere Ausnahme braucht, trägt sie **hier mit Begründung** ein und erst dann dort — eine
Ausnahmeliste ohne Begründung wird sonst zur Sammelstelle für Vergessenes.

## Token statt Handpaar (Stand der Migration)

Die semantischen Tokens (`bg-surface*`, `text-content*`, `border-edge*` — Definition in
`index.css`, Kaskade ADR 0091) sind nicht nur bequemer als `bg-white dark:bg-gray-800`: Sie sind
die einzige Art, das Mapping **jedes Mal gleich** zu treffen. Von Hand entstanden in den
Verwaltungsseiten drei Grautöne für dieselbe Rolle (`text-gray-900`/`-800`/`-700` für den
Primärtext) und Paare, die keiner Stufe folgten (`bg-gray-50 dark:bg-gray-700`).

**Migriert (ADR 0098, Phase 6):** `features/admin/` ohne die vier Editoren — also alle
Verwaltungsseiten, ihre Dialoge und die Konsole. Dort ist ein kanonisches Hell/Dunkel-Paar von Hand
jetzt ein Testfehler; der Wächter nennt in seiner Meldung das Token, das gemeint war.

**Noch offen (Folge-Arbeit):** die vier Builder (`flow-builder`, `report-builder`, die
`*BuilderShell`/`*ManagerBar`/`*StepFields`-Familien) und der Rest der Anwendung außerhalb von
`features/admin/`. Der Wächter ist bewusst auf den migrierten Bereich begrenzt — eine Prüfung, die
am ersten Tag dreihundert Treffer meldet, wird abgeschaltet statt befolgt. Wer einen weiteren
Bereich migriert, erweitert `MIGRIERT` in `dark-mode-coverage.test.ts` im selben Schritt.

Eine Stelle bleibt bewusst ohne Token, weil es für sie keines gibt: der solide dunkle
Sekundär-Knopf im HTTP-Connector-Dialog (`bg-gray-700 text-white`, in beiden Schemata gleich).

## Die Shell (ADR 0537)

Menüspalte, App-Leiste, Verwaltungsmenü, Instanz-Symbol, fester Einstieg von Wissen und Kopfzeile
lesen ihre Farben aus einem **eigenen** Block in `index.css`: 19 Rollen `--shell-*` und 11 Rollen
`--kopf-*`, als Utilities `bg-shell-spalte`, `text-kopf-symbol` usw. Sie sind kein Teil des Kanons
oben, weil die Shell der Instanz gehört und das Erscheinungsbild einer App sie nie setzt. Die
Belegung heißt „Klassisch“ und ist der Stand vor ADR 0537: die dunkle Spalte `gray-800`/`gray-900`,
die Leiste `gray-900`/`black`, die Kopfzeile `white`/`gray-800`. Die vollständige Zuordnung Rolle →
Stufe steht im Wächter `features/shell/__tests__/shell-tokens.test.ts`; er verbietet zugleich feste
Grau-, Weiß- und Schwarz-Stufen in den Shell-Dateien.

Seit ADR 0538 kommen Rahmen (`--shell-rahmen`), Inhaltsfläche (`--shell-flaeche-*`) und der aktive Eintrag
(`--shell-marke`, `--shell-aktiv`) dazu. Im Rahmen zeigen die `--kopf-*`-Rollen der Kopfzeile auf die
der Spalte — die Kopfzeile ist dann in beiden Schemata dunkel, ihre Popover nicht.

Seit ADR 0540 kann ein Kasten mit `data-shell-schema="light|dark"` die Rollen seines Schemas selbst
setzen, unabhängig vom Schema der Seite. Das nutzt die Vorschau im Erscheinungsbild-Editor (`ShellBild`),
die hell und dunkel nebeneinander zeigt. Die Rubrik `--shell-leise` steht dunkel auf der Mitte von
`gray-400` und `gray-500` (5,6 : 1 auf `gray-950`); den Kontrast aller Stile prüft `checkShellContrast`.

Texturen (ADR 0541) haben keine Dark-Variante in CSS: `resolveShell` liefert die Musterfarbe je Schema
(`--shell-textur-tinte`, `--shell-koernung-tinte`) — auf dunkler Spalte hell, auf heller dunkel bzw. im Akzent.

## Die Farbe der Instanz-Ebene (ADR 0432)

Die Instanz-Ebene der Verwaltung trägt statt der App-Akzentfarbe ein eigenes Token-Paar, definiert
in `index.css` in einem eigenen Block neben dem Kanon (es ist kein Ton der Neutral-Reihe und wird vom
Erscheinungsbild nie gesetzt):

| Token / Utility | Hell | Dunkel | Kontrast |
|---|---|---|---|
| `--instance-accent` / `bg-instance-accent` | blue-700 | blue-400 | als Schrift auf `--surface`: 6,8:1 hell, 5,6:1 dunkel |
| `--instance-accent-contrast` / `text-instance-accent-contrast` | white | gray-900 | auf dem Akzent: 6,8:1 hell, 6,7:1 dunkel |

`data-verwaltung-ebene="instanz"` an Menü- und Inhaltsspalte der `AppShell` setzt dort
`--app-accent`/`--accent-contrast` auf diese Werte; alles, was die Akzentfarbe ohnehin liest
(aktive Einträge, Umschalter, Reiterleiste), färbt sich damit um.
