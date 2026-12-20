// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

/**
 * Guard against browser APIs that exist only in a **secure context** (HTTPS or
 * `localhost`) — in the rest of the network they are missing, and the call throws.
 *
 * Occasion: On 2026-08-12 the flow editor was unusable on the LAN. `crypto.randomUUID()` in the
 * `FlowEditor` threw `is not a function` on `http://192.0.2.10:8081` on **every** addition of
 * a step; actions and workflows could not be edited there. On the
 * development machine (`localhost`) this never showed.
 *
 * For an **on-prem product the insecure context is the normal case**: an instance on the internal network,
 * reachable via the IP, without a certificate. A feature that only runs under HTTPS is thereby broken for
 * the target segment — and the error only shows at the customer's.
 *
 * The test is a name check in the source text, not a runtime check: It cannot know whether
 * a call is reachable, but it forces the decision to be made consciously (helper with
 * fallback instead of a direct call).
 */

const SRC = resolve(process.cwd(), 'src');

/**
 * Forbidden calls → the intended replacement. Whoever needs a further entry adds it here
 * **and** builds the fallback; without a replacement the rule is only a prohibition.
 */
const FORBIDDEN: Array<{ pattern: RegExp; api: string; use: string }> = [
  {
    pattern: /\bcrypto\s*\.\s*randomUUID\s*\(/,
    api: 'crypto.randomUUID()',
    use: "localId() aus lib/local-id.ts",
  },
  {
    pattern: /\bnavigator\s*\.\s*clipboard\b/,
    api: 'navigator.clipboard',
    use: 'ein Helfer mit document.execCommand-Fallback (oder bewusste Ausnahme hier)',
  },
  {
    pattern: /\bnavigator\s*\.\s*geolocation\b/,
    api: 'navigator.geolocation',
    use: 'ein Helfer, der das Fehlen sichtbar behandelt',
  },
  {
    pattern: /\bnavigator\s*\.\s*mediaDevices\b/,
    api: 'navigator.mediaDevices',
    use: 'ein Helfer, der das Fehlen sichtbar behandelt',
  },
];

/** Files that may contain the call — the fallback helpers themselves. */
const ALLOWED = ['lib/local-id.ts', 'lib/clipboard.ts', 'lib/kamera.ts', 'lib/mikrofon.ts'];

function walk(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (entry === '__tests__') continue;
      walk(full, out);
    } else if (entry.endsWith('.ts') || entry.endsWith('.tsx')) {
      out.push(full);
    }
  }
  return out;
}

/** Strip comments — the names may appear there for explanation. */
function stripComments(src: string): string {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
}

describe('Secure-Context-APIs im Frontend', () => {
  const files = walk(SRC);

  it('scans a plausible number of sources (guards against a broken walker)', () => {
    expect(files.length).toBeGreaterThan(200);
  });

  for (const { pattern, api, use } of FORBIDDEN) {
    it(`verwendet ${api} nicht direkt — ${use}`, () => {
      const hits: string[] = [];
      for (const file of files) {
        const rel = relative(SRC, file);
        if (ALLOWED.includes(rel)) continue;
        const src = stripComments(readFileSync(file, 'utf8'));
        src.split('\n').forEach((line, i) => {
          if (pattern.test(line)) hits.push(`${rel}:${i + 1}  ${line.trim().slice(0, 70)}`);
        });
      }
      expect(hits, hits.length ? `\n${hits.join('\n')}\n→ stattdessen: ${use}\n` : '').toEqual([]);
    });
  }

  it('keeps the allow-list honest — every entry must still exist', () => {
    const rels = files.map((f) => relative(SRC, f));
    for (const a of ALLOWED) expect(rels, `verwaiste Ausnahme: ${a}`).toContain(a);
  });
});
