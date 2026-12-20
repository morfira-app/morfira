// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import ChartLegendContent from '../ChartLegendContent.js';

/**
 * Guard: a chart legend carries no English text of the library (Mehrsprachigkeit AP12).
 *
 * recharts labels every default legend icon `"<series> legend icon"`; the German acceptance
 * walkthrough read “Fehler legend icon” on the AI operations page. `ChartLegendContent` renders the
 * same legend with a decorative icon, and every `<Legend>` in the source uses it.
 */

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

const html = (props: Parameters<typeof ChartLegendContent>[0]) =>
  renderToStaticMarkup(createElement(ChartLegendContent, props));

describe('ChartLegendContent', () => {
  it('shows the series names, with a decorative icon and no English label', () => {
    const out = html({
      payload: [
        { value: 'Fehler', type: 'rect', color: '#ef4444' },
        { value: 'Erfolgreich', type: 'line', color: '#10b981' },
        { value: 'Abgebrochen', type: 'circle', color: '#999', inactive: true },
      ],
    });
    expect(out).toContain('Fehler');
    expect(out).toContain('Erfolgreich');
    expect(out).not.toContain('legend icon');
    expect(out).not.toContain('aria-label');
    expect(out.match(/aria-hidden="true"/g)).toHaveLength(3);
    // The inactive entry takes the inactive color, like the default legend.
    expect(out).toContain('color:#ccc');
  });

  it('passes the formatter through and leaves out entries of type none', () => {
    const out = html({
      payload: [
        { value: 'a', type: 'rect', color: '#000' },
        { value: 'unsichtbar', type: 'none', color: '#000' },
      ],
      formatter: (v: unknown) => `«${String(v)}»`,
    });
    expect(out).toContain('«a»');
    expect(out).not.toContain('unsichtbar');
  });

  it('renders nothing without entries', () => {
    expect(html({ payload: [] })).toBe('');
  });
});

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === '__tests__' ? [] : files(path);
    return name.endsWith('.tsx') ? [path] : [];
  });
}

describe('every chart legend', () => {
  it('uses ChartLegendContent instead of the default content', () => {
    const legends = files(SRC).flatMap((f) =>
      [...readFileSync(f, 'utf8').matchAll(/<Legend\b[^>]*>/g)].map((m) => [relative(SRC, f), m[0]])
    );
    expect(legends.length).toBeGreaterThan(0);
    expect(legends.filter(([, tag]) => !tag!.includes('content={ChartLegendContent}'))).toEqual([]);
  });
});
