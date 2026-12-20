// @vitest-environment node
import { describe, expect, it } from 'vitest';
import i18next from 'i18next';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import de from '../../../locales/de.json';
import en from '../../../locales/en.json';
import { flowAriaLabels } from '../flow-aria-labels.js';

/**
 * Guard: a diagram canvas speaks the reader's language (Mehrsprachigkeit AP12).
 *
 * React Flow labels its own controls in English (“Zoom In”, “Control Panel”, “Mini Map”); the
 * German acceptance walkthrough found them in the workflow editor. `flowAriaLabels` returns the
 * library's **complete** `AriaLabelConfig` — a key the library adds breaks the typecheck — and
 * this test checks that both languages fill every entry and that every canvas passes it on.
 */

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

async function labels(lng: 'de' | 'en') {
  const instance = i18next.createInstance();
  await instance.init({
    lng,
    fallbackLng: false,
    resources: { de: { translation: de }, en: { translation: en } },
  });
  return flowAriaLabels(instance.t);
}

const ENGLISH_DEFAULTS = [
  'Control Panel',
  'Zoom In',
  'Zoom Out',
  'Fit View',
  'Toggle Interactivity',
  'Mini Map',
  'Handle',
];

describe.each(['de', 'en'] as const)('flow canvas texts in %s', (lng) => {
  it('every entry is a real text, not a key', async () => {
    const config = await labels(lng);
    const texts = Object.entries(config).map(([key, value]) => [
      key,
      typeof value === 'function' ? value({ direction: 'left', x: 10, y: 20 }) : value,
    ]);
    const missing = texts.filter(([, text]) => !text || /flowCanvas\./.test(text));
    expect(missing).toEqual([]);
  });
});

describe('the German canvas', () => {
  it('no longer carries the library defaults', async () => {
    const config = await labels('de');
    const english = Object.values(config).filter(
      (v) => typeof v === 'string' && ENGLISH_DEFAULTS.includes(v)
    );
    expect(english).toEqual([]);
  });

  it('names the direction of a keyboard move in German', async () => {
    const config = await labels('de');
    expect(config['node.a11yDescription.ariaLiveMessage']({ direction: 'up', x: 1, y: 2 })).toBe(
      'Knoten nach oben verschoben. Neue Position: x 1, y 2'
    );
  });
});

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === '__tests__' ? [] : files(path);
    return name.endsWith('.tsx') ? [path] : [];
  });
}

describe('every canvas', () => {
  it('passes the translated texts to <ReactFlow>', () => {
    const canvases = files(SRC).filter((f) => /<ReactFlow\b/.test(readFileSync(f, 'utf8')));
    expect(canvases.length).toBeGreaterThan(0);
    const without = canvases
      .filter((f) => {
        const text = readFileSync(f, 'utf8');
        return text.split(/<ReactFlow\b/).length - 1 !== text.split('ariaLabelConfig=').length - 1;
      })
      .map((f) => relative(SRC, f));
    expect(without).toEqual([]);
  });
});
