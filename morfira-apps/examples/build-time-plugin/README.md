<!-- translated from README.de.md, sha256:b5409a8b6c4b -->
**English** · [Deutsch](README.de.md)

# Build-time plugin (reference)

Agentic Low Code, **stage C / AL7** (optional, ADR 0003 · ADR 0032).

A **build-time plugin** is a classic in-process npm package (or local ESM module) that is hooked into the
**existing** registries at backend startup (`registerStep`,
`registerFileParser`, `registerDriver`, `registerAuthProvider`, `registerLlmProvider`,
`registerSkillSeam`, …). A new step/driver/provider thus remains a registry entry — just from
an external package instead of from the core.

## ⚠️ Trust model — the escalation level, not the default path

| Path | Boundary | Trust | Redeploy |
|---|---|---|---|
| Declarative (manifest seams) | no code execution | none | no |
| WASM transform (AL5) | sandbox (worker, limits, no imports) | low | no |
| Out-of-process (AL6) | process/network boundary | medium | no (service deploy) |
| **Build-time plugin (AL7)** | **none — full in-process code** | **high** | **yes** |

A build-time plugin runs **fully in the backend main process** — no sandbox protection. Use it only for
code you trust yourself (single-tenant: the operator is the trust boundary). For everything
else, the declarative seams, WASM (AL5), or the out-of-process service (AL6) are the right way.

## Contract

A plugin module exports a `BuildTimePlugin` as its default:

```js
export default {
  key: 'tsv-import',     // kebab-case; the `pluginKey` that a skill refers to
  version: '1.0.0',      // semver
  register(api) {        // called once at startup
    api.registerFileParser({ format: 'tsv', label: 'TSV', parse });
  },
};
```

`api` passes through exactly the existing build-time registration functions (see
`apps/backend/src/services/plugins/types.ts`). A faulty/invalid plugin stops startup
(fail-fast) — like the startup guard.

## Loading (operator)

Comma-separated module specifiers in `BACKEND_PLUGINS`; they are imported dynamically at startup:

```bash
BACKEND_PLUGINS="/abs/pfad/examples/build-time-plugin/index.mjs,@acme/morfira-geocode" \
  pnpm --filter @morfira/backend dev
```

Successfully loaded plugins appear in the log (`Loaded build-time plugin 'tsv-import' v1.0.0 …`).

## Connecting it in Morfira (skill, optional)

A skill does **not** have to exist for the plugin to take effect — it is active directly after loading. A
skill can, however, **declare** the dependency (diagnostics/audit, capability consensus): the
`build-time-plugin` seam checks on activation that the plugin is actually loaded, and
requires the `compute:native` capability.

```json
{
  "meta": { "key": "tsv-import-skill", "version": "1.0.0", "name": "TSV Import" },
  "provides": [
    {
      "seam": "build-time-plugin",
      "content": {
        "pluginKey": "tsv-import",
        "packageName": "examples/build-time-plugin",
        "version": "1.0.0",
        "provides": ["file-parser: tsv"]
      }
    }
  ],
  "requires": ["compute:native", "seam:register:build-time-plugin"]
}
```
