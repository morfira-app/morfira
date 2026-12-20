import { describe, it, expect, vi, beforeAll, afterEach, beforeEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/**
 * The bar "Mein Assistent" (My assistant) (ADR 0547): three states — not enabled, not set up,
 * set up —, the conversation with
 * place and evidence, and the person's settings. The operator's switch exists only for admins.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, o?: Record<string, unknown> | string) =>
      o && typeof o === 'object' && Object.keys(o).length > 0
        ? `${key}:${Object.values(o).join('|')}`
        : key,
    i18n: { language: 'de', changeLanguage: vi.fn() },
  }),
  initReactI18next: { type: '3rdParty', init: () => undefined },
}));
let bestaetigt = true;
vi.mock('../../shared/ConfirmProvider.js', () => ({ useConfirm: () => async () => bestaetigt }));

const basis = {
  erlaubt: true,
  eingerichtet: true,
  agent: 'anna-assistent' as string | null,
  pausiert: false,
  ruht: null as string | null,
  apps: [{ slug: 'dach', name: 'Dachdeckerei' }],
  anweisung: 'Antworte knapp.',
};
let stand = { ...basis };
const einrichten = vi.fn(async () => {
  stand = { ...basis };
  return stand;
});
const aendern = vi.fn(async (b: { pausiert?: boolean; anweisung?: string }) => {
  stand = { ...stand, ...b };
  return stand;
});
const entfernen = vi.fn(async () => {
  stand = { ...basis, eingerichtet: false, agent: null, apps: [], anweisung: '' };
});
const einstellungenSetzen = vi.fn(async (an: boolean) => {
  stand = { ...stand, erlaubt: an };
  return { erlaubt: an };
});
type TestFaden = { id: number; title: string; updatedAt: string; messages: unknown[] };
let faeden: TestFaden[] = [];
const fadenLoeschen = vi.fn(async (id: number) => {
  faeden = faeden.filter((f) => f.id !== id);
});
const fragenAufrufe: Array<{ frage: string; fadenId: number | null; kontext: unknown }> = [];
let ereignisse: Array<Record<string, unknown>> = [];
let fragenFehler: Error | null = null;
vi.mock('../api.js', async (orig) => {
  const echt = await orig<typeof import('../api.js')>();
  return {
    ...echt,
    assistentApi: {
      ...echt.assistentApi,
      stand: async () => stand,
      einrichten: () => einrichten(),
      aendern: (b: { pausiert?: boolean; anweisung?: string }) => aendern(b),
      entfernen: () => entfernen(),
      einstellungenSetzen: (an: boolean) => einstellungenSetzen(an),
      faeden: async () => faeden.map(({ id, title, updatedAt }) => ({ id, title, updatedAt })),
      faden: async (id: number) => {
        const f = faeden.find((x) => x.id === id);
        if (!f) throw new Error('Faden nicht gefunden');
        return { id: f.id, messages: f.messages };
      },
      fadenLoeschen: (id: number) => fadenLoeschen(id),
    },
    fragen: async (
      body: { frage: string; fadenId: number | null; kontext: unknown },
      onEreignis: (ev: Record<string, unknown>) => void
    ) => {
      fragenAufrufe.push(body);
      if (fragenFehler) throw fragenFehler;
      for (const ev of ereignisse) onEreignis(ev);
    },
  };
});

// The proposal card is the one of Oversight (tested there); here: which proposal it gets.
vi.mock('../../elements/task-list/Vorlagen.js', () => ({
  default: (p: { appId: number; nurIds?: number[] }) =>
    createElement('div', {
      'data-testid': 'vorlagen-karte',
      'data-app': p.appId,
      'data-ids': (p.nurIds ?? []).join(','),
    }),
}));
vi.mock('@tanstack/react-router', () => ({
  Link: (p: { to: string; children?: unknown; className?: string }) =>
    createElement('a', { href: p.to, className: p.className }, p.children as never),
}));

const { MeinAssistentPanel } = await import('../MeinAssistentPanel.js');
const { werkzeugName } = await import('../api.js');
const { QueryClient, QueryClientProvider } = await import('@tanstack/react-query');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLElement | undefined;
let root: Root | undefined;
const warte = () =>
  act(async () => {
    await new Promise((res) => setTimeout(res, 0));
  });

async function zeige(
  isAdmin = false,
  appBezug: { slug: string; name: string } | null = null
): Promise<HTMLElement> {
  container = document.createElement('div');
  document.body.appendChild(container);
  const r = createRoot(container);
  root = r;
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () => {
    r.render(
      createElement(
        QueryClientProvider,
        { client: qc },
        createElement(MeinAssistentPanel, {
          open: true,
          onClose: () => undefined,
          ort: { app: 'dach', seite: 'rechnungen' },
          isAdmin,
          appBezug,
        })
      )
    );
  });
  await warte();
  return container;
}

beforeEach(() => {
  stand = { ...basis };
  ereignisse = [];
  fragenFehler = null;
  fragenAufrufe.length = 0;
  bestaetigt = true;
  faeden = [];
  for (const f of [einrichten, aendern, entfernen, einstellungenSetzen, fadenLoeschen])
    f.mockClear();
});
afterEach(() => {
  act(() => root?.unmount());
  container?.remove();
});

const q = <T extends Element>(el: Element, sel: string) => el.querySelector<T>(sel);
function knopf(el: Element, text: string): HTMLButtonElement {
  const b = [...el.querySelectorAll('button')].find((x) => x.textContent === text);
  if (!b) throw new Error(`Knopf „${text}“ nicht gefunden`);
  return b;
}
async function tippe(el: HTMLTextAreaElement, text: string) {
  const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
  await act(async () => {
    setter.call(el, text);
    el.dispatchEvent(new Event('input', { bubbles: true }));
  });
}
async function frage(el: Element, text: string) {
  await tippe(q<HTMLTextAreaElement>(el, 'form textarea')!, text);
  await act(async () => {
    knopf(el, 'meinAssistent.senden').click();
    await new Promise((res) => setTimeout(res, 0));
  });
  await warte();
}

describe('Mein Assistent — die drei Zustände', () => {
  it('nicht freigeschaltet: ein Satz, kein Einrichten — den Schalter sieht nur der Admin', async () => {
    stand = { ...basis, erlaubt: false, eingerichtet: false, agent: null };
    const el = await zeige(false);
    expect(el.textContent).toContain('meinAssistent.nichtErlaubt');
    expect([...el.querySelectorAll('button')].map((b) => b.textContent)).not.toContain(
      'meinAssistent.einrichten.knopf'
    );
    expect(q(el, '[data-testid="mein-assistent-admin"]')).toBeNull();
  });

  it('der Admin schaltet frei', async () => {
    stand = { ...basis, erlaubt: false, eingerichtet: false, agent: null };
    const el = await zeige(true);
    const schalter = q<HTMLInputElement>(el, '[data-testid="mein-assistent-admin"] input')!;
    expect(schalter.checked).toBe(false);
    await act(async () => {
      schalter.click();
      await new Promise((res) => setTimeout(res, 0));
    });
    await warte();
    expect(einstellungenSetzen).toHaveBeenCalledWith(true);
    expect(el.textContent).toContain('meinAssistent.einrichten.text');
  });

  it('nicht eingerichtet: sagt, was er tut und nicht tut — die Person entscheidet', async () => {
    stand = { ...basis, eingerichtet: false, agent: null };
    const el = await zeige();
    expect(el.textContent).toContain('meinAssistent.einrichten.liest');
    await act(async () => {
      knopf(el, 'meinAssistent.einrichten.knopf').click();
      await new Promise((res) => setTimeout(res, 0));
    });
    await warte();
    expect(einrichten).toHaveBeenCalledTimes(1);
    expect(q(el, '[data-testid="mein-assistent-gespraech"]')).not.toBeNull();
  });

  it('eingerichtet: nennt die Apps, die er kennt', async () => {
    const el = await zeige();
    expect(el.textContent).toContain('meinAssistent.leer:Dachdeckerei');
  });

  it('sagt, warum er ruht', async () => {
    stand = { ...basis, ruht: 'ohne-modell' };
    const el = await zeige();
    expect(q(el, '[role="status"]')!.textContent).toContain('meinAssistent.ruht.ohne-modell');
  });
});

describe('Das Gespräch', () => {
  it('schickt die Frage mit dem Ort, zeigt Antwort und Beleg und führt den Faden weiter', async () => {
    ereignisse = [
      { type: 'tool_call', tool: 'mcp_morfira_apps_query_view', error: false },
      { type: 'token', token: 'Zwei ' },
      {
        type: 'done',
        answer: 'Zwei Rechnungen sind offen.',
        finish_reason: 'stop',
        run_id: 'r-1',
        tool_calls: [{ tool: 'mcp_morfira_apps_query_view', error: false }],
      },
      { type: 'faden', fadenId: 42 },
    ];
    const el = await zeige();
    await frage(el, 'Welche Rechnungen sind offen?');
    expect(fragenAufrufe[0]).toEqual({
      frage: 'Welche Rechnungen sind offen?',
      fadenId: null,
      kontext: { app: 'dach', seite: 'rechnungen' },
      bezug: 'alle',
    });
    expect(el.textContent).toContain('Welche Rechnungen sind offen?');
    expect(el.textContent).toContain('Zwei Rechnungen sind offen.');
    expect(q(el, '[data-testid="mein-assistent-beleg"]')!.textContent).toBe(
      'meinAssistent.beleg:apps_query_view'
    );
    await frage(el, 'Und die zweite?');
    expect(fragenAufrufe[1]!.fadenId).toBe(42);
  });

  it('hängt die Belege des Laufs an die frische Antwort (ADR 0600)', async () => {
    ereignisse = [
      {
        type: 'done',
        answer: 'Zwei Rechnungen sind offen.',
        finish_reason: 'stop',
        run_id: 'r-1',
        tool_calls: [{ tool: 'mcp_morfira_apps_query_view', error: false }],
      },
      {
        type: 'faden',
        fadenId: 42,
        belege: [
          {
            tool: 'apps_query_view',
            args: { app: 'dach', view: 'rechnungen.liste' },
            total: 2,
            fingerprint: null,
            day: '2026-12-11',
          },
        ],
      },
    ];
    const el = await zeige();
    await frage(el, 'Welche Rechnungen sind offen?');
    expect(q(el, '[data-testid="beleg-0"]')!.textContent).toContain('Rechnungen');
  });

  it('nimmt beim Absenden den offenen Datensatz dieser Seite mit — den einer anderen nicht (ADR 0557)', async () => {
    const { registerDatensatzLeser } = await import('../../../stores/offener-datensatz.js');
    ereignisse = [
      { type: 'done', answer: 'Er ist bezahlt.', finish_reason: 'stop', tool_calls: [] },
    ];
    const el = await zeige();
    let abmelden = registerDatensatzLeser(() => ({
      seite: 'rechnungen',
      datensatz: 'R-17',
      tabelle: 'rechnungen',
    }));
    try {
      await frage(el, 'Ist der bezahlt?');
      expect(fragenAufrufe[0]!.kontext).toEqual({
        app: 'dach',
        seite: 'rechnungen',
        datensatz: 'R-17',
        tabelle: 'rechnungen',
      });
    } finally {
      abmelden();
    }
    abmelden = registerDatensatzLeser(() => ({ seite: 'kunden', datensatz: 'K-1' }));
    try {
      await frage(el, 'Und jetzt?');
      expect(fragenAufrufe[1]!.kontext).toEqual({ app: 'dach', seite: 'rechnungen' });
    } finally {
      abmelden();
    }
  });

  it('legt der Lauf eine Erinnerung an oder schlägt eine Routine vor, lädt „Heute“ neu', async () => {
    const neuGeladen = vi.spyOn(QueryClient.prototype, 'invalidateQueries');
    const heute = () =>
      neuGeladen.mock.calls.some(([f]) => JSON.stringify(f?.queryKey) === '["heute"]');
    ereignisse = [
      {
        type: 'done',
        answer: 'Angelegt.',
        finish_reason: 'stop',
        tool_calls: [{ tool: 'mcp_morfira_apps_create_reminder', error: false }],
      },
    ];
    let el = await zeige();
    await frage(el, 'Erinnere mich morgen an Kaiser');
    expect(heute()).toBe(true);
    neuGeladen.mockClear();
    // A run that only reads — or whose tool failed — does not reload "Heute" (Today).
    ereignisse = [
      {
        type: 'done',
        answer: 'Nicht angelegt.',
        finish_reason: 'stop',
        tool_calls: [
          { tool: 'mcp_morfira_apps_query_view', error: false },
          { tool: 'mcp_morfira_apps_propose_routine', error: true },
        ],
      },
    ];
    el = await zeige();
    await frage(el, 'Und jede Woche?');
    expect(heute()).toBe(false);
    neuGeladen.mockRestore();
  });

  it('„Als Vorgang“ schickt die Notiz im Feld mit dem Auftrag, daraus einen Vorgang zu machen (ADR 0577)', async () => {
    ereignisse = [{ type: 'done', answer: 'Vorgelegt.', finish_reason: 'stop', tool_calls: [] }];
    const el = await zeige();
    const vorgang = q<HTMLButtonElement>(el, '[data-testid="mein-assistent-als-vorgang"]')!;
    // Empty field: nothing to do.
    expect(vorgang.disabled).toBe(true);
    await tippe(q<HTMLTextAreaElement>(el, 'form textarea')!, 'Kaiser ruft an, Dach undicht');
    expect(vorgang.disabled).toBe(false);
    await act(async () => {
      vorgang.click();
      await new Promise((res) => setTimeout(res, 0));
    });
    await warte();
    expect(fragenAufrufe.at(-1)!.frage).toBe(
      'meinAssistent.vorgangAuftrag:Kaiser ruft an, Dach undicht'
    );
    // The field is empty afterward, as with ordinary sending.
    expect(q<HTMLTextAreaElement>(el, 'form textarea')!.value).toBe('');
  });

  it('sagt, wenn die Antwort „gemerkt“ behauptet, aber nichts gespeichert wurde (ADR 0561)', async () => {
    ereignisse = [
      {
        type: 'done',
        answer: 'Ich habe mir gemerkt, dass du kurze Antworten magst.',
        finish_reason: 'stop',
        tool_calls: [],
      },
    ];
    const el = await zeige();
    await frage(el, 'Merk dir: kurze Antworten');
    expect(q(el, '[data-testid="mein-assistent-nicht-gemerkt"]')!.textContent).toBe(
      'meinAssistent.nichtGemerkt'
    );
    ereignisse = [
      {
        type: 'done',
        answer: 'Ich habe mir gemerkt, dass du kurze Antworten magst.',
        finish_reason: 'stop',
        tool_calls: [{ tool: 'memory', error: false }],
      },
    ];
    await frage(el, 'Und noch einmal');
    expect(el.querySelectorAll('[data-testid="mein-assistent-nicht-gemerkt"]')).toHaveLength(1);
  });

  it('eine Antwort ohne Werkzeug sagt das', async () => {
    ereignisse = [{ type: 'done', answer: 'Guten Morgen.', finish_reason: 'stop', tool_calls: [] }];
    const el = await zeige();
    await frage(el, 'Hallo');
    expect(q(el, '[data-testid="mein-assistent-beleg"]')!.textContent).toBe(
      'meinAssistent.ohneBeleg'
    );
  });

  it('ein verweigerter Zugang steht dabei — die Antwort stammt dann nicht vom Modell', async () => {
    ereignisse = [
      { type: 'access_denied', tools: ['mcp_morfira_apps_query_view'] },
      {
        type: 'done',
        answer: 'Ich habe dafür gerade keinen Zugang.',
        finish_reason: 'access_denied',
        tool_calls: [{ tool: 'mcp_morfira_apps_query_view', error: true }],
      },
    ];
    const el = await zeige();
    await frage(el, 'Was ist offen?');
    expect(el.textContent).toContain('meinAssistent.zugangVerweigert');
  });

  it('zeigt die Meldung des Servers, wenn die Frage nicht läuft', async () => {
    fragenFehler = new Error('Ihr Assistent ist pausiert');
    const el = await zeige();
    await frage(el, 'Hallo');
    expect(q(el, '[role="alert"]')!.textContent).toContain('Ihr Assistent ist pausiert');
  });

  it('„Neues Gespräch“ beginnt ohne Faden', async () => {
    ereignisse = [
      { type: 'done', answer: 'Ja.', finish_reason: 'stop', tool_calls: [] },
      { type: 'faden', fadenId: 7 },
    ];
    const el = await zeige();
    await frage(el, 'Eins');
    await act(async () => {
      knopf(el, 'meinAssistent.neu').click();
    });
    await frage(el, 'Zwei');
    expect(fragenAufrufe[1]!.fadenId).toBeNull();
  });
});

describe('Die Einstellungen der Person', () => {
  const oeffne = async (el: Element) => {
    await act(async () => {
      q<HTMLButtonElement>(el, 'button[aria-label="meinAssistent.einstellungen"]')!.click();
    });
    return q(el, '[data-testid="mein-assistent-einstellungen"]')!;
  };

  it('eigene Anweisung und Pause', async () => {
    const el = await zeige();
    const e = await oeffne(el);
    expect(q<HTMLTextAreaElement>(e, 'textarea')!.value).toBe('Antworte knapp.');
    expect(e.textContent).toContain('Dachdeckerei');
    await act(async () => {
      q<HTMLInputElement>(e, 'input[type="checkbox"]')!.click();
      await new Promise((res) => setTimeout(res, 0));
    });
    expect(aendern).toHaveBeenCalledWith({ pausiert: true });
    await tippe(q<HTMLTextAreaElement>(e, 'textarea')!, 'Sprich mich mit Du an.');
    await act(async () => {
      knopf(e, 'meinAssistent.speichern').click();
      await new Promise((res) => setTimeout(res, 0));
    });
    expect(aendern).toHaveBeenLastCalledWith({ anweisung: 'Sprich mich mit Du an.' });
  });

  it('entfernen erst nach der Sicherheitsabfrage', async () => {
    const el = await zeige();
    bestaetigt = false;
    const e = await oeffne(el);
    await act(async () => {
      knopf(e, 'meinAssistent.entfernen').click();
      await new Promise((res) => setTimeout(res, 0));
    });
    expect(entfernen).not.toHaveBeenCalled();
    bestaetigt = true;
    await act(async () => {
      knopf(e, 'meinAssistent.entfernen').click();
      await new Promise((res) => setTimeout(res, 0));
    });
    await warte();
    expect(entfernen).toHaveBeenCalledTimes(1);
    expect(q(el, '[data-testid="mein-assistent-einrichten"]')).not.toBeNull();
  });
});

describe('Frühere Gespräche (ADR 0554)', () => {
  const zwei = (): TestFaden[] => [
    {
      id: 7,
      title: 'Offene Rechnungen',
      updatedAt: '2026-11-29T10:00:00Z',
      messages: [
        { role: 'user', content: 'Welche Rechnungen sind offen?' },
        { role: 'assistant', content: 'Drei.', calls: [{ tool: 'apps__read', error: false }] },
      ],
    },
    { id: 5, title: 'Urlaub', updatedAt: '2026-11-20T08:00:00Z', messages: [] },
  ];
  const verlauf = async (c: Element) => {
    await act(async () =>
      q<HTMLButtonElement>(c, '[data-testid="mein-assistent-verlauf-knopf"]')!.click()
    );
    await warte();
  };

  it('listet die Gespräche und sagt, wenn es keine gibt', async () => {
    const c = await zeige();
    await verlauf(c);
    expect(q(c, '[data-testid="mein-assistent-verlauf-leer"]')).not.toBeNull();
    expect(q(c, '[data-testid="mein-assistent-gespraech"]')).toBeNull();
  });

  it('ein Gespräch öffnen zeigt seine Beiträge — die nächste Frage führt denselben Faden weiter', async () => {
    faeden = zwei();
    const c = await zeige();
    await verlauf(c);
    expect(q(c, '[data-testid="mein-assistent-faden-7"]')!.textContent).toContain(
      'Offene Rechnungen'
    );
    await act(async () =>
      q<HTMLButtonElement>(c, '[data-testid="mein-assistent-faden-oeffnen-7"]')!.click()
    );
    await warte();
    const gespraech = q(c, '[data-testid="mein-assistent-gespraech"]')!;
    expect(gespraech.textContent).toContain('Welche Rechnungen sind offen?');
    expect(gespraech.textContent).toContain('Drei.');
    expect(q(c, '[data-testid="mein-assistent-verlauf"]')).toBeNull();
    ereignisse = [{ type: 'done', answer: 'Zwei davon überfällig.', tool_calls: [] }];
    await frage(c, 'Und überfällig?');
    expect(fragenAufrufe.at(-1)!.fadenId).toBe(7);
  });

  it('löschen erst nach der Sicherheitsabfrage', async () => {
    faeden = zwei();
    const c = await zeige();
    await verlauf(c);
    bestaetigt = false;
    await act(async () =>
      q<HTMLButtonElement>(c, '[data-testid="mein-assistent-faden-loeschen-5"]')!.click()
    );
    await warte();
    expect(fadenLoeschen).not.toHaveBeenCalled();
    bestaetigt = true;
    await act(async () =>
      q<HTMLButtonElement>(c, '[data-testid="mein-assistent-faden-loeschen-5"]')!.click()
    );
    await warte();
    expect(fadenLoeschen).toHaveBeenCalledWith(5);
    expect(q(c, '[data-testid="mein-assistent-faden-5"]')).toBeNull();
    expect(q(c, '[data-testid="mein-assistent-faden-7"]')).not.toBeNull();
  });

  it('wird das offene Gespräch gelöscht, beginnt die Leiste ein neues', async () => {
    faeden = zwei();
    const c = await zeige();
    await verlauf(c);
    await act(async () =>
      q<HTMLButtonElement>(c, '[data-testid="mein-assistent-faden-oeffnen-7"]')!.click()
    );
    await warte();
    await verlauf(c);
    // The open conversation is marked in the list.
    expect(q(c, '[data-testid="mein-assistent-faden-7"]')!.textContent).toContain(
      'meinAssistent.verlauf.offen'
    );
    await act(async () =>
      q<HTMLButtonElement>(c, '[data-testid="mein-assistent-faden-loeschen-7"]')!.click()
    );
    await warte();
    await verlauf(c); // back to the conversation
    const gespraech = q(c, '[data-testid="mein-assistent-gespraech"]')!;
    expect(gespraech.textContent).not.toContain('Welche Rechnungen sind offen?');
    ereignisse = [{ type: 'done', answer: 'Hallo.', tool_calls: [] }];
    await frage(c, 'Hallo');
    expect(fragenAufrufe.at(-1)!.fadenId).toBeNull();
  });

  it('das laufende Gespräch übersteht den Blick in die früheren und in die Einstellungen', async () => {
    const c = await zeige();
    ereignisse = [
      { type: 'faden', fadenId: 11 },
      { type: 'done', answer: 'Vier Stück.', tool_calls: [] },
    ];
    await frage(c, 'Wie viele Aufträge?');
    await verlauf(c);
    await verlauf(c);
    expect(q(c, '[data-testid="mein-assistent-gespraech"]')!.textContent).toContain('Vier Stück.');
    await act(async () =>
      q<HTMLButtonElement>(c, '[aria-label="meinAssistent.einstellungen"]')!.click()
    );
    await warte();
    await act(async () =>
      q<HTMLButtonElement>(c, '[aria-label="meinAssistent.einstellungen"]')!.click()
    );
    await warte();
    expect(q(c, '[data-testid="mein-assistent-gespraech"]')!.textContent).toContain('Vier Stück.');
    ereignisse = [{ type: 'done', answer: 'Ja.', tool_calls: [] }];
    await frage(c, 'Sicher?');
    expect(fragenAufrufe.at(-1)!.fadenId).toBe(11);
  });

  it('bei zwanzig Gesprächen steht dabei, dass es ältere geben kann', async () => {
    faeden = Array.from({ length: 20 }, (_, i) => ({
      id: i + 1,
      title: `Gespräch ${i + 1}`,
      updatedAt: '2026-11-29T10:00:00Z',
      messages: [],
    }));
    const c = await zeige();
    await verlauf(c);
    expect(q(c, '[data-testid="mein-assistent-verlauf-nur-juengste"]')).not.toBeNull();
  });
});

describe('werkzeugName', () => {
  it('lässt das Präfix des Servers weg', () => {
    expect(werkzeugName('mcp_morfira_apps_query_view')).toBe('apps_query_view');
    expect(werkzeugName('session_search')).toBe('session_search');
  });
});

describe('Eine Leiste: der Bezug „diese App“ (§ 8h U3, E44 a′, E46 a)', () => {
  const dach = { slug: 'dach', name: 'Dachdeckerei Lindner' };
  const appAntwort = (calls: Array<Record<string, unknown>>) => [
    {
      type: 'done',
      answer: 'Ich habe die Vorlage angelegt.',
      finish_reason: 'stop',
      run_id: '42',
      tool_calls: calls,
      maschine: 'app',
      app: 'dach',
      appId: 447,
    },
    { type: 'faden', fadenId: 7 },
  ];
  const gedrueckt = (el: Element, b: string) =>
    q(el, `[data-testid="mein-assistent-bezug-${b}"]`)!.getAttribute('aria-pressed');

  it('zeigt den Bezug, voreingestellt auf die offene App, und schickt ihn mit jeder Frage', async () => {
    const el = await zeige(false, dach);
    expect(gedrueckt(el, 'app')).toBe('true');
    expect(q(el, '[data-testid="mein-assistent-bezug-app"]')!.textContent).toBe(
      'Dachdeckerei Lindner'
    );
    expect(el.textContent).toContain('meinAssistent.leerApp:Dachdeckerei Lindner');
    await frage(el, 'Wie viele sind überfällig?');
    expect(fragenAufrufe[0]!).toMatchObject({ bezug: 'app' });
    // Switching in the middle of the conversation: the next question goes across all apps.
    await act(async () => {
      q<HTMLButtonElement>(el, '[data-testid="mein-assistent-bezug-alle"]')!.click();
    });
    expect(gedrueckt(el, 'alle')).toBe('true');
    await frage(el, 'Und in den anderen Apps?');
    expect(fragenAufrufe[1]!).toMatchObject({ bezug: 'alle' });
  });

  it('ohne passende App kein Umschalter — die Leiste fragt über alle Apps', async () => {
    const el = await zeige(false, null);
    expect(q(el, '[data-testid="mein-assistent-bezug"]')).toBeNull();
    await frage(el, 'Was steht heute an?');
    expect(fragenAufrufe[0]!).toMatchObject({ bezug: 'alle' });
  });

  it('ohne eingerichteten Assistenten: Fragen zur App gehen trotzdem — Einrichten ist einen Klick entfernt', async () => {
    stand = { ...basis, eingerichtet: false, agent: null, apps: [] };
    const el = await zeige(false, dach);
    expect(q(el, '[data-testid="mein-assistent-gespraech"]')).not.toBeNull();
    expect(q<HTMLButtonElement>(el, '[data-testid="mein-assistent-bezug-alle"]')!.disabled).toBe(
      true
    );
    await frage(el, 'Wie viele sind überfällig?');
    expect(fragenAufrufe[0]!).toMatchObject({ bezug: 'app' });
    await act(async () => {
      q<HTMLButtonElement>(el, '[data-testid="mein-assistent-bezug-einrichten"]')!.click();
    });
    expect(q(el, '[data-testid="mein-assistent-gespraech"]')).toBeNull();
  });

  it('ohne passende App und ohne Einrichtung bleibt es beim Einrichten wie bisher', async () => {
    stand = { ...basis, eingerichtet: false, agent: null, apps: [] };
    const el = await zeige(false, null);
    expect(q(el, '[data-testid="mein-assistent-gespraech"]')).toBeNull();
  });

  it('eine Antwort der App nennt die App und zeigt ihre Vorlage zur Freigabe an Ort und Stelle', async () => {
    ereignisse = appAntwort([
      { tool: 'query_view', error: false },
      { tool: 'propose_action', error: false, proposalId: 99 },
    ]);
    const el = await zeige(false, dach);
    await frage(el, 'Setz RE-1 auf bezahlt.');
    expect(q(el, '[data-testid="mein-assistent-zur-app"]')!.textContent).toBe(
      'meinAssistent.zurApp:Dachdeckerei Lindner'
    );
    const karte = q(el, '[data-testid="vorlagen-karte"]')!;
    expect(karte.getAttribute('data-app')).toBe('447');
    expect(karte.getAttribute('data-ids')).toBe('99');
  });

  it('eine Vorlage des persönlichen Assistenten (über MCP) verweist auf die Aufsicht', async () => {
    ereignisse = [
      {
        type: 'done',
        answer: 'Vorgelegt.',
        finish_reason: 'stop',
        run_id: 'r-9',
        tool_calls: [{ tool: 'mcp_morfira_apps_propose_action', error: false }],
      },
      { type: 'faden', fadenId: 8 },
    ];
    const el = await zeige(false, dach);
    await frage(el, 'Mahne RE-2.');
    expect(q(el, '[data-testid="vorlagen-karte"]')).toBeNull();
    expect(q(el, '[data-testid="mein-assistent-vorlage-aufsicht"]')!.textContent).toContain(
      'meinAssistent.vorlageInAufsicht'
    );
  });

  it('warum der Assistent ruht, steht nur beim Bezug „alle Apps“ — die App antwortet trotzdem', async () => {
    stand = { ...basis, ruht: 'pausiert' };
    const el = await zeige(false, dach);
    expect(el.textContent).not.toContain('meinAssistent.ruht.pausiert');
    await act(async () => {
      q<HTMLButtonElement>(el, '[data-testid="mein-assistent-bezug-alle"]')!.click();
    });
    expect(el.textContent).toContain('meinAssistent.ruht.pausiert');
  });
});
