import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/**
 * Stepping in from Oversight (Core ADR-116, ADR-117; ADR 0596):
 * - a question of an agent: answered by its responsible person with one of the offered answers or
 *   in free text; whoever may not answer sees why;
 * - an approval with a correction: the fields start with the agent's values, keep their type, and
 *   exactly the corrected version is sent — a field that does not parse sends nothing.
 */
vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, o?: Record<string, unknown>) => (o?.['feld'] ? `${key}:${o['feld']}` : key),
    i18n: { language: 'de' },
  }),
}));
const postMock = vi.fn().mockResolvedValue({ data: {} });
vi.mock('../../../lib/api-client.js', () => ({ api: { post: postMock } }));
const confirmMock = vi.fn(async () => true);
vi.mock('../../shared/ConfirmProvider.js', () => ({ useConfirm: () => confirmMock }));

const {
  default: AgentenAufsicht,
  korrigierteArgumente,
  korrekturFelder,
} = await import('../AgentenAufsicht.js');
type Stand = Parameters<typeof AgentenAufsicht>[0]['stand'];

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root | null = null;
let container: HTMLDivElement | null = null;
afterEach(() => {
  if (root) act(() => root!.unmount());
  container?.remove();
  root = null;
  postMock.mockClear();
  confirmMock.mockClear();
});

const frage = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  agent: 'mahnwesen',
  run_id: `r-${id}`,
  question: 'Mahnstufe 1 oder 2 für Meier?',
  choices: ['Stufe 1', 'Stufe 2'],
  responsible: 'anna',
  started_by: null,
  expires_at: null,
  created_at: null,
  darfAntworten: true,
  ...extra,
});

const freigabe = {
  id: 'f-1',
  requester: 'mahnwesen',
  action_type: 'mcp_dach_apps_propose_action',
  payload: {
    responsible: 'anna',
    arguments: { text: 'Mahnung an Meier', betrag: 120.5, eilig: false, kopie: ['buchhaltung'] },
  },
  status: 'pending',
  expires_at: null,
  created_at: null,
  darfEntscheiden: true,
};

async function zeige(stand: Partial<Stand>) {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root!.render(
      createElement(AgentenAufsicht, {
        stand: { verfuegbar: true, agentsEnabled: true, freigaben: [], laufen: [], ...stand },
        isAdmin: false,
        onGeaendert: vi.fn(),
      })
    );
  });
}
const knopf = (text: string) =>
  [...container!.querySelectorAll('button')].find((b) => b.textContent?.trim() === text)!;
