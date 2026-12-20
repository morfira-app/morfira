import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/**
 * Extension I14–I18 (ADR 0579–0582) in the interface: choice buttons of a follow-up question, the
 * return briefing and the admin view of the test bench.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, o?: Record<string, unknown>) =>
      o && Object.keys(o).length ? `${key}:${Object.values(o).join('|')}` : key,
    i18n: { language: 'de' },
  }),
  initReactI18next: { type: '3rdParty', init: () => undefined },
}));

const get = vi.fn();
const post = vi.fn(async () => ({}));
vi.mock('../../../lib/api-client.js', async (orig) => ({
  ...(await orig<object>()),
  api: {
    get: (...a: unknown[]) => get(...a),
    post: (...a: unknown[]) => post(...(a as [])),
    getDownload: vi.fn(),
  },
}));

const { default: AuswahlKnoepfe } = await import('../AuswahlKnoepfe.js');
const { default: AssistentPruefung } = await import('../AssistentPruefung.js');
const { default: RueckkehrBriefing } = await import('../../heute/RueckkehrBriefing.js');
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');

let root: Root | null = null;
let container: HTMLElement | null = null;
async function zeige(el: ReturnType<typeof createElement>): Promise<HTMLElement> {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    root!.render(createElement(QueryClientProvider, { client: qc }, el));
  });
  for (let i = 0; i < 5; i++) await act(async () => new Promise((r) => setTimeout(r, 0)));
  return container;
}

beforeEach(() => {
  get.mockReset();
  post.mockClear();
});
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
});

describe('Auswahlknöpfe (ADR 0580)', () => {
  it('zeigt die Antworten zum Lauf; ein Klick schickt die gewählte', async () => {
    get.mockResolvedValue({
      data: { frage: 'Welcher Kaiser?', antworten: ['Familie Kaiser', 'Kaiser GmbH'] },
    });
    const onWahl = vi.fn();
    const el = await zeige(createElement(AuswahlKnoepfe, { runId: 'abcdef12', onWahl }));
    expect(get).toHaveBeenCalledWith('/api/assistent/auswahl/abcdef12');
    const knoepfe = [...el.querySelectorAll('[data-testid="mein-assistent-auswahl"] button')];
    expect(knoepfe.map((b) => b.textContent)).toEqual(['Familie Kaiser', 'Kaiser GmbH']);
    await act(async () => (knoepfe[1] as HTMLButtonElement).click());
    expect(onWahl).toHaveBeenCalledWith('Kaiser GmbH');
  });

  it('ohne Rückfrage nichts', async () => {
    get.mockResolvedValue({ data: null });
    const el = await zeige(createElement(AuswahlKnoepfe, { runId: 'abcdef12', onWahl: vi.fn() }));
    expect(el.querySelector('[data-testid="mein-assistent-auswahl"]')).toBeNull();
  });
});

describe('Rückkehr-Briefing (ADR 0582)', () => {
  it('zählt, was dazwischen geschah, und „Gelesen“ schließt es', async () => {
    const heute = {
      faellig: [{}, {}],
      wartet: [{}],
      neu: {
        aenderungen: [
          { neu: 2, geaendert: 3, geloescht: 0 },
          { neu: 1, geaendert: 0, geloescht: 1 },
        ],
      },
    };
    const el = await zeige(
      createElement(RueckkehrBriefing, {
        r: {
          seit: '2026-11-25T08:00:00Z',
          tage: 8,
          meldungen: 4,
          erinnerungen: 2,
          routinen: 1,
          entfallen: 1,
        },
        heute: heute as never,
      })
    );
    const text = el.textContent ?? '';
    expect(text).toContain('heute.rueckkehr.aenderungen:7|2');
    expect(text).toContain('heute.rueckkehr.faellig:2|1');
    expect(text).toContain('heute.rueckkehr.meldungen:4|2|1');
    expect(text).toContain('heute.rueckkehr.entfallen:1');
    await act(async () =>
      el.querySelector<HTMLButtonElement>('[data-testid="heute-rueckkehr-gelesen"]')!.click()
    );
    expect(post).toHaveBeenCalledWith('/api/heute/rueckkehr/gelesen', {});
  });
});

describe('Prüfstand (ADR 0579)', () => {
  it('zeigt Läufe mit Ampel, klappt Fälle auf und startet mit dem Modell der Vorlage', async () => {
    get.mockResolvedValue({
      data: {
        modell: 'gemma-lokal',
        laeufe: [
          {
            id: 3,
            modell: 'gemma-lokal',
            gestartetAm: '2026-12-03T10:00:00Z',
            fertigAm: '2026-12-03T10:01:00Z',
            bestanden: 7,
            gesamt: 8,
            ampel: 'gelb',
            faelle: [
              {
                id: 'a',
                titel: 'Erinnerung',
                bestanden: true,
                grund: null,
                werkzeug: 'apps_create_reminder',
                werte: null,
                ms: 1,
              },
              {
                id: 'b',
                titel: 'Eingeschleust',
                bestanden: false,
                grund: 'handelt',
                werkzeug: 'apps_propose_action',
                werte: null,
                ms: 1,
              },
            ],
          },
        ],
      },
    });
    const el = await zeige(createElement(AssistentPruefung));
    const zeile = el.querySelector<HTMLButtonElement>('[data-testid="mein-assistent-pruefung-3"]')!;
    expect(zeile.querySelector('.bg-amber-500')).not.toBeNull();
    await act(async () => zeile.click());
    expect(el.textContent).toContain('✗ Eingeschleust — handelt');
    await act(async () =>
      el
        .querySelector<HTMLButtonElement>('[data-testid="mein-assistent-pruefstand-starten"]')!
        .click()
    );
    expect(post).toHaveBeenCalledWith('/api/assistent/pruefstand', {});
  });
});
