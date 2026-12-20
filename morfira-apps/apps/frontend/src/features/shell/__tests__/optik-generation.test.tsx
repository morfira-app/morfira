import { describe, it, expect, beforeAll } from 'vitest';
import { createElement, act } from 'react';
import { createRoot } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  OptikGenerationBereich,
  optikGenerationAttribut,
  shellOptikGeneration,
  useOptikAb,
  useOptikGeneration,
} from '../optik-generation.js';
import { appearanceStyle } from '../theme-vars.js';
import { verwaltungsModusAusPfad } from '../../verwaltung/modus.js';

/**
 * GUARD for ADR 0474 — the appearance generation on the app wrapper.
 *
 * - Without a value 1 applies, and without a provider too: whoever renders outside an app
 *   (administration screen, test) takes the old path.
 * - Administration pages (`/<app>/admin/…`, `/admin-global/…`, page editor) stay at 1, even in a
 *   converted app; the app's pages get its generation.
 * - The generation produces no style today — zero deviation on the shell's style object.
 */

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

function Zeige() {
  const g = useOptikGeneration();
  const ab2 = useOptikAb(2);
  return createElement('span', { 'data-g': String(g), 'data-ab2': String(ab2) });
}

function rendere(baum: ReturnType<typeof createElement>): HTMLElement {
  const box = document.createElement('div');
  const root = createRoot(box);
  act(() => root.render(baum));
  return box;
}

describe('Kontext und Attribut', () => {
  it('ohne Anbieter gilt 1', () => {
    const span = rendere(createElement(Zeige)).querySelector('span')!;
    expect(span.dataset['g']).toBe('1');
    expect(span.dataset['ab2']).toBe('false');
  });

  it('der Anbieter reicht seinen Wert durch, der innere gewinnt', () => {
    const box = rendere(
      createElement(OptikGenerationBereich, {
        generation: 2,
        children: [
          createElement(Zeige, { key: 'a' }),
          createElement(OptikGenerationBereich, {
            key: 'i',
            generation: 1,
            children: createElement(Zeige),
          }),
        ],
      })
    );
    const [aussen, innen] = Array.from(box.querySelectorAll('span'));
    expect(aussen!.dataset['g']).toBe('2');
    expect(aussen!.dataset['ab2']).toBe('true');
    expect(innen!.dataset['g']).toBe('1');
  });

  it('der Anbieter rendert kein eigenes Element (kein Kasten verschiebt das Layout)', () => {
    const box = rendere(createElement(OptikGenerationBereich, { generation: 2, children: 'x' }));
    expect(box.innerHTML).toBe('x');
  });

  it('das Attribut wird immer ausgeschrieben, auch für 1', () => {
    expect(optikGenerationAttribut(1)).toEqual({ 'data-optik-generation': '1' });
    expect(optikGenerationAttribut(2)).toEqual({ 'data-optik-generation': '2' });
  });
});

describe('shellOptikGeneration — Verwaltung bleibt bei 1', () => {
  const umgestellt = { generation: 2 };

  it.each([
    '/arch/start',
    '/arch/projekte/12',
    '/arch/admin', // page with the short name “admin”, not an administration (modus.ts)
  ])('%s: Seite der App → Generation der App', (pfad) => {
    expect(shellOptikGeneration(verwaltungsModusAusPfad(pfad) !== null, umgestellt)).toBe(2);
  });

  it.each([
    '/arch/admin/appearance',
    '/arch/admin/pages',
    '/arch/page-builder/12',
    '/admin-global/appearance',
    '/admin-global/apps',
  ])('%s: Verwaltung → 1', (pfad) => {
    expect(shellOptikGeneration(verwaltungsModusAusPfad(pfad) !== null, umgestellt)).toBe(1);
  });

  it('eine App ohne Angabe bleibt bei 1', () => {
    expect(shellOptikGeneration(false, undefined)).toBe(1);
    expect(shellOptikGeneration(false, {})).toBe(1);
  });

  it('die Shell rechnet sie genau so und setzt Attribut und Kontext', () => {
    const quelle = readFileSync(resolve(import.meta.dirname, '..', 'AppShell.tsx'), 'utf8');
    expect(quelle).toContain('shellOptikGeneration(modus !== null, currentApp?.meta.theme)');
    expect(quelle).toContain('{...optikGenerationAttribut(optikGen)}');
    expect(quelle).toMatch(/<OptikGenerationBereich generation=\{optikGen\}>\s*<Outlet \/>/);
  });

  it('der Seiten-Editor gibt Arbeitsfläche und Vorschau die Generation der App zurück', () => {
    const quelle = readFileSync(
      resolve(import.meta.dirname, '..', '..', 'page-editor', 'EditorShell.tsx'),
      'utf8'
    );
    expect(quelle).toContain('const optikGen = optikGeneration(wirksamesBild);');
    // Since ADR 0488 the preview also gets the app's style (closed area).
    expect(quelle).toMatch(
      /<OptikGenerationBereich generation=\{optikGen\}>\s*<EditorPreview stilVars=\{stilVars\} \/>/
    );
    expect(quelle).toMatch(/<OptikGenerationBereich generation=\{optikGen\}>\s*<EditorCanvas \/>/);
  });
});

describe('Nullabweichung am Style-Objekt der Shell', () => {
  it('Generation 1 ändert die Tokens am Wrapper nicht; Generation 2 nur die Tabellen-Vorgaben der Reihe (ADR 0488)', () => {
    const app = { accent: '#0d9488', neutral: 'stone' as const, table: { zebra: 'rows' as const } };
    for (const scheme of ['light', 'dark'] as const) {
      const ohne = appearanceStyle(null, app, scheme) as Record<string, string>;
      expect(appearanceStyle(null, { ...app, generation: 1 }, scheme)).toEqual(ohne);
      const zwei = appearanceStyle(null, { ...app, generation: 2 }, scheme) as Record<
        string,
        string
      >;
      expect(
        Object.keys(zwei)
          .filter((k) => zwei[k] !== ohne[k])
          .sort()
      ).toEqual(['--table-col-shadow', '--table-header-bg', '--table-hover', '--table-row-line']);
      expect(appearanceStyle(null, { generation: 2 }, scheme)).toEqual({});
    }
  });
});
