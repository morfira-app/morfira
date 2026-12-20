import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  OPTIK_GENERATION_AKTUELL,
  optikGeneration,
  optikGenerationGruppen,
  optikGenerationSichtbar,
  type Appearance,
} from '@morfira/builder-shared';

/**
 * The “Erscheinungsbild” (appearance) form and the look generation (ADR 0474).
 *
 * What is pinned down: an app without an entry offers “Auf die aktuelle Optik umstellen” (switch to the current look), a
 * switched one the way back; both change the draft (the preview shows it), only saving
 * writes — and then the whole `meta` with the generation. As long as the current generation carries nothing
 * visible, the form says exactly that. A built-in part gets no button.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, opts?: Record<string, unknown>) =>
      opts && 'nummer' in opts ? `${key}:${String(opts['nummer'])}` : key,
    i18n: { language: 'de' },
  }),
}));
vi.mock('../../AdminPageShell.js', () => ({
  default: ({ children }: { children: ReactNode }) => createElement('div', null, children),
}));
// The preview itself is tested by `optik-generation.test.tsx`; here what counts is what the form gives it.
vi.mock('../AppearancePreview.js', () => ({
  AppearancePreview: ({ appearance }: { appearance: Appearance }) =>
    createElement('div', {
      'data-testid': 'vorschau',
      'data-generation': String(optikGeneration(appearance)),
      'data-stil': appearance.stil ?? '',
    }),
}));
vi.mock('../StylesheetEditor.js', () => ({ StylesheetEditor: () => null }));

const getMock = vi.fn();
const putMock = vi.fn();
vi.mock('../../../../lib/api-client.js', () => ({
  api: { get: getMock, post: vi.fn(), put: putMock, patch: vi.fn(), delete: vi.fn() },
  ApiClientError: class extends Error {},
}));

const { AdminAppearance } = await import('../AdminAppearance.js');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const APP = (id: number, theme: Record<string, unknown> | undefined, systemKey?: string) => ({
  id,
  slug: `app${id}`,
  name: `App ${id}`,
  meta: { icon: 'star', ...(theme ? { theme } : {}) },
  isActive: true,
  createdAt: '2026-11-19T00:00:00Z',
  ...(systemKey ? { systemKey } : {}),
});

let container: HTMLElement;
let root: Root;

async function warte() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });
}

async function zeige(apps: unknown[], appId: number) {
  getMock
    .mockReset()
    .mockImplementation((pfad: string) =>
      Promise.resolve(
        pfad === '/api/admin/apps'
          ? { data: apps }
          : { data: { logoUrl: null, title: null, appSwitcher: 'sidebar', appearance: null } }
      )
    );
  putMock.mockReset().mockResolvedValue({});
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(createElement(QueryClientProvider, { client: qc }, createElement(AdminAppearance)));
  });
  await warte();
  const auswahl = q('[data-testid="appearance-scope-app"]') as HTMLSelectElement;
  await act(async () => {
    auswahl.value = String(appId);
    auswahl.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await warte();
}

const q = (sel: string) => document.querySelector(sel);

async function klick(sel: string) {
  const el = q(sel) as HTMLElement | null;
  if (!el) throw new Error(`${sel} fehlt`);
  await act(async () => {
    el.click();
    await new Promise((r) => setTimeout(r, 0));
  });
}

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('Optik-Generation in der Maske', () => {
  it('in der Instanz-Ebene gibt es sie nicht', async () => {
    await zeige([APP(5, undefined)], 0);
    expect(q('[data-testid="appearance-generation"]')).toBeNull();
  });

  it('eine App ohne Angabe: bisherige Optik, Knopf zum Umstellen, ehrlicher Hinweis', async () => {
    await zeige([APP(5, { accent: '#0d9488' })], 5);
    const abschnitt = q('[data-testid="appearance-generation"]')!;
    expect(abschnitt.getAttribute('data-generation')).toBe('1');
    expect(abschnitt.textContent).toContain('appearance.generation.istAlt:1');
    // The form names what the current generation visibly changes — since AP 1.1 (ADR 0475) the
    // accent on buttons, links and charts —, and only what is in OPTIK_GENERATIONEN.
    // Since ADR 0495 one sentence per group (at most six), the individual sentences expandable below.
    const wirkung = [...q('[data-testid="appearance-generation-wirkung"]')!.querySelectorAll('li')];
    expect(wirkung.map((li) => li.textContent)).toEqual(
      optikGenerationGruppen(OPTIK_GENERATION_AKTUELL).map((g) => g.text)
    );
    expect(wirkung.length).toBeGreaterThan(0);
    expect(wirkung.length).toBeLessThanOrEqual(6);
    const einzeln = [...q('[data-testid="appearance-generation-einzeln"]')!.querySelectorAll('li')];
    expect(einzeln.map((li) => li.textContent)).toEqual(
      optikGenerationSichtbar(OPTIK_GENERATION_AKTUELL).map(
        (k) => `appearance.generation.change.${k}`
      )
    );
    expect(q('[data-testid="appearance-generation-einzeln"]')!.closest('details')).not.toBeNull();
    expect(q('[data-testid="appearance-generation-zurueck"]')).toBeNull();
    expect(q('[data-testid="vorschau"]')!.getAttribute('data-generation')).toBe('1');
  });

  it('Umstellen ändert den Entwurf, Speichern schreibt die ganze meta mit der Generation', async () => {
    await zeige([APP(5, { accent: '#0d9488' })], 5);
    await klick('[data-testid="appearance-generation-umstellen"]');

    expect(q('[data-testid="appearance-generation"]')!.getAttribute('data-generation')).toBe(
      String(OPTIK_GENERATION_AKTUELL)
    );
    expect(q('[data-testid="vorschau"]')!.getAttribute('data-generation')).toBe(
      String(OPTIK_GENERATION_AKTUELL)
    );
    expect(q('[data-testid="appearance-generation"]')!.textContent).toContain(
      'appearance.generation.entwurf'
    );
    expect(putMock).not.toHaveBeenCalled();

    await klick('[data-testid="appearance-save"]');
    expect(putMock).toHaveBeenCalledWith('/api/admin/apps/5', {
      meta: { icon: 'star', theme: { accent: '#0d9488', generation: OPTIK_GENERATION_AKTUELL } },
    });
  });

  it('der Rückweg: eine umgestellte App geht ausdrücklich auf 1 zurück', async () => {
    await zeige([APP(5, { generation: OPTIK_GENERATION_AKTUELL })], 5);
    expect(q('[data-testid="appearance-generation"]')!.textContent).toContain(
      `appearance.generation.istAktuell:${OPTIK_GENERATION_AKTUELL}`
    );
    expect(q('[data-testid="appearance-generation-umstellen"]')).toBeNull();
    await klick('[data-testid="appearance-generation-zurueck"]');
    await klick('[data-testid="appearance-save"]');
    expect(putMock).toHaveBeenCalledWith('/api/admin/apps/5', {
      meta: { icon: 'star', theme: { generation: 1 } },
    });
  });

  it('Umstellen und gleich zurück lässt nichts zu speichern übrig', async () => {
    await zeige([APP(5, { accent: '#0d9488' })], 5);
    await klick('[data-testid="appearance-generation-umstellen"]');
    await klick('[data-testid="appearance-generation-zurueck"]');
    expect((q('[data-testid="appearance-save"]') as HTMLButtonElement).disabled).toBe(true);
  });

  it('ein Speichern anderer Regler behält die Generation', async () => {
    await zeige([APP(5, { generation: 2 })], 5);
    const dichte = q('[data-testid="appearance-density"]') as HTMLSelectElement;
    await act(async () => {
      dichte.value = 'compact';
      dichte.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await klick('[data-testid="appearance-save"]');
    expect(putMock).toHaveBeenCalledWith('/api/admin/apps/5', {
      meta: { icon: 'star', theme: { generation: 2, density: 'compact' } },
    });
  });

  it('ein fester Bestandteil bekommt keinen Knopf', async () => {
    await zeige([APP(9, undefined, 'wissen')], 9);
    expect(q('[data-testid="appearance-generation"]')!.textContent).toContain(
      'appearance.generation.bestandteil'
    );
    expect(q('[data-testid="appearance-generation-umstellen"]')).toBeNull();
    expect(q('[data-testid="appearance-generation-zurueck"]')).toBeNull();
  });
});

/**
 * The “Stil” (style) control (ADR 0488): two tiles, affects the preview (draft), only saving writes;
 * locked in generation 1 with a hint; locked on a built-in part; not at all on the instance level.
 */
