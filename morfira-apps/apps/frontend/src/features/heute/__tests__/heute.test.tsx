import { describe, it, expect, vi, beforeAll, afterEach, beforeEach } from 'vitest';
import { createElement, act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/**
 * The page "Heute" (Today) (ADR 0548): it shows what the server has computed — three parts, each
 * only if it contains something; every entry leads to its place (app and page, the note, otherwise
 * Oversight); "gesehen" (seen) names the state the person had in front of them; and it says what is missing.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, o?: Record<string, unknown>) =>
      o ? `${key}:${Object.values(o).join('|')}` : key,
    i18n: { language: 'de', changeLanguage: vi.fn() },
  }),
  initReactI18next: { type: '3rdParty', init: () => undefined },
}));
interface LinkProps {
  children: ReactNode;
  to: string;
  params?: Record<string, string>;
  search?: Record<string, string>;
}
const navigate = vi.fn();
vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to, params, search }: LinkProps) => {
    let pfad = to;
    for (const [k, v] of Object.entries(params ?? {})) pfad = pfad.replace(`$${k}`, v);
    const frage = search ? `?${new URLSearchParams(search).toString()}` : '';
    return createElement('a', { href: pfad + frage }, children);
  },
  useNavigate: () => navigate,
}));

let stand: unknown;
// The delivery settings have their own test (`zustellung.test.tsx`) — here: off.
const zustellung = {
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
let erinnerungen: unknown[] = [];
let routinen: unknown[] = [];
const uebergabeDaten = {
  titel: 'Übergabe von Anna — 2.12.2026',
  markdown: '# Übergabe von Anna\n\n## Fällig\n\n- [ ] Angebot Kaiser\n',
  orte: [
    {
      appId: 4,
      appSlug: 'dach',
      appName: 'Dachdeckerei',
      pageId: 7,
      pageSlug: 'notizen',
      pageTitle: 'Notizen',
      elementId: 9,
      noteParam: 'note',
    },
  ],
};
const get = vi.fn(async (pfad: string) =>
  pfad === '/api/heute/einstellungen'
    ? { data: zustellung }
    : pfad === '/api/heute/erinnerungen'
      ? { data: erinnerungen }
      : pfad === '/api/heute/routinen'
        ? { data: { routinen, max: 10 } }
        : pfad === '/api/heute/uebergabe'
          ? { data: uebergabeDaten }
          : { data: stand }
);
const sammlungen = () => get.mock.calls.filter(([pfad]) => pfad === '/api/heute').length;
let text: { text: string | null; grund: string | null } = { text: null, grund: 'aus' };
const post = vi.fn(async (...a: unknown[]) =>
  a[0] === '/api/heute/text' ? { data: text } : { data: {} }
);
const del = vi.fn(async (..._a: unknown[]) => undefined);
const put = vi.fn(async (..._a: unknown[]) => ({ data: {} }));
vi.mock('../../../lib/api-client.js', async (orig) => ({
  ...(await orig<object>()),
  api: {
    get: (p: string) => get(p),
    post: (...a: unknown[]) => post(...a),
    delete: (...a: unknown[]) => del(...a),
    put: (...a: unknown[]) => put(...a),
  },
}));

const { default: HeutePage } = await import('../HeutePage.js');
const { HeuteKnopf } = await import('../HeuteKnopf.js');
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
const q = (c: HTMLElement, id: string) => c.querySelector(`[data-testid="${id}"]`);

const leer = {
  tag: '2026-12-01',
  zeitzone: 'Europe/Berlin',
  stand: '2026-12-01T08:00:00.000Z',
  faellig: [],
  wartet: [],
  neu: {
    seit: '2026-11-30T23:00:00.000Z',
    gekuerzt: false,
    markiert: false,
    aenderungen: [],
    masse: [],
  },
  quellen: { notizen: 'keine', agenten: true },
  leer: true,
};
const dach = { appSlug: 'dach', appName: 'Dachdeckerei' };
const eintrag = (schluessel: string, e: Record<string, unknown> = {}) => ({
  schluessel,
  art: 'aufgabe',
  titel: `Titel ${schluessel}`,
  zusatz: 'Rechnungsfreigabe',
  ort: { ...dach, pageSlug: 'freigaben', note: null },
  frist: null,
  dringlichkeit: null,
  seit: null,
  ...e,
});

beforeEach(() => {
  stand = leer;
  erinnerungen = [];
  routinen = [];
  text = { text: null, grund: 'aus' };
  get.mockClear();
  post.mockClear();
  del.mockClear();
  navigate.mockClear();
});

afterEach(() => {
  act(() => root?.unmount());
  if (container) document.body.removeChild(container);
  container = undefined;
});

describe('Heute', () => {
  it('liegt nichts an, sagt die Seite genau das — und zeigt keinen leeren Teil', async () => {
    const c = await zeige(createElement(HeutePage));
    expect(get).toHaveBeenCalledWith('/api/heute');
    expect(q(c, 'heute-leer')?.textContent).toBe('heute.nichts');
    for (const teil of ['heute-faellig', 'heute-wartet', 'heute-neu']) {
      expect(q(c, teil)).toBeNull();
    }
  });

  it('Fälliges trägt seine Dringlichkeit; „bald“ nennt den Tag', async () => {
    stand = {
      ...leer,
      leer: false,
      faellig: [
        eintrag('aufgabe:3', { dringlichkeit: 'ueberfaellig', frist: '2026-11-30' }),
        eintrag('aufgabe:1', { dringlichkeit: 'bald', frist: '2026-12-02' }),
      ],
    };
    const c = await zeige(createElement(HeutePage));
    expect(q(c, 'heute-leer')).toBeNull();
    const zeilen = [...q(c, 'heute-faellig')!.querySelectorAll('li')];
    expect(zeilen).toHaveLength(2);
    expect(zeilen[0]!.querySelector('[data-testid="heute-marke-ueberfaellig"]')?.textContent).toBe(
      'heute.dringlichkeit.ueberfaellig'
    );
    expect(zeilen[1]!.querySelector('[data-testid="heute-marke-bald"]')?.textContent).toMatch(
      /^heute\.bis:.*2\..*Dez/
    );
  });

  it('jeder Eintrag führt an seinen Ort: Seite der App, die Notiz, sonst die Aufsicht', async () => {
    stand = {
      ...leer,
      leer: false,
      wartet: [
        eintrag('aufgabe:17'),
        eintrag('notiz:n-1:abc', {
          art: 'notiz',
          ort: { ...dach, pageSlug: 'wissen', note: 'n-1', noteParam: 'note' },
        }),
        // The instance's app "Wissen" (Knowledge) reads `note_id` — the link names what the notebook reads.
        eintrag('notiz:n-2:def', {
          art: 'notiz',
          ort: { ...dach, pageSlug: 'notizen', note: 'n-2', noteParam: 'note_id' },
        }),
        eintrag('vorlage:5', { art: 'vorlage', ort: null }),
        eintrag('aufgabe:9', { ort: { ...dach, pageSlug: null, note: null } }),
      ],
    };
    const c = await zeige(createElement(HeutePage));
    const ziel = (id: string) =>
      q(c, `heute-eintrag-${id}`)!.querySelector('a')!.getAttribute('href');
    expect(ziel('aufgabe:17')).toBe('/dach/freigaben');
    expect(ziel('notiz:n-1:abc')).toBe('/dach/wissen?note=n-1');
    expect(ziel('notiz:n-2:def')).toBe('/dach/notizen?note_id=n-2');
    expect(ziel('vorlage:5')).toBe('/aufsicht');
    expect(ziel('aufgabe:9')).toBe('/dach');
    expect(q(c, 'heute-eintrag-vorlage:5')!.textContent).toContain('heute.art.vorlage');
  });

  it('„Neu“ zeigt Zahlen je Tabelle mit Titel — und nur die, die nicht null sind', async () => {
    stand = {
      ...leer,
      leer: false,
      neu: {
        ...leer.neu,
        aenderungen: [
          {
            ...dach,
            tabelle: 'auftraege',
            titel: 'Aufträge',
            pageSlug: 'auftraege',
            neu: 2,
            geaendert: 0,
            geloescht: 1,
            von: ['bert', 'carla'],
          },
          {
            ...dach,
            tabelle: 'intern',
            titel: 'intern',
            pageSlug: null,
            neu: 0,
            geaendert: 4,
            geloescht: 0,
            von: [],
          },
        ],
        masse: [{ ...dach, von: '', datensaetze: 959, tabellen: 13 }],
      },
    };
    const c = await zeige(createElement(HeutePage));
    const zeile = q(c, 'heute-aenderung-dach-auftraege')!;
    expect(zeile.textContent).toContain('Aufträge');
    expect(zeile.textContent).toContain('heute.neu.neu:2 · heute.neu.geloescht:1');
    expect(zeile.textContent).not.toContain('heute.neu.geaendert');
    expect(zeile.textContent).toContain('heute.neu.von:bert, carla');
    expect(zeile.querySelector('a')!.getAttribute('href')).toBe('/dach/auftraege');
    // Without a page no link — the page promises no target that does not exist.
    expect(q(c, 'heute-aenderung-dach-intern')!.querySelector('a')).toBeNull();
    // The mass change is one row; without an originator it was the system.
    expect(q(c, 'heute-masse-dach')!.textContent).toBe(
      'heute.neu.masse:13|heute.neu.system|959|Dachdeckerei'
    );
  });

  it('„gesehen“ nennt den Stand der gezeigten Sammlung und lädt neu', async () => {
    stand = {
      ...leer,
      leer: false,
      neu: {
        ...leer.neu,
        gekuerzt: true,
        masse: [{ ...dach, von: 'bert', datensaetze: 300, tabellen: 1 }],
      },
    };
    const c = await zeige(createElement(HeutePage));
    expect(q(c, 'heute-neu')!.textContent).toContain('heute.neuGekuerzt');
    await act(async () => {
      (q(c, 'heute-gesehen') as HTMLButtonElement).click();
      await new Promise((res) => setTimeout(res, 0));
    });
    expect(post).toHaveBeenCalledWith('/api/heute/gesehen', { bis: '2026-12-01T08:00:00.000Z' });
    expect(sammlungen()).toBe(2);
  });

  it('sagt, wenn Aufgaben aus Notizen ganz fehlen', async () => {
    stand = { ...leer, quellen: { notizen: 'nicht-erreichbar', agenten: true } };
    const c = await zeige(createElement(HeutePage));
    expect(q(c, 'heute-notizen-fehlen')).not.toBeNull();
    expect(q(c, 'heute-notizen-teilweise')).toBeNull();
  });

  it('sagt, wenn Aufgaben aus Notizen unvollständig sind', async () => {
    stand = { ...leer, quellen: { notizen: 'teilweise', agenten: true } };
    const c = await zeige(createElement(HeutePage));
    expect(q(c, 'heute-notizen-teilweise')).not.toBeNull();
    expect(q(c, 'heute-notizen-fehlen')).toBeNull();
  });

  it('der formulierte Text steht über den Einträgen — mit dem Hinweis, dass sie maßgeblich sind', async () => {
    stand = { ...leer, leer: false, wartet: [eintrag('aufgabe:17')] };
    text = { text: 'Eine Aufgabe wartet auf dich.', grund: null };
    const c = await zeige(createElement(HeutePage));
    // The text arrives after the page: first the collection, then the question to the model.
    await act(async () => {
      await new Promise((res) => setTimeout(res, 0));
    });
    expect(post).toHaveBeenCalledWith('/api/heute/text', {});
    const kasten = q(c, 'heute-text')!;
    expect(kasten.textContent).toContain('Eine Aufgabe wartet auf dich.');
    expect(kasten.textContent).toContain('heute.textHinweis');
    // Above the entries, not in their place.
    expect(q(c, 'heute-eintrag-aufgabe:17')).not.toBeNull();
    expect(
      kasten.compareDocumentPosition(q(c, 'heute-wartet')!) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
  });

  it('ohne Text (kein Modell, verworfen, Fehler) fehlt nur der Kasten — und bei leerer Sammlung fragt die Seite gar nicht', async () => {
    stand = { ...leer, leer: false, wartet: [eintrag('aufgabe:17')] };
    text = { text: null, grund: 'verworfen' };
    const c = await zeige(createElement(HeutePage));
    expect(q(c, 'heute-text')).toBeNull();
    expect(q(c, 'heute-eintrag-aufgabe:17')).not.toBeNull();
    act(() => root?.unmount());
    document.body.removeChild(c);
    post.mockClear();
    stand = leer;
    await zeige(createElement(HeutePage));
    expect(post).not.toHaveBeenCalled();
  });

  it('„Später“ zeigt erst auf Klick die beiden Dauern — und stellt dann zurück (ADR 0558)', async () => {
    stand = { ...leer, leer: false, wartet: [eintrag('aufgabe:17')] };
    const c = await zeige(createElement(HeutePage));
    expect(q(c, 'heute-spaeter-morgen-aufgabe:17')).toBeNull();
    await act(async () => {
      (q(c, 'heute-spaeter-aufgabe:17') as HTMLButtonElement).click();
    });
    expect(post).not.toHaveBeenCalledWith('/api/heute/spaeter', expect.anything());
    const vorher = sammlungen();
    await act(async () => {
      (q(c, 'heute-spaeter-woche-aufgabe:17') as HTMLButtonElement).click();
    });
    await act(async () => {
      await new Promise((res) => setTimeout(res, 0));
    });
    expect(post).toHaveBeenCalledWith('/api/heute/spaeter', {
      schluessel: 'aufgabe:17',
      dauer: 'woche',
    });
    expect(sammlungen()).toBeGreaterThan(vorher);
  });

  it('Zurückgestelltes steht zugeklappt unten, mit dem Tag der Wiederkehr — „Wieder zeigen“ holt es zurück', async () => {
    stand = {
      ...leer,
      zurueckgestellt: [{ ...eintrag('notiz:n-1:ab12'), bis: '2026-12-02' }],
    };
    const c = await zeige(createElement(HeutePage));
    const teil = q(c, 'heute-zurueckgestellt') as HTMLDetailsElement;
    expect(teil.open).toBe(false);
    expect(teil.textContent).toContain('heute.spaeter.titel:1');
    expect(teil.textContent).toContain('Titel notiz:n-1:ab12');
    expect(teil.textContent).toContain('heute.spaeter.ab:');
    // A postponed item is no entry of the other parts, the page still says "nichts" (nothing).
    expect(q(c, 'heute-leer')).not.toBeNull();
    await act(async () => {
      (q(c, 'heute-zeigen-notiz:n-1:ab12') as HTMLButtonElement).click();
    });
    expect(del).toHaveBeenCalledWith('/api/heute/spaeter/notiz%3An-1%3Aab12');
  });

  it('ein älterer Server ohne die Liste: kein Teil „Zurückgestellt“', async () => {
    stand = { ...leer, leer: false, wartet: [eintrag('aufgabe:17')] };
    const c = await zeige(createElement(HeutePage));
    expect(q(c, 'heute-zurueckgestellt')).toBeNull();
  });

  it('eine fällige Erinnerung steht unter „Fällig“ mit „Erledigt“ statt der Aufsicht (ADR 0571)', async () => {
    stand = {
      ...leer,
      leer: false,
      faellig: [
        eintrag('erinnerung:7', {
          art: 'erinnerung',
          titel: 'Angebot Kaiser',
          zusatz: null,
          ort: null,
          dringlichkeit: 'heute',
        }),
      ],
    };
    const c = await zeige(createElement(HeutePage));
    const e = q(c, 'heute-eintrag-erinnerung:7')!;
    expect(e.textContent).toContain('heute.art.erinnerung');
    expect(e.querySelector('a[href="/aufsicht"]')).toBeNull();
    await act(async () => {
      (q(c, 'heute-erledigt-erinnerung:7') as HTMLButtonElement).click();
    });
    expect(post).toHaveBeenCalledWith('/api/heute/erinnerungen/7/erledigt', {});
  });

  it('die Uhrzeit einer Erinnerung steht in der Zone der Person, nicht in der des Browsers', async () => {
    erinnerungen = [
      {
        id: 21,
        text: 'Angebot Kaiser',
        // 09:00 in Berlin (Winter) = 08:00 UTC.
        faelligAm: '2099-12-03T08:00:00.000Z',
        ganztags: false,
        bezug: null,
        quelle: 'person',
        vorschlag: false,
        auftrag: null,
        gemeldetAm: null,
        erledigtAm: null,
        zeitzone: 'Europe/Berlin',
      },
    ];
    const c = await zeige(createElement(HeutePage));
    expect(q(c, 'heute-erinnerung-21')!.textContent).toContain('09:00');
  });

  it('Vorschläge des Assistenten stehen unter „Vorgeschlagen“ mit dem Wortlaut — übernehmen oder verwerfen', async () => {
    const morgen = new Date(Date.now() + 86_400_000).toISOString();
    erinnerungen = [
      {
        id: 3,
        text: 'Rückruf Fuchs',
        faelligAm: morgen,
        ganztags: false,
        bezug: null,
        quelle: 'assistent',
        vorschlag: true,
        auftrag: 'erinnere mich morgen an den Rückruf',
        gemeldetAm: null,
        erledigtAm: null,
      },
      {
        id: 4,
        text: 'Kühlung prüfen',
        faelligAm: morgen,
        ganztags: true,
        bezug: null,
        quelle: 'person',
        vorschlag: false,
        auftrag: null,
        gemeldetAm: null,
        erledigtAm: null,
      },
    ];
    const c = await zeige(createElement(HeutePage));
    expect(q(c, 'heute-vorschlag-3')!.textContent).toContain('erinnere mich morgen an den Rückruf');
    // The suggestion does not appear once more among the upcoming ones.
    expect(q(c, 'heute-erinnerung-3')).toBeNull();
    expect(q(c, 'heute-erinnerung-4')).not.toBeNull();
    await act(async () => {
      (q(c, 'heute-vorschlag-uebernehmen-3') as HTMLButtonElement).click();
    });
    expect(post).toHaveBeenCalledWith('/api/heute/erinnerungen/3/uebernehmen', {});
    await act(async () => {
      (q(c, 'heute-vorschlag-verwerfen-3') as HTMLButtonElement).click();
    });
    expect(del).toHaveBeenCalledWith('/api/heute/erinnerungen/3');
  });

  it('eine neue Erinnerung: Tag allein oder mit Uhrzeit', async () => {
    const c = await zeige(createElement(HeutePage));
    expect(q(c, 'heute-erinnerungen')!.textContent).toContain('heute.erinnerungen.keine');
    const setze = (id: string, wert: string) => {
      const el = q(c, id) as HTMLInputElement;
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
      setter.call(el, wert);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    };
    expect((q(c, 'heute-erinnerung-anlegen') as HTMLButtonElement).disabled).toBe(true);
    await act(async () => {
      setze('heute-erinnerung-text', 'Angebot Kaiser');
      setze('heute-erinnerung-tag', '2026-12-04');
      setze('heute-erinnerung-uhrzeit', '09:30');
    });
    await act(async () => {
      (q(c, 'heute-erinnerung-anlegen') as HTMLButtonElement).click();
    });
    expect(post).toHaveBeenCalledWith('/api/heute/erinnerungen', {
      text: 'Angebot Kaiser',
      faellig: '2026-12-04T09:30',
    });
  });

  it('Routinen: ein Vorschlag des Assistenten zeigt seinen Auftrag; einschalten tut nur die Person (ADR 0572)', async () => {
    routinen = [
      {
        id: 8,
        titel: 'Überfällige Rechnungen',
        wortlaut: 'Überfällige Rechnungen der Dachdeckerei',
        auftrag: 'mach das jede Woche',
        takt: 'woechentlich',
        wochentag: 3,
        monatstag: null,
        stunde: 7,
        stand: 'vorgeschlagen',
        quelle: 'assistent',
        spur: [{ tool: 'apps_query_records', args: {} }],
        vorschau: null,
        vorschauAm: null,
        letzterLaufAm: null,
        letzteMeldung: null,
        letzteMeldungAm: null,
        fehler: null,
      },
      {
        id: 9,
        titel: 'Kühlung',
        wortlaut: 'Kühlung',
        auftrag: null,
        takt: 'taeglich',
        wochentag: null,
        monatstag: null,
        stunde: 6,
        stand: 'aus',
        quelle: 'person',
        spur: null,
        vorschau: null,
        vorschauAm: null,
        letzterLaufAm: null,
        letzteMeldung: null,
        letzteMeldungAm: null,
        fehler: null,
      },
    ];
    const c = await zeige(createElement(HeutePage));
    expect(q(c, 'routine-8')!.textContent).toContain('mach das jede Woche');
    expect(q(c, 'routine-stand-8')!.textContent).toBe('heute.routinen.stand.vorgeschlagen');
    // Without a test run nothing can be switched on.
    expect((q(c, 'routine-einschalten-9') as HTMLButtonElement).disabled).toBe(true);
    await act(async () => {
      (q(c, 'routine-einschalten-8') as HTMLButtonElement).click();
    });
    expect(post).toHaveBeenCalledWith('/api/heute/routinen/8/einschalten', {});
    await act(async () => {
      (q(c, 'routine-probelauf-knopf-9') as HTMLButtonElement).click();
    });
    expect(post).toHaveBeenCalledWith('/api/heute/routinen/9/probelauf', {});
  });

  it('Routinen: der Text des Probelaufs erscheint als Markdown, nicht roh (Abnahme 2026-12-02)', async () => {
    routinen = [
      {
        id: 15,
        titel: 'Überfällige',
        wortlaut: 'Überfällige',
        auftrag: null,
        takt: 'taeglich',
        wochentag: null,
        monatstag: null,
        stunde: 7,
        stand: 'aus',
        quelle: 'person',
        spur: [{ tool: 'apps_query_records', args: {} }],
        vorschau: '| Nr | Betrag |\n|---|---|\n| RE-1 | 100 |',
        vorschauAm: null,
        letzterLaufAm: null,
        letzteMeldung: null,
        letzteMeldungAm: null,
        fehler: null,
      },
    ];
    const c = await zeige(createElement(HeutePage));
    const block = q(c, 'routine-probelauf-15')!;
    expect(block.querySelector('table')).not.toBeNull();
    expect(block.textContent).not.toContain('|---|');
    expect(block.querySelector('td')!.textContent).toBe('RE-1');
  });

  it('Routinen: anlegen startet gleich den Probelauf', async () => {
    post.mockImplementation(async (...a: unknown[]) =>
      a[0] === '/api/heute/routinen' ? { data: { id: 12 } } : { data: {} }
    );
    const c = await zeige(createElement(HeutePage));
    const feld = q(c, 'routine-wortlaut') as HTMLTextAreaElement;
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(
        feld,
        'Offene Angebote'
      );
      feld.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      (q(c, 'routine-anlegen') as HTMLButtonElement).click();
    });
    expect(post).toHaveBeenCalledWith('/api/heute/routinen', {
      wortlaut: 'Offene Angebote',
      takt: 'woechentlich',
      stunde: 7,
      wochentag: 1,
    });
    expect(post).toHaveBeenCalledWith('/api/heute/routinen/12/probelauf', {});
    post.mockImplementation(async (...a: unknown[]) =>
      a[0] === '/api/heute/text' ? { data: text } : { data: {} }
    );
  });

  it('Übergabe: erst auf Klick zusammengestellt, dann als private Notiz im gewählten Notizbuch (ADR 0573)', async () => {
    post.mockImplementation(async (...a: unknown[]) =>
      a[0] === '/api/apps/4/knowledge/notebook/notes' ? { data: { id: 'n-1' } } : { data: {} }
    );
    const c = await zeige(createElement(HeutePage));
    expect(get.mock.calls.some(([p]) => p === '/api/heute/uebergabe')).toBe(false);
    await act(async () => {
      (q(c, 'uebergabe-zusammenstellen') as HTMLButtonElement).click();
    });
    await act(async () => {
      await new Promise((res) => setTimeout(res, 0));
    });
    expect(q(c, 'uebergabe-text')!.textContent).toContain('Angebot Kaiser');
    await act(async () => {
      (q(c, 'uebergabe-anlegen') as HTMLButtonElement).click();
    });
    await act(async () => {
      await new Promise((res) => setTimeout(res, 0));
    });
    expect(post).toHaveBeenCalledWith('/api/apps/4/knowledge/notebook/notes', {
      pageId: 7,
      elementId: 9,
      title: 'Übergabe von Anna — 2.12.2026',
      visibility: 'private',
    });
    expect(put).toHaveBeenCalledWith('/api/apps/4/knowledge/notebook/notes/n-1', {
      pageId: 7,
      elementId: 9,
      bodyMd: uebergabeDaten.markdown,
    });
    expect(q(c, 'uebergabe-angelegt')!.querySelector('a')!.getAttribute('href')).toBe(
      '/dach/notizen?note=n-1'
    );
    post.mockImplementation(async (...a: unknown[]) =>
      a[0] === '/api/heute/text' ? { data: text } : { data: {} }
    );
  });

  it('der Knopf der Kopfzeile führt auf die Seite', async () => {
    const c = await zeige(createElement(HeuteKnopf));
    (q(c, 'heute-knopf') as HTMLButtonElement).click();
    expect(navigate).toHaveBeenCalledWith({ to: '/heute' });
  });
});
