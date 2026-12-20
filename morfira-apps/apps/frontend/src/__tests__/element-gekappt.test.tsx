import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { PageElement } from '@morfira/types';

/**
 * ADR 0307 — a source that cuts off at its default limit tells the user. Until then
 * “gekappt” (capped) appeared only in inspection mode (ADR 0078): a list with 1000 of 3000 rows looked
 * complete.
 */

vi.mock('react-i18next', async (orig) => ({
  ...(await orig<typeof import('react-i18next')>()),
  useTranslation: () => ({
    t: (key: string, p?: Record<string, unknown>) => (p ? `${key} ${JSON.stringify(p)}` : key),
    i18n: { language: 'de' },
  }),
}));
vi.mock('@tanstack/react-router', () => ({ useNavigate: () => vi.fn(), useParams: () => ({}) }));

const { ElementWrapper } = await import('../features/page-viewer/ElementWrapper.js');
const { kalenderUmgebung, nachladen } = await import('./kalender-umgebung.js');
const { default: EmptyState } = await import('../features/elements/EmptyState.js');

let container: HTMLDivElement | undefined;
let root: Root | undefined;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
});

const ELEMENT = {
  id: 4,
  ref_name: 'liste',
  element_type: 'table',
  config: {},
} as unknown as PageElement;

async function rahmen(
  reload: Parameters<typeof nachladen>[0],
  kind: ReturnType<typeof createElement> = createElement('p', null, 'x')
) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      kalenderUmgebung(
        createElement(ElementWrapper, {
          element: ELEMENT,
          children: kind,
        }),
        { reload: nachladen(reload) }
      )
    );
  });
  return container.querySelector<HTMLElement>('[data-testid="element-truncated"]');
}

describe('Hinweis auf eine gekappte Quelle', () => {
  it('steht am Element, mit der Grenze', async () => {
    const hinweis = await rahmen({ truncated: { 4: 1000 } });
    expect(hinweis?.textContent).toBe('dataSource.truncated {"n":"1.000"}');
    expect(hinweis?.getAttribute('title')).toContain('dataSource.truncatedHint ');
  });

  it('fehlt, wenn die Quelle nicht gekappt hat oder ein anderes Element betroffen ist', async () => {
    expect(await rahmen({})).toBeNull();
    act(() => root!.unmount());
    container!.remove();
    expect(await rahmen({ truncated: { 5: 1000 } })).toBeNull();
  });

  it('weicht dem Fehlerhinweis — eine gescheiterte Quelle hat keine Zeilen zu zählen', async () => {
    expect(
      await rahmen({ truncated: { 4: 1000 }, elementErrors: { 4: { kind: 'failed' } } })
    ).toBeNull();
  });
});

describe('Fehlerhinweis einer Operations-Quelle (ADR 0443, Abnahme)', () => {
  it('Admins sehen den übersetzten Satz aus den Teilen, nicht „connector_call …“', async () => {
    await rahmen({
      elementErrors: {
        4: {
          kind: 'failed',
          detail:
            'connector_call Graph/personen: the service answered HTTP 403 — the service said: nein',
          schritt: {
            art: 'connector_status',
            teile: { connector: 'Graph', operation: 'personen', status: 403 },
            gegenstelle: 'nein',
          },
        },
      },
    });
    const satz = container!.querySelector('[data-testid="quelle-schrittfehler"]');
    expect(satz?.textContent).toMatch(/^stepFail\.connector_status .*"status":403/);
    expect(satz?.textContent).toContain('— stepFail.gegenstelle: nein');
    expect(container!.textContent).not.toContain('connector_call');
  });

  it('ohne Teile bleibt der Text des Servers (freie api-Quelle)', async () => {
    await rahmen({ elementErrors: { 4: { kind: 'failed', detail: 'HTTP 500 from x' } } });
    expect(container!.querySelector('[data-testid="quelle-schrittfehler"]')).toBeNull();
    expect(container!.textContent).toContain('HTTP 500 from x');
  });
});

describe('Leerzustand einer nicht abgefragten Quelle (Abnahme, ADR 0443)', () => {
  const leer = () =>
    createElement(EmptyState, {
      reason: 'no-rows',
      element: { ...ELEMENT, data_source: { type: 'api' } } as unknown as PageElement,
      message: 'Nichts zum Abrechnen – alles erledigt.',
    });

  it('fehlt ein Wert, sagt das Element „wartet“ — nicht „abgefragt, nichts gefunden“, nicht der eigene Leertext', async () => {
    await rahmen({ waiting: { 4: true } }, leer());
    expect(container!.textContent).toContain('emptyState.waiting.title');
    expect(container!.textContent).toContain('emptyState.waiting.hint');
    expect(container!.textContent).not.toContain('alles erledigt');
  });

  it('abgefragt und leer: der eigene Leertext bleibt', async () => {
    await rahmen({}, leer());
    expect(container!.textContent).toContain('alles erledigt');
    expect(container!.textContent).not.toContain('emptyState.waiting');
  });
});
