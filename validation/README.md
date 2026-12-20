<!-- translated from README.de.md, sha256:4c4d0a6ae8f6 -->
**English** · [Deutsch](README.de.md)

# Morfira — validation harness

Eval-driven validation of the platform on real use cases. Every run produces a transparent Markdown
report; passed cases become regression tests.

## Structure

```
validation/
├── usecases/            # golden cases T1–T11: specification + machine-checkable acceptance criteria (YAML)
├── t<N>/build-via-api.mjs  # per use case: builds the app via platform primitives (K1 basis)
├── playwright/specs/    # K1 channel (browser): t<N>-k1-use.spec.ts uses the app + checks the AC
├── k2/build-via-agent.mjs  # K2 channel: NL→app builder agent builds the app
├── k3/t<N>-end-to-end-ki.mjs  # K3 channel: AI builds AND operates (end-to-end agentic)
├── diagnose/            # diagnosis channel: deliberately broken apps — does the assistant find cause + location without mutating? (spike V1)
├── sprach-rundgang/     # language acceptance: a browser in one language visits the main areas and counts lines in the other language (`--lang en|de`)
├── lib/collection-table.mjs  # table of a collection for check queries (same in playwright/helpers.ts)
├── lib/collection-schema.mjs # create a collection with its fields before a build script writes into it
├── lib/webhook-token.mjs   # fetch a fresh webhook token of an AI-built action (only the hash is in the DB)
├── artifacts/           # run evidence (screenshots/video/trace) — gitignored, regenerable
└── reports/             # Markdown report per run + rolling DASHBOARD.md + ZWISCHENFAZIT.md
```

The builder agent tools (`add_element`/`create_action`/`create_workflow`) that this validation produced in
Morfira are documented in ADR 0016.

## Checking data: collections are tables

Since app schemas phase 3 (Apps ADR 0211), every collection is its own table
`<db_schema>.<collection>` — `app.application_record` no longer exists (for one version it was kept as
`application_record_alt`). Check queries therefore use `collectionTable(db, appId, 'collection')`
(`lib/collection-table.mjs`, in the specs from `playwright/helpers.ts`) instead of hard-coding a schema
name: The name depends on the abbreviation and falls back to `_2` on a collision. Fields are columns
(`status::text` instead of `data->>'status'`), “newest record” is `ORDER BY _erstellt DESC,
record_key DESC` (there is no `id` column).

**A collection is created only explicitly** (O1): Every build script (`t2`–`t11`, `k2`) creates its
collections directly after the app — `defineCollection(APPS, auth, appId, name, fields)` from
`lib/collection-schema.mjs` — with **all** fields that anyone writes later (form, `upsert_record`,
webhook): A field the schema does not know fails with `unknown field`. With `k2` the collection is ready
before the agent builds the pages — what is measured is its page building.

**Webhook tokens exist only as a hash** (Apps ADR 0179): Checks that call an AI-built webhook action
(`golden-set/run.mjs`, `k3/t5-end-to-end-ki.mjs`) obtain a freshly generated token with
`webhookTokenOf(APPS, auth, db, appId)` instead of reading it from the table.

## Prerequisite

The suite is running: `docker compose -f ../docker-compose.morfira.yml --env-file ../.env up -d`
(Morfira :8081, Morfira Core :8091, DB container `morfira-db`).
To target a different instance (e.g. a throwaway copy from the backup), point `APPS_URL` and
`DB_CONTAINER` (default `morfira-db`) at it — the build scripts and `golden-set/run.mjs` read both.

The scripts log in via the dev login. It no longer has a fixed password (ADR 0163): before the run, set
`export DEV_LOGIN_PASSWORD=…`, taking the value from `APPS_DEV_LOGIN_PASSWORD` in the `.env`. The
Playwright specs alternatively accept `E2E_PASS`.

## Running a run (K1)

```bash
cd playwright
npm ci && npx playwright install chromium        # once (npm ci uses the tracked lockfile)
npx playwright test                              # only the specs without prerequisites (CI scope)
PW_ALL=1 npx playwright test                     # ALL specs — needs the prebuilt T apps
```

DB acceptance checks run against the DB container, e.g.:
`docker exec morfira-db psql -U morfira -d morfira -tAc "SELECT slug FROM app.application;"`

### Which specs run where (as of 2026-08-03)

The CI run (`validation.yml`) starts **only the bundle** — it builds **no** T apps. Specs with a fixed app
slug in a route or DB assertion therefore cannot turn green there and are excluded in
`playwright.config.ts` as `NEEDS_PREBUILT_APP` (the reason for each spec is stated there). Locally,
`PW_ALL=1` brings them back once the apps have been built via `t<N>/build-via-api.mjs`.

This is a **list to be dismantled**: Once the build pre-stage is wired into the workflow, it goes away.

> **Warning from the history:** From its creation (2026-06-21) until 2026-08-03 the harness did **not run
> in CI at all** — `playwright/package-lock.json` was ignored, `npm ci` aborted, and
> `continue-on-error` swallowed it. Three weekly runs showed green without a single spec running.
> That is why the step now blocks. Anyone who reintroduces `continue-on-error` undoes exactly that.

## Channels (as of 2026-06-21: T1–T11 all green)

- **K1** browser build + browser use — `t<N>/build-via-api.mjs` (build) + `playwright/specs/t<N>-k1-use.spec.ts` (use).
- **K2** AI build (NL→app agent) + browser use.
- **K3** AI build + AI use (end-to-end agentic) — `k3/t<N>-end-to-end-ki.mjs`.

K2/K3 need an LLM connection on `apps-backend` (`APPS_AI_BASE_URL`/`APPS_AI_API_KEY`/`AI_MODEL` in `../.env`).
