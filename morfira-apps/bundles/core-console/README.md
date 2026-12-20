<!-- translated from README.de.md, sha256:fcef564ddb4f -->
**English** · [Deutsch](README.de.md)

# Bundle: `core-console`

Reproducible definition of the **Core administration** (built-in part `core-verwaltung`, formerly “Core
Console”) — the reimplementation of the Core administration as an Apps app.
Since ADR 0452 it no longer lives in the app bar,
but in Administration, instance level, section “AI & knowledge”: each page is a tab of
one of seven entries (`BESTANDTEIL_EINTRAEGE` in `@morfira/zod-schemas`), for instance admins only.
**Row actions pointing to the app's own page are pure parameter addresses** (`?edit_id=…`, ADR 0132) — a
fixed address `/core-console/<page>` jumped via the redirect and lost the tab; guard
`core-console-bundle.test.ts`.
This directory is the **source of truth** for the app; the DB instance is created
from it when the backend starts (ADR 0451), not the other way around.

## Files

- `core-console.json` — canonical `appBundleSchema` bundle (sorted keys,
  2-space, generated via `exportApp` / `GET /api/admin/apps/:id/export`). Grows per phase.
- `SPIKES.md` — results of the phase 0 verifications (V1–V4).
- `FRICTION-LOG.md` — dogfooding log: every manual rework as a classified
  item (element/help/tool/prompt gap) → feeds platform improvements.
- `menue-struktur.mjs` — titles (names per E6) and order of all 32 pages, order from
  `BESTANDTEIL_EINTRAEGE` (run `pnpm build` first); it removes groups and collapse mode, since there is no
  Console app menu any more (ADR 0452). The checksum of the reconciliation is canonical, so it is
  unaffected by the key order.

## Delivery: with the version (ADR 0451)

There is no manual import any more. The file travels in the image of the Apps backend
(`/app/bundles/core-console/core-console.json`), and the backend reconciles it on every start
(`services/werk-abgleich.ts`): if the app is missing, it creates it; if the file differs from the last
applied state (checksum), it brings the app up to date — with a backup version beforehand, and without taking roles,
permissions, variable values, secrets, or personal layouts. In doing so it rewrites the
Core host to `CORE_INTERNAL_URL` and sets `CORE_ADMIN_KEY`/`CORE_API_KEY` from the environment as
app secrets. Whether it succeeded is shown by the operations check.

**A change to this file reaches every instance with the next upgrade.** What is in here
is therefore a shipment — a change to its content needs the same care as code.
A raw `curl` import to `/api/admin/apps/import` only creates a copy as the customer's app,
never the built-in part.

## Operational prerequisites

- **Core backend reachable** at the base URL of the HTTP connectors `core-admin` and
  `core-gateway` (dev: `http://localhost:8000`, bundle: `http://core-backend:8000`).
- **SSRF approval per connector, not global:** Core sits in the private network, which the
  `assertPublicHttpUrl` guard blocks by default. The host is approved via
  `config.allowPrivateHosts` **on the connector** (F2/ADR 0039) — the bundle brings it along. The global
  `HTTP_STEP_ALLOW_PRIVATE` is **not** needed: since PR #288, each of the 90
  write steps goes through a connector, and none carries a fixed address any more (guard:
  `core-console-bundle.test.ts`).
- **Secrets `CORE_ADMIN_KEY` and `CORE_API_KEY`** (db provider, set by the reconciliation); the connectors
  reference them as `${secret:db:…}` in the `X-Admin-Key` and `Authorization` header respectively. Two
  connectors, because Core's `_bootstrap_provider` checks the admin key first — but the page
  “Connection to Core” asks about the permissions of the API key.

## Regenerating after changes in the DB instance

The current state of the running app back into the repo — the **change of form** instance → bundle:

```bash
node build-konsolidiert.mjs <export.json> <target.json>
```

It writes the internal host back to `http://localhost:8000` and the connector IDs back to
names; exported raw, the bundle would carry the IDs of **this** instance. A round trip is
textually identical as long as the keys are not re-sorted.
