<!-- translated from README.de.md, sha256:eaba2509daf5 -->
**English** · [Deutsch](README.de.md)

# Out-of-process plugin service (reference)

Agentic Low Code, **stage C / AL6** (ADR 0032).

A **plugin service** is a standalone container/process that executes real, language-agnostic code.
Morfira delegates to it via the `remote_call` step — the **process boundary is the
security boundary**: a crash/timeout of the service only degrades the step (`status:'error'`),
and never takes down the backend. Single-tenant philosophy: **the operator runs their own
plugin services.**

## Contract (`x-morfira-plugin-contract: 1`)

| Method | Path      | Body                                                | Response |
|---------|-----------|-----------------------------------------------------|---------|
| GET     | `/health` | —                                                   | `200 { "ok": true }` |
| POST    | `/`       | `{ "step": "<stepKey>", "input": <json\|null>, "params": <obj> }` | `200 { "output": <json> }` (success) or `200 { "error": "<msg>" }` (business error ⇒ step error) |

Optional `Authorization: Bearer <token>` — Morfira sends the token from
`skill_remote_step.secret_ref` (secrets seam, never plaintext in the manifest).

## Start locally

```bash
PLUGIN_TOKEN=geheim node examples/plugin-service/server.mjs   # default port 8080
```

## Connecting it in Morfira (skill)

A skill provides the remote step via the `remote-step` seam and declares the
`net:plugin:<host>` capability:

```json
{
  "meta": { "key": "geocode-plugin", "version": "1.0.0", "name": "Geocode Plugin" },
  "provides": [
    {
      "seam": "remote-step",
      "content": {
        "stepKey": "uppercase-field",
        "serviceUrl": "http://plugin-service:8080/",
        "secretRef": "env:APP_SECRET_PLUGIN_TOKEN"
      }
    }
  ],
  "requires": ["seam:register:remote-step", "net:plugin:plugin-service"]
}
```

The Apps backend reads the reference `env:APP_SECRET_PLUGIN_TOKEN` from **its** environment (the same
value as `PLUGIN_TOKEN` on the service). An `env:` reference reads only approved variables — `APP_SECRET_*`
or whatever `SECRET_ENV_ALLOW` names (ADR 0164). `db:PLUGIN_TOKEN` from the encrypted store is better.

After the skill is **activated** (capability consent), the `remote_call` step is usable in every
action: `remote_call { step: "uppercase-field", sourceKey: "rows", resultKey: "out", params: { field: "name" } }`.

## Deployment

The plugin service is **not** part of the Morfira core stack. The operator provides it alongside the
backend (own `docker-compose` service, health check like the backend) — see the
plugin service block in [`DEPLOYMENT.md`](../../DEPLOYMENT.md). Internal hosts (Docker network) are
allowed: the target allowlist is the `net:plugin:<host>` capability, not an IP blocklist; only
the link-local/metadata range (169.254/fe80) is always blocked.
