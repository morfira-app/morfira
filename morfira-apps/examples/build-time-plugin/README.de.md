[English](README.md) · **Deutsch**

# Build-Zeit-Plugin (Referenz)

Agentic Low Code, **Stufe C / AL7** (optional, ADR 0003 · ADR 0032).

Ein **Build-Zeit-Plugin** ist ein klassisches In-Process-npm-Package (oder lokales ESM-Modul), das
beim Backend-Start in die **bestehenden** Registries eingehängt wird (`registerStep`,
`registerFileParser`, `registerDriver`, `registerAuthProvider`, `registerLlmProvider`,
`registerSkillSeam`, …). Ein neuer Step/Treiber/Provider bleibt damit ein Registry-Eintrag — nur aus
einem externen Package statt aus dem Kern.

## ⚠️ Vertrauensmodell — die Eskalationsstufe, nicht der Standardweg

| Weg | Grenze | Vertrauen | Redeploy |
|---|---|---|---|
| Deklarativ (Manifest-Seams) | keine Code-Ausführung | keins | nein |
| WASM-Transform (AL5) | Sandbox (Worker, Limits, keine Importe) | gering | nein |
| Out-of-Process (AL6) | Prozess-/Netzgrenze | mittel | nein (Service-Deploy) |
| **Build-Zeit-Plugin (AL7)** | **keine — voller In-Process-Code** | **hoch** | **ja** |

Ein Build-Zeit-Plugin läuft **voll im Backend-Hauptprozess** — kein Sandbox-Schutz. Nutze es nur für
Code, dem du selbst vertraust (single-tenant: der Betreiber ist die Vertrauensgrenze). Für alles
andere sind die deklarativen Seams, WASM (AL5) oder der Out-of-Process-Service (AL6) der richtige Weg.

## Contract

Ein Plugin-Modul exportiert per Default ein `BuildTimePlugin`:

```js
export default {
  key: 'tsv-import',     // kebab-case; der `pluginKey`, auf den ein Skill verweist
  version: '1.0.0',      // semver
  register(api) {        // wird beim Start einmal aufgerufen
    api.registerFileParser({ format: 'tsv', label: 'TSV', parse });
  },
};
```

`api` reicht genau die vorhandenen Build-Zeit-Registrierungsfunktionen durch (siehe
`apps/backend/src/services/plugins/types.ts`). Ein fehlerhaftes/ungültiges Plugin stoppt den Start
(fail-fast) — wie der Startup-Guard.

## Laden (Betreiber)

Kommagetrennte Modul-Specifier in `BACKEND_PLUGINS`; sie werden beim Start dynamisch importiert:

```bash
BACKEND_PLUGINS="/abs/pfad/examples/build-time-plugin/index.mjs,@acme/morfira-geocode" \
  pnpm --filter @morfira/backend dev
```

Erfolgreich geladene Plugins erscheinen im Log (`Loaded build-time plugin 'tsv-import' v1.0.0 …`).

## In Morfira anbinden (Skill, optional)

Ein Skill muss **nicht** existieren, damit das Plugin wirkt — es ist nach dem Laden direkt aktiv. Ein
Skill kann die Abhängigkeit aber **deklarieren** (Diagnose/Audit, Capability-Konsens): der
`build-time-plugin`-Seam prüft bei der Aktivierung, dass das Plugin tatsächlich geladen ist, und
verlangt die `compute:native`-Capability.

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
