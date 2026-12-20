import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/**
 * “Where is data about this person?” in the administration (ADR 0617): the page asks for a search
 * term and/or a login name, shows places — app, table, record keys, counts — and says what the answer
 * cannot know. A text search is no proof that nothing else exists, and the page must not read as one.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, o?: Record<string, unknown>) =>
      o && 'count' in o ? `${key}:${String(o['count'])}` : key,
    i18n: { language: 'de' },
  }),
}));
vi.mock('../features/admin/AdminPageShell.js', () => ({
  default: ({ children }: { children: unknown }) => createElement('div', null, children as never),
}));
const { get } = vi.hoisted(() => ({ get: vi.fn() }));
vi.mock('../lib/api-client.js', () => ({ api: { get } }));

const { default: AdminPersonAuskunft } =
  await import('../features/admin/accounts/AdminPersonAuskunft.js');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

const ANTWORT = {
  begriff: 'Meier',
  login: 'e.meier',
  apps: [
    {
      appId: 7,
      name: 'Werkstatt',
      slug: 'werkstatt',
      tabellen: [
        { collection: 'kunden', anzahl: 2, mehr: false, schluessel: ['K1', 'K9'] },
        { collection: 'auftraege', anzahl: 1000, mehr: true, schluessel: ['A1'] },
      ],
    },
  ],
  orte: [
    { ort: 'audit', anzahl: 12 },
    { ort: 'assistent', anzahl: 3 },
  ],
  nichtGelesen: ['Altbestand'],
  erstelltAm: '2026-12-17T10:00:00.000Z',
};

let container: HTMLElement;
let root: Root;

function zeige() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  act(() => root.render(createElement(AdminPersonAuskunft)));
}
const $ = <T extends HTMLElement = HTMLElement>(id: string) =>
  container.querySelector<T>(`[data-testid="${id}"]`);
function tippe(id: string, value: string) {
  act(() => {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    setter.call($(id), value);
    $(id)!.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function suche() {
  await act(async () => {
    container
      .querySelector('form')!
      .dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
    await new Promise((r) => setTimeout(r, 0));
  });
}

beforeEach(() => {
  get.mockReset().mockResolvedValue({ data: ANTWORT });
  zeige();
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('Auskunft zu einer Person (ADR 0617)', () => {
  it('sucht erst mit drei Zeichen — oder mit einem Anmeldenamen allein', () => {
    const knopf = $<HTMLButtonElement>('auskunft-suchen')!;
    expect(knopf.disabled).toBe(true);
    tippe('auskunft-begriff', 'Me');
    expect(knopf.disabled).toBe(true);
    tippe('auskunft-begriff', 'Mei');
    expect(knopf.disabled).toBe(false);
    tippe('auskunft-begriff', '');
    tippe('auskunft-login', 'e.meier');
    expect(knopf.disabled).toBe(false);
  });

  it('zeigt Fundstellen je App und Tabelle, die festen Orte — und was die Auskunft nicht weiß', async () => {
    tippe('auskunft-begriff', ' Meier ');
    tippe('auskunft-login', 'e.meier');
    await suche();
    expect(get).toHaveBeenCalledWith('/api/admin/personen-auskunft?q=Meier&login=e.meier');

    const app = $('auskunft-app-werkstatt')!;
    expect(app.textContent).toContain('Werkstatt');
    expect(app.textContent).toContain('kunden');
    expect(app.textContent).toContain('personAuskunft.records:2');
    expect(app.textContent).toContain('K1, K9');
    // A table that hit the cap says so instead of pretending to a count.
    expect(app.textContent).toContain('personAuskunft.recordsMore:1000');

    expect($('auskunft-orte')!.textContent).toContain('personAuskunft.place.audit');
    expect($('auskunft-orte')!.textContent).toContain('12');
    expect($('auskunft-luecke')!.textContent).toContain('personAuskunft.notRead');
    expect($('auskunft-ergebnis')!.textContent).toContain('personAuskunft.limits');
    expect($('auskunft-download')).not.toBeNull();
  });

  it('ohne Fundstelle sagt sie das — mit denselben Grenzen', async () => {
    get.mockResolvedValue({
      data: { ...ANTWORT, apps: [], orte: [], nichtGelesen: [] },
    });
    tippe('auskunft-begriff', 'Niemand');
    await suche();
    expect($('auskunft-leer')!.textContent).toBe('personAuskunft.nothing');
    expect($('auskunft-ergebnis')!.textContent).toContain('personAuskunft.limits');
    expect($('auskunft-download')).toBeNull();
  });
});
