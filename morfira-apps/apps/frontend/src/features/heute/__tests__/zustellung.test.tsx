import { describe, it, expect, vi, beforeAll, afterEach, beforeEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/**
 * The delivery of the page "Heute" (Today) (ADR 0549): off until the person switches it on; the
 * fields appear only when they mean something (quiet time only with "Dringendes" (urgent), email
 * only with delivery and an approved domain); what stands in the form is saved. Plus the approval
 * of the domains for the admin.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, o?: Record<string, unknown>) =>
      o ? `${key}:${Object.values(o).join('|')}` : key,
    i18n: { language: 'de', changeLanguage: vi.fn() },
  }),
  initReactI18next: { type: '3rdParty', init: () => undefined },
}));

let eigene: Record<string, unknown>;
let antwortFehler: string | null = null;
const get = vi.fn(async (_pfad: string) => ({ data: eigene }));
const put = vi.fn(async (_pfad: string, body: Record<string, unknown>) => {
  if (antwortFehler) throw new Error(antwortFehler);
  eigene = { ...eigene, ...body };
  return { data: eigene };
});
vi.mock('../../../lib/api-client.js', async (orig) => ({
  ...(await orig<object>()),
  api: {
    get: (p: string) => get(p),
    put: (p: string, b: Record<string, unknown>) => put(p, b),
  },
}));

let domains: string[] = [];
const emailDomainsSetzen = vi.fn(async (d: string[]) => {
  domains = d;
  return { emailDomains: d };
});
let modell = { heuteModell: '', heuteModellExtern: false };
let modellFehler: string | null = null;
const heuteModellSetzen = vi.fn(async (m: string, extern: boolean) => {
  if (modellFehler) throw new Error(modellFehler);
  modell = { heuteModell: m, heuteModellExtern: extern };
  return modell;
});
vi.mock('../../mein-assistent/api.js', () => ({
  assistentApi: {
    einstellungen: async () => ({ erlaubt: true, emailDomains: domains, ...modell }),
    emailDomainsSetzen: (d: string[]) => emailDomainsSetzen(d),
    heuteModellSetzen: (m: string, extern: boolean) => heuteModellSetzen(m, extern),
  },
}));

const { default: Zustellung } = await import('../Zustellung.js');
const { default: EmailDomains } = await import('../EmailDomains.js');
const { default: HeuteModell } = await import('../HeuteModell.js');
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLElement | undefined;
let root: Root | undefined;

async function zeige(el: ReturnType<typeof createElement>) {
  container = document.createElement('div');
  document.body.appendChild(container);
  const r = createRoot(container);
  root = r;
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    r.render(createElement(QueryClientProvider, { client: qc }, el));
  });
  await act(async () => {
    await new Promise((res) => setTimeout(res, 0));
  });
  return container;
}
const q = <T extends HTMLElement>(c: HTMLElement, id: string) =>
  c.querySelector<T>(`[data-testid="${id}"]`);
const klick = async (el: HTMLElement) => {
  await act(async () => {
    el.click();
    await new Promise((res) => setTimeout(res, 0));
  });
};
/** Set a value so that React sees the change. */
const tippe = async (el: HTMLInputElement | HTMLSelectElement, wert: string) => {
  const prototyp =
    el instanceof HTMLSelectElement ? HTMLSelectElement.prototype : HTMLInputElement.prototype;
  const setter = Object.getOwnPropertyDescriptor(prototyp, 'value')!.set!;
  await act(async () => {
    setter.call(el, wert);
    el.dispatchEvent(
      new Event(el instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true })
    );
  });
};

beforeEach(() => {
  eigene = {
    regler: 'aus',
    stunde: 7,
    zeitzone: null,
    ruheVon: null,
    ruheBis: null,
    email: null,
    perEmail: false,
    emailDomains: [],
    emailVerfuegbar: false,
  };
  antwortFehler = null;
  domains = [];
  get.mockClear();
  put.mockClear();
  emailDomainsSetzen.mockClear();
  modell = { heuteModell: '', heuteModellExtern: false };
  modellFehler = null;
  heuteModellSetzen.mockClear();
});

