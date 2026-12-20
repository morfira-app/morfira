<!-- translated from README.de.md, sha256:6eb7d4cf146e -->
**English** · [Deutsch](README.de.md)

# E2E smoke tests (Playwright)

Browser smoke tests against the **running** app. Deliberately outside `apps/*`, so that they are not picked up by
vitest / `eslint src` / `turbo test` — start only explicitly via
`pnpm test:e2e`.

## Prerequisites

1. **Install the browser once** (downloads Chromium into the Playwright cache):
   ```bash
   pnpm exec playwright install chromium
   ```
2. **The dev stack is running** — DB + backend (:3001) + frontend (:5173). For example:
   ```bash
   docker start morfira-db-dev
   set -a && . ./.env && set +a && pnpm exec turbo dev --env-mode=loose
   ```

## Running

```bash
pnpm test:e2e
```

Configuration via env (defaults in parentheses):

- `E2E_BASE_URL` (`http://localhost:5173`) — target frontend.
- `E2E_USER` / `E2E_PASS` (`admin` / `dev`) — dev login.

## Coverage

`db-console.smoke.spec.ts` — admin DB console (ADR 0036):

- graphical SQL builder with **FK auto-join** (ADR 0008, stage 2): two linked tables on the
  canvas → the JOIN condition is prefilled from the foreign key, schema-qualified.
- real SQL error message instead of a generic 500 (unqualified table).

Both checks are deterministic (schema `app` of the internal platform DB) and independent of
existing user data.

`table-features.smoke.spec.ts` — table element (ADR 0072–0076):

- **Function column** (ADR 0073): The stored calculation rule was computed
  server-side on load.
- **Header aggregate** (ADR 0076): sits above the rows, the footer still carries the sum.
- **Drag handle** (ADR 0074): appears as soon as the sort field and default action are reachable.
- **New filters** (ADR 0076): multi-select and timestamp range are rendered, the
  yes/no filter works.
- **Layout server-side** (ADR 0075): A hidden column stays hidden in a **fresh
  browser context** — switching devices, at its core.

**Why as a browser test:** Vitest covers the calculations behind it. What it does not notice is
a missing handle — if the drag column disappears or the layout lands in the browser again,
all unit tests stay green.

The test creates its own data (collection `e2e_tabelle`, rule `e2e_betrag_doppelt`,
page `e2e-tabelle`) and removes it again in `afterAll` — so it also runs against a
populated dev DB without touching existing data.

`table-schreibziel.smoke.spec.ts` — read SQL, write to a table (ADR 0228):

- A table with an SQL source (join + computed column) and `options.editing.targetCollection`: edit a cell by
  double-click and add a “New row”; afterwards the **query** reloads (computed and
  join columns are correct), and both writes are in the target table.
- In the page builder, “Writes to table” shows the choice, with no finding; without a choice, the
  suggestion from the first `FROM` appears and sets the target only on click.

Own tables `e2e_sz_rechnung`/`e2e_sz_kunde` and page `e2e-schreibziel`, removed in `afterAll`.

## Against the bundle instance instead of the dev stack

`E2E_BASE_URL` also accepts an HTTPS address; the bundle's own CA (`docs/HTTPS.md`) is covered via
`ignoreHTTPSErrors` — in the config **and** in `global-setup`, because a separate
request context does not inherit the `use` settings.

```bash
E2E_BASE_URL=https://<instance> pnpm test:e2e
```