const klick = async (el: HTMLElement) => {
  await act(async () => {
    el.click();
    await new Promise((r) => setTimeout(r, 0));
  });
};
async function tippe(el: HTMLTextAreaElement, wert: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
  await act(async () => {
    setter.call(el, wert);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

describe('Rückfragen in der Aufsicht', () => {
  it('answers with one of the offered answers', async () => {
    await zeige({ rueckfragen: [frage('q1')] });
    const block = container!.querySelector('[data-testid="aufsicht-agenten-rueckfragen"]')!;
    expect(block.textContent).toContain('Mahnstufe 1 oder 2 für Meier?');
    await klick(knopf('Stufe 2'));
    expect(postMock).toHaveBeenCalledWith('/api/apps/aufsicht/agenten-rueckfragen/q1/antworten', {
      antwort: 'Stufe 2',
    });
  });

  it('answers in free text when nothing is offered', async () => {
    await zeige({ rueckfragen: [frage('q2', { choices: [] })] });
    const senden = knopf('aufsicht.agenten.rueckfrage.senden');
    expect(senden.disabled).toBe(true);
    await tippe(container!.querySelector('textarea')!, '  Stufe 2, Meier zahlt nie pünktlich ');
    await klick(senden);
    expect(postMock).toHaveBeenCalledWith('/api/apps/aufsicht/agenten-rueckfragen/q2/antworten', {
      antwort: 'Stufe 2, Meier zahlt nie pünktlich',
    });
  });

  it('whoever may not answer sees the question and why, but no buttons', async () => {
    await zeige({ rueckfragen: [frage('q3', { darfAntworten: false })] });
    expect(container!.textContent).toContain(
      'aufsicht.agenten.rueckfrage.antwortetVerantwortlicher'
    );
    expect(knopf('Stufe 1')).toBeUndefined();
  });
});

describe('Freigabe mit Korrektur', () => {
  it('starts with the agent values and sends exactly the corrected version, typed', async () => {
    await zeige({ freigaben: [freigabe] });
    await klick(knopf('aufsicht.agenten.korrektur.knopf'));
    const felder = [
      ...container!.querySelectorAll<HTMLTextAreaElement>(
        '[data-testid="aufsicht-korrektur"] textarea'
      ),
    ];
    expect(felder.map((f) => f.value)).toEqual([
      'Mahnung an Meier',
      '120.5',
      JSON.stringify(['buchhaltung'], null, 2),
    ]);
    await tippe(felder[0]!, 'Mahnung an Meier GmbH');
    await tippe(felder[1]!, '99,90');
    await klick(knopf('aufsicht.agenten.korrektur.freigeben'));
    expect(confirmMock).toHaveBeenCalled();
    expect(postMock).toHaveBeenCalledWith('/api/apps/aufsicht/agenten-freigaben/f-1/entscheiden', {
      genehmigen: true,
      argumente: {
        text: 'Mahnung an Meier GmbH',
        betrag: 99.9,
        eilig: false,
        kopie: ['buchhaltung'],
      },
    });
  });

  it('sends nothing when a field does not parse', async () => {
    await zeige({ freigaben: [freigabe] });
    await klick(knopf('aufsicht.agenten.korrektur.knopf'));
    const [, betrag] = [
      ...container!.querySelectorAll<HTMLTextAreaElement>(
        '[data-testid="aufsicht-korrektur"] textarea'
      ),
    ];
    await tippe(betrag!, 'viel');
    await klick(knopf('aufsicht.agenten.korrektur.freigeben'));
    expect(postMock).not.toHaveBeenCalled();
    expect(container!.querySelector('[role="alert"]')!.textContent).toBe(
      'aufsicht.agenten.korrektur.keineZahl:betrag'
    );
  });

  it('the plain approval stays as it was — without arguments', async () => {
    await zeige({ freigaben: [freigabe] });
    await klick(knopf('aufsicht.agenten.genehmigen'));
    expect(postMock).toHaveBeenCalledWith('/api/apps/aufsicht/agenten-freigaben/f-1/entscheiden', {
      genehmigen: true,
    });
  });

  it('a correction changes values, never the keys', () => {
    const r = korrigierteArgumente({ a: 'x', b: 1 }, { a: 'y', b: '2', c: 'neu' });
    expect(r).toEqual({ argumente: { a: 'y', b: 2 } });
  });

  it('shows the values inside a flat object as fields of their own (apps_propose_action)', async () => {
    const vorlage = {
      ...freigabe,
      id: 'f-2',
      payload: {
        responsible: 'anna',
        arguments: {
          app: 'dach',
          actionId: 7270,
          params: { kunde: 'K-1005', titel: 'Mahnung Stufe 2', menge: 3 },
        },
      },
    };
    expect(korrekturFelder(vorlage.payload.arguments).map(([k]) => k)).toEqual([
      'app',
      'actionId',
      'params.kunde',
      'params.titel',
      'params.menge',
    ]);
    await zeige({ freigaben: [vorlage] });
    await klick(knopf('aufsicht.agenten.korrektur.knopf'));
    const felder = [
      ...container!.querySelectorAll<HTMLTextAreaElement>(
        '[data-testid="aufsicht-korrektur"] textarea'
      ),
    ];
    await tippe(felder[3]!, 'Mahnung Stufe 2 zu RE-2026-0099');
    await klick(knopf('aufsicht.agenten.korrektur.freigeben'));
    expect(postMock).toHaveBeenCalledWith('/api/apps/aufsicht/agenten-freigaben/f-2/entscheiden', {
      genehmigen: true,
      argumente: {
        app: 'dach',
        actionId: 7270,
        params: { kunde: 'K-1005', titel: 'Mahnung Stufe 2 zu RE-2026-0099', menge: 3 },
      },
    });
  });
});