afterEach(() => {
  act(() => root?.unmount());
  if (container) document.body.removeChild(container);
  container = undefined;
});

describe('Zustellung', () => {
  it('ist aus und zeigt dann nur den Regler', async () => {
    const c = await zeige(createElement(Zustellung));
    expect(get).toHaveBeenCalledWith('/api/heute/einstellungen');
    expect(q<HTMLInputElement>(c, 'heute-regler-aus')!.checked).toBe(true);
    for (const feld of ['heute-stunde', 'heute-zeitzone', 'heute-ruhe', 'heute-email']) {
      expect(q(c, feld)).toBeNull();
    }
  });

  it('eingeschaltet: Stunde und Zeitzone; die Ruhezeit erst mit „Dringendes“', async () => {
    const c = await zeige(createElement(Zustellung));
    await klick(q(c, 'heute-regler-zusammenfassung')!);
    expect(q(c, 'heute-stunde')).not.toBeNull();
    expect(q(c, 'heute-zeitzone')).not.toBeNull();
    expect(q(c, 'heute-ruhe')).toBeNull();
    await klick(q(c, 'heute-regler-zusammenfassung-und-dringendes')!);
    expect(q(c, 'heute-ruhe')).not.toBeNull();
    expect(q(c, 'heute-ruhe-von')).toBeNull();
    await klick(q(c, 'heute-ruhe')!);
    expect(q<HTMLSelectElement>(c, 'heute-ruhe-von')!.value).toBe('20');
    expect(q<HTMLSelectElement>(c, 'heute-ruhe-bis')!.value).toBe('7');
  });

  it('speichert, was im Formular steht — und sagt es', async () => {
    const c = await zeige(createElement(Zustellung));
    await klick(q(c, 'heute-regler-zusammenfassung-und-dringendes')!);
    await tippe(q<HTMLSelectElement>(c, 'heute-stunde')!, '6');
    await tippe(q<HTMLInputElement>(c, 'heute-zeitzone')!, 'America/New_York');
    await klick(q(c, 'heute-ruhe')!);
    await klick(q(c, 'heute-zustellung-speichern')!);
    expect(put).toHaveBeenCalledWith('/api/heute/einstellungen', {
      regler: 'zusammenfassung-und-dringendes',
      stunde: 6,
      zeitzone: 'America/New_York',
      ruheVon: 20,
      ruheBis: 7,
      email: '',
      perEmail: false,
    });
    expect(q(c, 'heute-zustellung-gespeichert')).not.toBeNull();
  });

  it('ohne Versand oder ohne freigegebene Domain gibt es kein Feld für die Adresse — und es steht da', async () => {
    eigene = { ...eigene, regler: 'zusammenfassung', emailVerfuegbar: true, emailDomains: [] };
    const c = await zeige(createElement(Zustellung));
    expect(q(c, 'heute-email')).toBeNull();
    expect(q(c, 'heute-email-aus')).not.toBeNull();
  });

  it('mit Versand und Domain: Adresse eintragen, dann erst „per E-Mail“', async () => {
    eigene = {
      ...eigene,
      regler: 'zusammenfassung',
      emailVerfuegbar: true,
      emailDomains: ['firma.de'],
    };
    const c = await zeige(createElement(Zustellung));
    expect(q(c, 'heute-email')!.parentElement!.textContent).toContain('firma.de');
    expect(q<HTMLInputElement>(c, 'heute-per-email')!.disabled).toBe(true);
    await tippe(q<HTMLInputElement>(c, 'heute-email')!, 'anna@firma.de');
    expect(q<HTMLInputElement>(c, 'heute-per-email')!.disabled).toBe(false);
    await klick(q(c, 'heute-per-email')!);
    await klick(q(c, 'heute-zustellung-speichern')!);
    expect(put.mock.calls[0]![1]).toMatchObject({ email: 'anna@firma.de', perEmail: true });
  });

  it('zeigt, was der Server ablehnt, und behält die Eingabe', async () => {
    eigene = {
      ...eigene,
      regler: 'zusammenfassung',
      emailVerfuegbar: true,
      emailDomains: ['firma.de'],
    };
    antwortFehler = 'Die Adresse muss in einer freigegebenen Domain liegen: firma.de';
    const c = await zeige(createElement(Zustellung));
    await tippe(q<HTMLInputElement>(c, 'heute-email')!, 'anna@privat.example');
    await klick(q(c, 'heute-zustellung-speichern')!);
    expect(c.querySelector('[role="alert"]')!.textContent).toContain('freigegebenen Domain');
    expect(q<HTMLInputElement>(c, 'heute-email')!.value).toBe('anna@privat.example');
    expect(q(c, 'heute-zustellung-gespeichert')).toBeNull();
  });
});

