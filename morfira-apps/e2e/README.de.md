[English](README.md) · **Deutsch**

# E2E Smoke Tests (Playwright)

Browser-Smoke-Tests gegen die **laufende** App. Bewusst außerhalb von `apps/*`, damit sie von
vitest / `eslint src` / `turbo test` nicht aufgegriffen werden — Start nur explizit über
`pnpm test:e2e`.

## Voraussetzungen

1. **Browser einmalig installieren** (lädt Chromium in den Playwright-Cache):
   ```bash
   pnpm exec playwright install chromium
   ```
2. **Dev-Stack läuft** — DB + Backend (:3001) + Frontend (:5173). Z. B.:
   ```bash
   docker start morfira-db-dev
   set -a && . ./.env && set +a && pnpm exec turbo dev --env-mode=loose
   ```

## Ausführen

```bash
pnpm test:e2e
```

Konfiguration über Env (Defaults in Klammern):

- `E2E_BASE_URL` (`http://localhost:5173`) — Ziel-Frontend.
- `E2E_USER` / `E2E_PASS` (`admin` / `dev`) — Dev-Login.

## Abdeckung

`db-console.smoke.spec.ts` — Admin-DB-Konsole (ADR 0036):

- grafischer SQL-Builder mit **FK-Auto-Join** (ADR 0008, Stufe 2): zwei verknüpfte Tabellen auf den
  Canvas → JOIN-Bedingung wird aus dem Fremdschlüssel vorbefüllt, schema-qualifiziert.
- echte SQL-Fehlermeldung statt eines generischen 500 (unqualifizierte Tabelle).

Beide Prüfungen sind deterministisch (Schema `app` der internen Plattform-DB) und unabhängig von
vorhandenen Nutzdaten.

`table-features.smoke.spec.ts` — Tabellen-Element (ADR 0072–0076):

- **Funktions-Spalte** (ADR 0073): Die gespeicherte Rechenvorschrift hat beim Laden serverseitig
  gerechnet.
- **Kopf-Aggregat** (ADR 0076): steht über den Zeilen, der Fuß trägt weiterhin die Summe.
- **Ziehen-Griff** (ADR 0074): erscheint, sobald Sortierfeld und Standard-Aktion erreichbar sind.
- **Neue Filter** (ADR 0076): Mehrfachauswahl und Zeitstempel-Bereich sind gerendert, der
  Ja/Nein-Filter wirkt.
- **Layout serverseitig** (ADR 0075): Eine ausgeblendete Spalte bleibt in einem **frischen
  Browser-Kontext** ausgeblendet — der Gerätewechsel im Kern.

**Warum als Browser-Test:** Die Rechnungen dahinter deckt Vitest ab. Was dort nicht auffällt, ist
das Fehlen eines Griffs — verschwindet die Ziehen-Spalte oder liegt das Layout wieder im Browser,
bleiben alle Unit-Tests grün.

Der Test legt seine Daten selbst an (Collection `e2e_tabelle`, Vorschrift `e2e_betrag_doppelt`,
Seite `e2e-tabelle`) und räumt sie in `afterAll` wieder weg — er läuft damit auch gegen eine
befüllte Dev-DB, ohne vorhandenen Bestand zu berühren.

`table-schreibziel.smoke.spec.ts` — SQL lesen, in eine Tabelle schreiben (ADR 0228):

- Eine Tabelle mit SQL-Quelle (Join + Rechenspalte) und `options.editing.targetCollection`: Zelle per
  Doppelklick bearbeiten und „Neue Zeile" anlegen; danach lädt die **Abfrage** neu (Rechen- und
  Join-Spalte stimmen), und beide Schreibvorgänge stehen in der Zieltabelle.
- Im Seiten-Builder zeigt „Schreibt in Tabelle" die Wahl, ohne Befund; ohne Wahl erscheint der
  Vorschlag aus dem ersten `FROM` und setzt das Ziel erst auf Klick.

Eigene Tabellen `e2e_sz_rechnung`/`e2e_sz_kunde` und Seite `e2e-schreibziel`, in `afterAll` entfernt.

## Gegen die Bündel-Instanz statt den Dev-Stack

`E2E_BASE_URL` nimmt auch eine HTTPS-Adresse; die eigene CA des Bündels (`docs/HTTPS.de.md`) ist über
`ignoreHTTPSErrors` abgedeckt — in der Config **und** im `global-setup`, weil ein eigener
Request-Context die `use`-Einstellungen nicht erbt.

```bash
E2E_BASE_URL=https://<instanz> pnpm test:e2e
```