describe('Stil in der Maske (ADR 0488)', () => {
  it('in der Instanz-Ebene gibt es ihn nicht', async () => {
    await zeige([APP(5, undefined)], 0);
    expect(q('[data-testid="appearance-stil"]')).toBeNull();
  });

  it('Generation 1: beide Kacheln gesperrt, Hinweis auf das Umstellen', async () => {
    await zeige([APP(5, { accent: '#0d9488' })], 5);
    expect((q('[data-testid="appearance-stil-weich"]') as HTMLButtonElement).disabled).toBe(true);
    expect((q('[data-testid="appearance-stil-sachlich"]') as HTMLButtonElement).disabled).toBe(
      true
    );
    expect(q('[data-testid="appearance-stil-gesperrt"]')!.textContent).toBe(
      'appearance.stil.nurAktuell'
    );
    // Switching to the current look releases the control.
    await klick('[data-testid="appearance-generation-umstellen"]');
    expect((q('[data-testid="appearance-stil-weich"]') as HTMLButtonElement).disabled).toBe(false);
    expect(q('[data-testid="appearance-stil-gesperrt"]')).toBeNull();
  });

  it('Generation 2: „weich“ wirkt auf die Vorschau, erst Speichern schreibt — und zurück', async () => {
    await zeige([APP(5, { generation: 2, preset: 'warm-amber' })], 5);
    const abschnitt = q('[data-testid="appearance-stil"]')!;
    expect(abschnitt.getAttribute('data-stil')).toBe('sachlich');
    expect(q('[data-testid="appearance-stil-sachlich"]')!.getAttribute('aria-checked')).toBe(
      'true'
    );
    await klick('[data-testid="appearance-stil-weich"]');
    expect(q('[data-testid="appearance-stil"]')!.getAttribute('data-stil')).toBe('weich');
    expect(q('[data-testid="vorschau"]')!.getAttribute('data-stil')).toBe('weich');
    expect(q('[data-testid="appearance-stil"]')!.textContent).toContain('appearance.stil.entwurf');
    expect(putMock).not.toHaveBeenCalled();
    await klick('[data-testid="appearance-save"]');
    expect(putMock).toHaveBeenCalledWith('/api/admin/apps/5', {
      meta: { icon: 'star', theme: { generation: 2, preset: 'warm-amber', stil: 'weich' } },
    });
  });

  it('zurück auf „sachlich“ entfernt das Feld, wenn die App nie einen Stil hatte', async () => {
    await zeige([APP(5, { generation: 2 })], 5);
    await klick('[data-testid="appearance-stil-weich"]');
    await klick('[data-testid="appearance-stil-sachlich"]');
    expect((q('[data-testid="appearance-save"]') as HTMLButtonElement).disabled).toBe(true);
  });

  it('eine App mit „weich“ geht ausdrücklich auf „sachlich“ zurück', async () => {
    await zeige([APP(5, { generation: 2, stil: 'weich' })], 5);
    await klick('[data-testid="appearance-stil-sachlich"]');
    await klick('[data-testid="appearance-save"]');
    expect(putMock).toHaveBeenCalledWith('/api/admin/apps/5', {
      meta: { icon: 'star', theme: { generation: 2, stil: 'sachlich' } },
    });
  });

  it('ein Preset stellt den Stil nicht um', async () => {
    await zeige([APP(5, { generation: 2, stil: 'weich' })], 5);
    const preset = q('[data-testid="appearance-preset"]') as HTMLSelectElement;
    await act(async () => {
      preset.value = 'fresh-green';
      preset.dispatchEvent(new Event('change', { bubbles: true }));
    });
    expect(q('[data-testid="appearance-stil"]')!.getAttribute('data-stil')).toBe('weich');
  });

  it('ein fester Bestandteil: alle Regler gesperrt, Speichern aus, kein Stylesheet (ADR 0495)', async () => {
    await zeige([APP(9, { preset: 'warm-amber' }, 'wissen')], 9);
    expect(q('[data-testid="appearance-bestandteil"]')!.textContent).toBe(
      'appearance.gesperrtBestandteil'
    );
    const regler = q('[data-testid="appearance-regler"]') as HTMLFieldSetElement;
    expect(regler.disabled).toBe(true);
    // A control in the locked fieldset is locked — it shows the state, changes nothing.
    const dichte = q('[data-testid="appearance-density"]') as HTMLSelectElement;
    expect(dichte.matches(':disabled')).toBe(true);
    expect((q('[data-testid="appearance-preset"]') as HTMLSelectElement).value).toBe('warm-amber');
    expect((q('[data-testid="appearance-save"]') as HTMLButtonElement).disabled).toBe(true);
  });

  it('eine gewöhnliche App: Regler offen, kein Hinweis', async () => {
    await zeige([APP(5, { generation: 2 })], 5);
    expect(q('[data-testid="appearance-bestandteil"]')).toBeNull();
    expect((q('[data-testid="appearance-regler"]') as HTMLFieldSetElement).disabled).toBe(false);
  });

  it('ein fester Bestandteil: gesperrt', async () => {
    await zeige([APP(9, undefined, 'wissen')], 9);
    expect((q('[data-testid="appearance-stil-weich"]') as HTMLButtonElement).disabled).toBe(true);
    expect(q('[data-testid="appearance-stil"]')!.textContent).toContain(
      'appearance.stil.bestandteil'
    );
  });
});
