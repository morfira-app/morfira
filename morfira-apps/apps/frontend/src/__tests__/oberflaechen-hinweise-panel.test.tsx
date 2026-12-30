import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, type ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { reiterBekannt, type BuilderProblem } from '@morfira/builder-shared';
import { reiterIndex } from '../features/elements/tabs/reiter-wahl.js';
import { oberflaechenKontext } from '../features/page-editor/oberflaechen-kontext.js';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
  initReactI18next: { type: '3rdParty', init: () => {} },
}));

const { default: BuilderShellLayout } =
  await import('../features/builder-shell/BuilderShellLayout.js');
const { default: BuilderProblemsPanel } =
  await import('../features/builder-shell/BuilderProblemsPanel.js');

/**
 * Interface linter in the Problems panel (ADR 0486): Notices appear in the list with their own icon,
 * do not count as a problem on the button, and the linter reads tab anchors like the element.
 */

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
let container: HTMLDivElement | undefined;
let root: Root | undefined;
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
});
function zeige(el: ReactElement): HTMLDivElement {
  if (!container) {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  }
  act(() => root!.render(el));
  return container;
}

const hinweis = (id: string): BuilderProblem => ({
  id,
  severity: 'info',
  messageKey: 'problems.surfaceListWithoutEmptyText',
  messageParams: { element: 'liste' },
  targetId: 1,
});
const warnung: BuilderProblem = {
  id: 'w',
  severity: 'warning',
  messageKey: 'problems.designNoHeader',
};

describe('Reiter-Anker: Linter und Element lesen gleich', () => {
  it('reiterBekannt (builder-shared) = reiterIndex (Element) ≠ null, über alle Randfälle', () => {
    const tabs = [{ key: 'fristen' }, { key: 'maengel' }, {}, { key: '7' }, { key: '  ' }];
    for (const wert of [
      'fristen',
      ' maengel ',
      '1',
      '3',
      '5',
      '6',
      '7',
      '0',
      'x',
      '',
      '-1',
      '2.0',
    ]) {
      expect(reiterBekannt(tabs, wert), wert).toBe(reiterIndex(tabs, wert) !== null);
    }
  });
});

describe('Probleme-Panel mit Hinweisen', () => {
  it('ein Hinweis trägt das Hinweis-Symbol und steht hinter den Warnungen', () => {
    const c = zeige(<BuilderProblemsPanel problems={[hinweis('h'), warnung]} onClose={() => {}} />);
    const eintraege = [...c.querySelectorAll('li')];
    expect(eintraege[0]!.textContent).toContain('problems.designNoHeader');
    expect(eintraege[1]!.textContent).toContain('problems.surfaceListWithoutEmptyText');
    expect(eintraege[1]!.querySelector('[aria-label="problems.hintLabel"]')).not.toBeNull();
    expect(eintraege[0]!.querySelector('[aria-label="problems.hintLabel"]')).toBeNull();
  });

  it('der Knopf zählt nur Fehler und Warnungen — Hinweise allein zeigt er gedämpft', () => {
    const c = zeige(
      <BuilderShellLayout
        isDirty={false}
        isSaving={false}
        onSave={() => {}}
        problems={[hinweis('a'), hinweis('b'), warnung]}
      >
        <div />
      </BuilderShellLayout>
    );
    const knopf = () => c.querySelector('[title="problems.title"]')!;
    expect(knopf().textContent).toBe('1');
    zeige(
      <BuilderShellLayout
        isDirty={false}
        isSaving={false}
        onSave={() => {}}
        problems={[hinweis('a'), hinweis('b')]}
      >
        <div />
      </BuilderShellLayout>
    );
    expect(c.querySelector('[data-testid="builder-hint-count"]')?.textContent).toBe('2');
  });
});

describe('oberflaechenKontext (Editor)', () => {
  it('baut Felder, Menü und Schema aus den Editor-Abfragen; ein ungespeichertes Icon zählt', () => {
    const k = oberflaechenKontext({
      generation: 2,
      recordSchemas: [
        { collection: 'auftraege', fields: [{ name: 'status', type: 'select' }, 'kaputt'] },
        { collection: 'artikel', fields: [], keyField: 'nummer' },
      ],
      dbSchema: 'app1',
      seiten: [
        { slug: 'start', meta: { title: 'Start', icon: 'boxicons:bx-home' } },
        { slug: 'alt', is_active: false, meta: { title: 'Alt' } },
        { slug: 'kunden', meta: { title: 'Kunden' } },
      ],
      seite: 'kunden',
      seitenMeta: { title: 'Kunden', icon: 'boxicons:bx-group' },
    });
    expect(k.generation).toBe(2);
    expect(k.felder?.get('auftraege')).toEqual([{ name: 'status', type: 'select' }]);
    // `null` = known without a key field; only then the rule on technical keys may speak (ADR 0639).
    expect([...(k.keyFields ?? [])]).toEqual([
      ['auftraege', null],
      ['artikel', 'nummer'],
    ]);
    expect(k.dbSchema).toBe('app1');
    expect(k.menue?.seiten.map((s) => s.slug)).toEqual(['start', 'kunden']);
    expect(k.menue?.seiten[1]?.meta).toMatchObject({ icon: 'boxicons:bx-group' });
  });

  it('ohne geladene Abfragen fehlen die Teile — die Regeln, die sie brauchen, schweigen', () => {
    expect(oberflaechenKontext({ generation: 1 })).toEqual({ generation: 1 });
  });
});
