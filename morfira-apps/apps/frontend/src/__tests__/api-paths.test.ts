import { describe, it, expect } from 'vitest';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * **Every API path starts with `/api`.** The facade `api.get/post/…` passes the path on to
 * `fetch` unchanged — it sets no prefix. A path without `/api` therefore does not go to the backend,
 * but to the UI's delivery server, which answers a POST with **405**
 * and an HTML page. In the browser that looks like a server error; in truth it is a
 * typo.
 *
 * That is exactly how the `council` element shipped (`/apps/:id/ai/council` instead of
 * `/api/apps/:id/ai/council`): the building block was never usable, and nobody noticed, because
 * backend and route were correct. It was not a type error — the facade accepts any
 * string.
 */

const WURZEL = join(dirname(fileURLToPath(import.meta.url)), '..');
/** `api.<method>(` followed by a literal path — only that we check; the test cannot see variables. */
const AUFRUF =
  /\bapi\.(get|post|put|patch|delete|getBlob|postBlob)\s*(?:<[^>]*>)?\s*\(\s*(['"`])(\/[^'"`]*)\2/g;

function dateien(verzeichnis: string): string[] {
  return readdirSync(verzeichnis).flatMap((eintrag) => {
    const pfad = join(verzeichnis, eintrag);
    if (statSync(pfad).isDirectory()) return dateien(pfad);
    return /\.tsx?$/.test(eintrag) ? [pfad] : [];
  });
}

/**
 * `api.get/post/…` returns the response **raw** (`response.json()`), and every success of the
 * platform is `res.json({ data })` (rule 20). A type parameter without `data` thus claims a
 * shape that does not exist — and because it is only a claim, the compiler notices nothing: the
 * access goes nowhere, the call looks successful and shows nothing.
 *
 * That is exactly how the `council` element behaved: the council ran, the answer came, and the UI
 * only released the button again.
 *
 * **Only inline types are checked** (`api.post<{ … }>`). A named type (`api.post<Antwort>`)
 * is left out: whether it carries the envelope would be in its declaration — which may also be in
 * another file. The guard would rather overlook this case than report a correct
 * call (`ReportPreview.tsx` uses exactly such a type, envelope included).
 */
const MIT_TYP = /\bapi\.(get|post|put|patch|delete)\s*<([\s\S]{0,400}?)>\s*\(/g;

describe('Antwort-Typen der Oberfläche', () => {
  it('nennen die `data`-Hülle — die Fassade reicht die rohe Antwort durch', () => {
    const verstoesse: string[] = [];
    for (const datei of dateien(WURZEL)) {
      if (datei.endsWith('api-paths.test.ts')) continue;
      const text = readFileSync(datei, 'utf-8');
      for (const treffer of text.matchAll(MIT_TYP)) {
        const typ = (treffer[2] ?? '').trim();
        if (!typ.startsWith('{')) continue; // named type — cannot be checked reliably, see above
        if (!/\bdata\b/.test(typ)) {
          verstoesse.push(
            `${datei.replace(WURZEL, 'src')}: api.${treffer[1]}<${typ.trim().slice(0, 60)}>`
          );
        }
      }
    }
    expect(verstoesse).toEqual([]);
  });

  it('erkennt einen Inline-Typ ohne Hülle — der Fall, der das Gremium stumm machte', () => {
    const probe = 'const x = await api.post<{ answer: string; council: Foo }>(pfad, body);';
    const treffer = [...probe.matchAll(MIT_TYP)].map((m) => (m[2] ?? '').trim());
    expect(treffer).toHaveLength(1);
    expect(/\bdata\b/.test(treffer[0] ?? '')).toBe(false);
  });
});

describe('API-Pfade der Oberfläche', () => {
  it('beginnen ausnahmslos mit /api — sonst antwortet der Web-Server statt des Backends', () => {
    const verstoesse: string[] = [];
    for (const datei of dateien(WURZEL)) {
      // The file itself is left out: it carries the wrong path as a control check (below).
      if (datei.endsWith('api-paths.test.ts')) continue;
      const text = readFileSync(datei, 'utf-8');
      for (const treffer of text.matchAll(AUFRUF)) {
        const pfad = treffer[3] ?? '';
        if (!pfad.startsWith('/api/') && pfad !== '/api') {
          verstoesse.push(`${datei.replace(WURZEL, 'src')}: ${pfad}`);
        }
      }
    }
    expect(verstoesse).toEqual([]);
  });

  it('erkennt einen fehlenden Präfix auch dann, wenn der Pfad ein Template ist', () => {
    // Control check on the pattern itself: the regular expression must not rely on quotation marks
    // — the real error was in a backtick template with `${appId}`.
    const probe = 'const x = api.post<Foo>(`/apps/${appId}/ai/council`, body);';
    const treffer = [...probe.matchAll(AUFRUF)].map((m) => m[3]);
    expect(treffer).toEqual(['/apps/${appId}/ai/council']);
  });
});
