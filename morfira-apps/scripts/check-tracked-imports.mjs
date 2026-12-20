#!/usr/bin/env node
// Prevents two flavors of "green locally, red elsewhere":
//
// 1. A relative import points to a file that is on disk locally but NOT tracked in Git
//    (e.g. swallowed by an overly broad .gitignore rule). In a fresh
//    CI checkout the file is then missing -> TS2307.
// 2. A relative import points OUT of its package. Locally and in CI the whole repo is
//    present, but in the Docker image only the package itself plus `packages/` — the image builds copy
//    `apps/<name>` and `packages`, nothing else. An import to `db/…` therefore compiles everywhere,
//    except where the image is built: the build fails only at rollout (happened that way on 2026-08-26,
//    a test read the config_schema export via `import`). Across packages a
//    workspace alias belongs (@morfira/…), and files outside are read at runtime instead of
//    being imported.
//
// Deliberately dependency-free (only node:* + `git`). Run: `node scripts/check-tracked-imports.mjs`.

import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, resolve, relative, sep } from 'node:path';

const repoRoot = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();

// Set of all paths tracked by Git (repo-relative, forward slashes).
const tracked = new Set(
  execFileSync('git', ['ls-files'], { cwd: repoRoot, encoding: 'utf8' }).split('\n').filter(Boolean)
);

const toRepoRel = (abs) => relative(repoRoot, abs).split(sep).join('/');

// Source files that CI actually compiles = the tracked .ts/.tsx under src/.
const sourceFiles = [...tracked].filter(
  (p) => /\.(ts|tsx)$/.test(p) && /(^|\/)(apps|packages)\/[^/]+\/src\//.test(p)
);

// Relative import/export specifiers (static + dynamic). Dotted only.
const SPEC_RE =
  /(?:import|export)\s[^'"]*?from\s*['"](\.[^'"]+)['"]|import\s*\(\s*['"](\.[^'"]+)['"]\s*\)/g;

// Resolution candidates for an import path (ESM .js -> .ts/.tsx source, index, bare extension).
function candidatesFor(absTarget) {
  const out = [];
  const m = absTarget.match(/\.(js|jsx|mjs|cjs)$/);
  if (m) {
    const stem = absTarget.slice(0, -m[0].length);
    out.push(stem + '.ts', stem + '.tsx', absTarget);
  } else if (/\.(json|css)$/.test(absTarget)) {
    out.push(absTarget);
  } else {
    out.push(absTarget + '.ts', absTarget + '.tsx', absTarget + '.json');
  }
  // Directory import -> index.*
  try {
    if (existsSync(absTarget) && statSync(absTarget).isDirectory()) {
      out.push(resolve(absTarget, 'index.ts'), resolve(absTarget, 'index.tsx'));
    }
  } catch {
    // ignore – existsSync/statSync race; the candidate simply stays out
  }
  return out;
}

const violations = [];

for (const rel of sourceFiles) {
  const absFile = resolve(repoRoot, rel);
  const text = readFileSync(absFile, 'utf8');
  const baseDir = dirname(absFile);
  for (const match of text.matchAll(SPEC_RE)) {
    const spec = match[1] ?? match[2];
    if (!spec) continue;
    const absTarget = resolve(baseDir, spec);
    // Find the first really existing candidate.
    const hit = candidatesFor(absTarget).find((c) => existsSync(c));
    // Does not exist locally -> another problem (tsc catches it); not our scope.
    if (!hit) continue;
    const hitRel = toRepoRel(hit);
    if (!tracked.has(hitRel)) {
      violations.push({ from: rel, spec, target: hitRel, grund: 'nicht getrackt' });
      continue;
    }
    // Package boundary: `apps/<name>/` or `packages/<name>/` — the images copy both as a whole.
    // The path may carry a subproject prefix (`morfira-apps/apps/frontend/…`) — the pattern
    // therefore matches anywhere in the path, not only at the start. Without that the check found nothing at all.
    const PAKET_RE = /(?:^|\/)((?:apps|packages)\/[^/]+)\//;
    const paket = PAKET_RE.exec(rel)?.[1];
    const zielPaket = PAKET_RE.exec(hitRel)?.[1];
    if (paket && zielPaket !== paket) {
      violations.push({
        from: rel,
        spec,
        target: hitRel,
        grund: `zeigt aus ${paket} heraus — im Image nicht vorhanden`,
      });
    }
  }
}

if (violations.length > 0) {
  console.error(
    `\n✗ ${violations.length} problematische(r) Import(e).\n` +
      `  „nicht getrackt": im frischen CI-Checkout fehlt die Datei -> TS2307.\n` +
      `    Fix: Datei mit "git add" einchecken oder die .gitignore-Regel eingrenzen.\n` +
      `  „zeigt aus … heraus": das Docker-Image kopiert nur das eigene Paket und packages/.\n` +
      `    Fix: Workspace-Alias (@morfira/…) benutzen oder die Datei zur Laufzeit lesen.\n`
  );
  for (const v of violations) {
    console.error(`  ${v.from}\n    importiert '${v.spec}' -> ${v.target} (${v.grund})`);
  }
  console.error('');
  process.exit(1);
}

console.log(
  `✓ check:imports — ${sourceFiles.length} Quelldateien, alle relativen Importziele sind getrackt.`
);
