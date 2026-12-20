import { defineConfig, devices } from '@playwright/test';

// K1 browser channel of the validation harness. Drives the running Morfira (apps-frontend :8081).
// Artifacts (screenshot/video/trace) are kept on **failure** — where they are needed.
//
// Before, they ran along for every test (“Transparenz im Report”, transparency in the report). That worked with ten specs; with
// fifteen, the recording cost tests: a page that renders in 617 ms on its own was still
// on “Laden…” (Loading…) after 15 s in the group, because video and trace recording run on the same machine
// as backend and frontend. A recording that makes tests fail no longer documents
// the run — it distorts it.
/**
 * Specs that require a **prebuilt app** (fixed slug in the route or in the
 * DB assertion). These apps are created by `validation/t<N>/build-via-api.mjs` or by the
 * K2 agent run — both are **not** wired into the CI workflow (`validation.yml`), where only
 * the bundle comes up. So in CI they can fundamentally never turn green.
 *
 * Deliberately left out instead of permanently red: a gate that is always red is ignored just as much
 * as one that is always green. For the local run against a prepared bundle they remain
 * reachable through `PW_ALL=1` — the way there is in `validation/README.md`.
 *
 * Next step (a task of its own): wire the build pre-stage into the workflow, then this
 * list goes away. It is a phase-out list, not a permanent solution.
 */
const NEEDS_PREBUILT_APP = [
  '**/t1-k1-build.spec.ts', // builds by itself, but checks via `docker exec morfira-db`
  '**/t1-k2-use.spec.ts', // needs the agent-built app (K2 run, LLM key)
  '**/t2-k1-use.spec.ts',
  '**/t3-k1-use.spec.ts',
  '**/t4-k1-use.spec.ts',
  '**/t5-k1-use.spec.ts',
  '**/t6-k1-use.spec.ts',
  '**/t7-k1-use.spec.ts',
  '**/t8-k1-use.spec.ts',
  '**/t9-k1-use.spec.ts',
  '**/t10-k1-use.spec.ts',
  '**/t11-k1-use.spec.ts',
  '**/explore.spec.ts', // route /besucherregistrierung/page-builder
  '**/model-selection-ui.spec.ts', // Route /sse-ui/...
  '**/sse-builder-stream.spec.ts', // Route /sse-ui/...

  // The six `core-admin-*` specs stood here as long as the cutover was open. It was completed on
  // 2026-08-11, and they are deleted — exactly what the entry announced: "If
  // `core-admin` is dropped for good, they belong deleted instead of left out."
];

export default defineConfig({
  testDir: './specs',
  // One login for the whole run instead of one per test (see global-setup.ts).
  globalSetup: './global-setup.ts',
  ...(process.env.PW_ALL ? {} : { testIgnore: NEEDS_PREBUILT_APP }),
  outputDir: '../artifacts/_playwright-output',
  timeout: 60_000,
  expect: { timeout: 10_000 },
  fullyParallel: false,
  // One retry — also locally. The reason is the same as earlier with the login, just in a
  // different place: on a machine that runs backend, frontend, DB and Core at the same time, under
  // load sometimes one page, sometimes another is still on “Laden…” (Loading…) after 15 s. That it is load
  // and not a finding is shown by the probe: reverse the file order and it hits **other**
  // tests; the same page renders in 617 ms on its own.
  //
  // Playwright reports a passed retry as `flaky` — so the noise stays
  // visible instead of disappearing under a green check mark. That is exactly the difference
  // between a retry and a higher timeout.
  retries: 1,
  reporter: [['list'], ['json', { outputFile: '../artifacts/last-run.json' }]],
  use: {
    baseURL: process.env.APPS_URL ?? 'http://localhost:8081',
    storageState: '../artifacts/_playwright-auth/state.json',
    headless: true,
    // The specs check German texts. The app reads the language first from `localStorage`
    // (`morfira-lang`), then from the browser — and `global-setup.ts` stores it in the
    // `storageState` when logging in. Without a fixed language the browser takes that of the machine: green on a German
    // machine, on the GitHub runner (en-US) “AI models” instead of “KI-Modelle” (2026-12-07,
    // two failures in `core-console-smoke`). The setup reads this value from here.
    locale: 'de-DE',
    // The shipped build form is HTTPS, and Caddy operates a **CA of its own** for IP/internal names
    // (`docs/HTTPS.md`) — the Playwright browser does not know its root certificate. Without
    // this line every run against a real instance fails on the certificate, and the criterion
    // "run the smoke before the cutover against the seeded stack" (docs/CORE-CONSOLE-CUTOVER.md)
    // cannot be met at all. Against `localhost:8081` (CI) it changes nothing.
    ignoreHTTPSErrors: true,
    screenshot: 'only-on-failure',
    video: 'retain-on-failure',
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
});
