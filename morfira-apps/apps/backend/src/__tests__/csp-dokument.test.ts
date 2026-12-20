import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

/**
 * The content security policy of the document lives in the frontend's nginx.conf (ADR 0096). Every
 * resource kind the frontend loads from a blob URL needs its own directive there — a missing one
 * falls back to `default-src 'self'`, and the browser refuses silently. Read from the backend test,
 * like `installierbar.test.ts`: in the frontend vitest runs in jsdom.
 */
const conf = readFileSync(
  fileURLToPath(new URL('../../../frontend/nginx.conf', import.meta.url)),
  'utf8'
);

function directives(): Map<string, string[]> {
  const match = /add_header Content-Security-Policy "([^"]+)"/.exec(conf);
  expect(match, 'nginx.conf sets a Content-Security-Policy').not.toBeNull();
  const map = new Map<string, string[]>();
  for (const part of match![1]!.split(';')) {
    const [name, ...values] = part.trim().split(/\s+/);
    if (name) map.set(name, values);
  }
  return map;
}

describe('CSP of the document', () => {
  it('allows blob: for every kind the frontend loads from a blob URL', () => {
    const csp = directives();
    // media-src: the speaker of the assistant bar plays each part as a blob URL (ADR 0575).
    // img-src / frame-src: generated PDFs and charts in previews (ADR 0096).
    for (const name of ['media-src', 'img-src', 'frame-src', 'worker-src']) {
      expect(csp.get(name), name).toContain('blob:');
    }
  });

  it('keeps scripts and styles to the own origin', () => {
    const csp = directives();
    expect(csp.get('default-src')).toEqual(["'self'"]);
    expect(csp.get('script-src')).toEqual(["'self'"]);
    expect(csp.get('style-src')).toEqual(["'self'"]);
    expect(csp.get('object-src')).toEqual(["'none'"]);
  });
});