describe('Erlaubte Domains (Admin)', () => {
  it('zeigt die geltenden und speichert die eingegebenen als Liste', async () => {
    domains = ['firma.de'];
    const c = await zeige(createElement(EmailDomains));
    const feld = q<HTMLInputElement>(c, 'heute-email-domains-feld')!;
    expect(feld.value).toBe('firma.de');
    // Without a change there is nothing to save.
    expect(q<HTMLButtonElement>(c, 'heute-email-domains-speichern')!.disabled).toBe(true);
    await tippe(feld, 'firma.de, lindner-dach.de');
    await klick(q(c, 'heute-email-domains-speichern')!);
    expect(emailDomainsSetzen).toHaveBeenCalledWith(['firma.de', 'lindner-dach.de']);
  });

  it('leer heißt: keine Domain', async () => {
    domains = ['firma.de'];
    const c = await zeige(createElement(EmailDomains));
    await tippe(q<HTMLInputElement>(c, 'heute-email-domains-feld')!, '');
    await klick(q(c, 'heute-email-domains-speichern')!);
    expect(emailDomainsSetzen).toHaveBeenCalledWith([]);
  });
});

describe('Modell für den Text (Admin, ADR 0550)', () => {
  it('zeigt das geltende Modell und speichert das eingegebene — ohne Haken bleibt es im Haus', async () => {
    modell = { heuteModell: '@ollama-lokal/gemma-4-12b', heuteModellExtern: false };
    const c = await zeige(createElement(HeuteModell));
    const feld = q<HTMLInputElement>(c, 'heute-modell-feld')!;
    expect(feld.value).toBe('@ollama-lokal/gemma-4-12b');
    expect(q<HTMLButtonElement>(c, 'heute-modell-speichern')!.disabled).toBe(true);
    await tippe(feld, ' @ollama-lokal/bonsai-27b ');
    await klick(q(c, 'heute-modell-speichern')!);
    expect(heuteModellSetzen).toHaveBeenCalledWith('@ollama-lokal/bonsai-27b', false);
  });

  it('ein Modell außer Haus braucht den Haken — der Server sagt es, die Eingabe bleibt', async () => {
    modellFehler = 'Dieses Modell verlässt das Haus. Dafür braucht es die ausdrückliche Freigabe.';
    const c = await zeige(createElement(HeuteModell));
    await tippe(q<HTMLInputElement>(c, 'heute-modell-feld')!, '@openrouter/irgendwas');
    await klick(q(c, 'heute-modell-speichern')!);
    expect(c.querySelector('[role="alert"]')!.textContent).toContain('ausdrückliche Freigabe');
    expect(q<HTMLInputElement>(c, 'heute-modell-feld')!.value).toBe('@openrouter/irgendwas');
    modellFehler = null;
    await klick(q(c, 'heute-modell-extern')!);
    await klick(q(c, 'heute-modell-speichern')!);
    expect(heuteModellSetzen).toHaveBeenLastCalledWith('@openrouter/irgendwas', true);
  });

  it('leer heißt: kein Text', async () => {
    modell = { heuteModell: '@ollama-lokal/gemma-4-12b', heuteModellExtern: false };
    const c = await zeige(createElement(HeuteModell));
    await tippe(q<HTMLInputElement>(c, 'heute-modell-feld')!, '');
    await klick(q(c, 'heute-modell-speichern')!);
    expect(heuteModellSetzen).toHaveBeenCalledWith('', false);
  });
});
