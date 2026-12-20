import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/**
 * Proposals from foreign agents in "Meine Aufgaben" (My tasks) (ADR 0422, E10): the human sees
 * exactly what is to run — action and values —, who proposes it and who vouches for the access.
 * Approving asks via the confirmation prompt (rule 19d) and sends only after the yes; rejecting
 * carries a reason. The agent's reason appears as text, never as markup.
 */

// A stable `t` like the real one — a new function per render would re-run the callbacks that depend on it.
const stabilesT = (key: string) => key;
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: stabilesT, i18n: { language: 'de' } }),
}));

const getMock = vi.fn();
const postMock = vi.fn();
vi.mock('../../../../lib/api-client.js', () => ({
  api: { get: getMock, post: postMock },
  ApiClientError: class extends Error {},
}));

const { default: Vorlagen } = await import('../Vorlagen.js');
const { ConfirmProvider } = await import('../../../shared/ConfirmProvider.js');

const VORLAGE = {
  id: 9,
  aktion: 'Rechnung stornieren',
  params: { re_nr: 'R2026-0044' },
  begruendung: '<b>Kunde</b> hat zurückgezogen',
  vorgelegtVon: 'mcp:buchhaltung-agent#4',
  zugangVerantwortlich: 'chefin',
  erstelltAm: '2026-11-08T10:00:00Z',
  laeuftAbAm: '2026-11-11T10:00:00Z',
};

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let container: HTMLDivElement;
let root: Root;
const anzahl = vi.fn();

const VORSCHAU = {
  stand: 'ok',
  datensaetze: [
    {
      collection: 'rechnungen',
      recordKey: 'R2026-0044',
      art: 'geaendert',
      felder: [{ feld: 'status', vorher: 'Gestellt', nachher: '<b>Storniert</b>' }],
    },
  ],
  nachAussen: [
    {
      art: 'mail',
      schritt: 'send_email',
      an: 'kunde@example.test',
      betreff: 'Storno',
      text: 'Ihre Rechnung ist storniert.',
    },
  ],
  abdruck: 'a'.repeat(32),
  ms: 40,
};
let listenAntwort: unknown[] = [VORLAGE];
let vorschauAntwort: unknown = VORSCHAU;

beforeEach(async () => {
  listenAntwort = [VORLAGE];
  vorschauAntwort = VORSCHAU;
  getMock
    .mockReset()
    .mockImplementation(async (url: string) =>
      url.endsWith('/preview') ? { data: vorschauAntwort } : { data: listenAntwort }
    );
  postMock.mockReset().mockResolvedValue({ data: {} });
  anzahl.mockReset();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  await act(async () => {
    root.render(
      createElement(
        ConfirmProvider,
        null,
        createElement(Vorlagen, { appId: 5, refreshKey: 0, onAnzahl: anzahl })
      )
    );
  });
  await act(async () => new Promise((r) => setTimeout(r, 0)));
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function klick(el: Element | null | undefined) {
  if (!el) throw new Error('Element fehlt');
  await act(async () => {
    (el as HTMLElement).click();
    await new Promise((r) => setTimeout(r, 0));
  });
}
const knopf = (text: string) =>
  [...document.querySelectorAll('button')].find((b) => b.textContent === text);

describe('Vorlagen in „Meine Aufgaben“', () => {
  it('zeigt Aktion, Werte, Vorlegenden und Verantwortlichen — die Begründung als Text', () => {
    const liste = document.querySelector('[data-testid="proposal-list"]')!;
    expect(liste.textContent).toContain('Rechnung stornieren');
    expect(liste.textContent).toContain('R2026-0044');
    expect(liste.querySelector('b')).toBeNull();
    expect(liste.textContent).toContain('<b>Kunde</b> hat zurückgezogen');
    expect(anzahl).toHaveBeenCalledWith(1);
  });

  it('Freigeben fragt erst nach und sendet erst nach dem Ja', async () => {
    await klick(knopf('element.taskList.proposal.approve'));
    const dialog = document.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(postMock).not.toHaveBeenCalled();
    const ja = [...(dialog?.querySelectorAll('button') ?? [])].find(
      (b) => b.textContent === 'element.taskList.proposal.approve'
    );
    await klick(ja);
    // E22: the approval names the fingerprint of the preview as seen.
    expect(postMock).toHaveBeenCalledWith('/api/apps/5/proposals/9/decide', {
      entscheidung: 'freigeben',
      vorschauAbdruck: 'a'.repeat(32),
    });
  });

  it('eine Vorlage eines fremden Agenten trägt weder Wortlaut noch Befleckungshinweis', () => {
    expect(document.querySelector('[data-testid="proposal-auftrag"]')).toBeNull();
    expect(document.querySelector('[data-testid="proposal-befleckt"]')).toBeNull();
    expect(document.body.textContent).toContain('element.taskList.proposal.kind');
  });

  it('ein Verweis zeigt neben dem Schlüssel, welchen Datensatz er meint — als Text (ADR 0606)', async () => {
    listenAntwort = [
      {
        ...VORLAGE,
        params: { kunde: 'K-1004', titel: 'Dachrinne' },
        verweise: { kunde: '<b>Familie</b> Nowak' },
      },
    ];
    await act(async () => {
      root.render(
        createElement(
          ConfirmProvider,
          null,
          createElement(Vorlagen, { appId: 5, refreshKey: 1, onAnzahl: anzahl })
        )
      );
    });
    await act(async () => new Promise((r) => setTimeout(r, 0)));
    const verweis = document.querySelector('[data-testid="proposal-verweis-kunde"]')!;
    expect(verweis.textContent).toContain('<b>Familie</b> Nowak');
    expect(verweis.querySelector('b')).toBeNull();
    expect(verweis.parentElement!.textContent).toContain('K-1004');
    // A parameter without a reference shows its value alone.
    expect(document.querySelector('[data-testid="proposal-verweis-titel"]')).toBeNull();
  });

  it('vom eigenen Assistenten: Wortlaut als Text und Hinweis auf gelesene Fremddaten (ADR 0562)', async () => {
    listenAntwort = [
      {
        ...VORLAGE,
        vorgelegtVon: 'assistent:anna',
        fuerPerson: 'anna',
        auftrag: 'Leg die <i>zweite</i> Mahnung an',
        befleckt: ['werkzeug:mcp_morfira_apps_query_records'],
      },
    ];
    await act(async () => {
      root.render(
        createElement(
          ConfirmProvider,
          null,
          createElement(Vorlagen, { appId: 5, refreshKey: 1, onAnzahl: anzahl })
        )
      );
    });
    await act(async () => new Promise((r) => setTimeout(r, 0)));
    const auftrag = document.querySelector('[data-testid="proposal-auftrag"]')!;
    expect(auftrag.textContent).toContain('Leg die <i>zweite</i> Mahnung an');
    expect(auftrag.querySelector('i')).toBeNull();
    expect(document.querySelector('[data-testid="proposal-befleckt"]')).not.toBeNull();
    expect(document.body.textContent).toContain('element.taskList.proposal.vomAssistenten');
  });

  it('ungewiss: kein Freigeben, nur vermerken, ob es geschehen ist (ADR 0564)', async () => {
    listenAntwort = [{ ...VORLAGE, stand: 'ungewiss' }];
    await act(async () => {
      root.render(
        createElement(
          ConfirmProvider,
          null,
          createElement(Vorlagen, { appId: 5, refreshKey: 2, onAnzahl: anzahl })
        )
      );
    });
    await act(async () => new Promise((r) => setTimeout(r, 0)));
    expect(document.querySelector('[data-testid="proposal-ungewiss"]')).not.toBeNull();
    expect(knopf('element.taskList.proposal.approve')).toBeUndefined();
    expect(document.body.textContent).toContain('element.taskList.proposal.ungewissKind');
    await klick(knopf('element.taskList.proposal.nichtGeschehen'));
    expect(postMock).toHaveBeenCalledWith('/api/apps/5/proposals/9/clarify', { geschehen: false });
  });

  it('zeigt die Vorschau: Datensatz vorher → nachher als Text, Mail mit Empfänger und Text (ADR 0566)', () => {
    const v = document.querySelector('[data-testid="proposal-preview"]')!;
    expect(v.textContent).toContain('rechnungen');
    expect(v.textContent).toContain('Gestellt');
    expect(v.textContent).toContain('<b>Storniert</b>');
    expect(v.querySelector('b')).toBeNull();
    expect(v.textContent).toContain('kunde@example.test');
    expect(v.textContent).toContain('Ihre Rechnung ist storniert.');
  });

  it('sagt ehrlich, wenn sich etwas nicht vorhersagen lässt oder scheitern würde', async () => {
    vorschauAntwort = {
      ...VORSCHAU,
      stand: 'unvorhersehbar',
      abSchritt: 'render_report',
      fehler: 'x',
    };
    await act(async () => {
      root.render(
        createElement(
          ConfirmProvider,
          null,
          createElement(Vorlagen, { appId: 5, refreshKey: 3, onAnzahl: anzahl })
        )
      );
    });
    await act(async () => new Promise((r) => setTimeout(r, 0)));
    expect(
      document.querySelector('[data-testid="proposal-preview-unvorhersehbar"]')
    ).not.toBeNull();
    expect(document.querySelector('[data-testid="proposal-preview-scheitert"]')).toBeNull();
  });

  it('weicht die Lage ab (409), zeigt sie die neue Vorschau — nichts ist geschehen', async () => {
    const { ApiClientError } = await import('../../../../lib/api-client.js');
    const fehler = Object.assign(
      new (ApiClientError as unknown as new (m: string) => Error)('Die Lage hat sich geändert'),
      {
        status: 409,
        details: { vorschau: { ...VORSCHAU, abdruck: 'b'.repeat(32), datensaetze: [] } },
      }
    );
    postMock.mockRejectedValueOnce(fehler);
    await klick(knopf('element.taskList.proposal.approve'));
    const dialog = document.querySelector('[role="dialog"]');
    const ja = [...(dialog?.querySelectorAll('button') ?? [])].find(
      (b) => b.textContent === 'element.taskList.proposal.approve'
    );
    await klick(ja);
    expect(document.querySelector('[data-testid="proposal-preview-geaendert"]')).not.toBeNull();
    expect(document.querySelector('[data-testid="proposal-preview-daten"]')).toBeNull();
  });

  it('gleiche Vorlagen eines Laufs: ein Knopf für alle, jede Ausführung im Ergebnis (ADR 0569)', async () => {
    const gruppe = { schluessel: '12:lauf-1', anzahl: 2 };
    listenAntwort = [
      { ...VORLAGE, id: 9, fuerPerson: 'anna', gruppe },
      { ...VORLAGE, id: 10, params: { re_nr: 'R2026-0045' }, fuerPerson: 'anna', gruppe },
    ];
    postMock.mockResolvedValueOnce({
      data: [
        { id: 9, stand: 'freigegeben' },
        { id: 10, stand: 'lage-geaendert' },
      ],
    });
    await act(async () => {
      root.render(
        createElement(
          ConfirmProvider,
          null,
          createElement(Vorlagen, { appId: 5, refreshKey: 4, onAnzahl: anzahl })
        )
      );
    });
    await act(async () => new Promise((r) => setTimeout(r, 0)));
    expect(document.querySelectorAll('[data-testid="proposal-gruppe"]')).toHaveLength(1);
    await klick(knopf('element.taskList.proposal.gemeinsam'));
    const dialog = document.querySelector('[role="dialog"]');
    const ja = [...(dialog?.querySelectorAll('button') ?? [])].find(
      (b) => b.textContent === 'element.taskList.proposal.gemeinsam'
    );
    await klick(ja);
    expect(postMock).toHaveBeenCalledWith('/api/apps/5/proposals/9/decide-lauf', {
      gesehen: [
        { id: 9, abdruck: 'a'.repeat(32) },
        { id: 10, abdruck: 'a'.repeat(32) },
      ],
    });
    const ergebnis = document.querySelector('[data-testid="proposal-gemeinsam-ergebnis"]')!;
    expect(ergebnis.textContent).toContain('#9');
    expect(ergebnis.textContent).toContain('#10');
  });

  it('Ablehnen nimmt die Begründung mit', async () => {
    await klick(knopf('element.taskList.proposal.reject'));
    const feld = document.querySelector<HTMLTextAreaElement>('[data-testid="proposal-reason"]')!;
    await act(async () => {
      const setter = Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!;
      setter.call(feld, 'Erst mit dem Kunden sprechen');
      feld.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await klick(knopf('element.taskList.proposal.rejectConfirm'));
    expect(postMock).toHaveBeenCalledWith('/api/apps/5/proposals/9/decide', {
      entscheidung: 'ablehnen',
      kommentar: 'Erst mit dem Kunden sprechen',
    });
  });
});

/**
 * ADR 0597: correct a waiting proposal before approving — the values change, the proposal keeps
 * waiting and is loaded anew with its fresh preview; nothing is approved on the way.
 */
describe('Vorlage korrigieren', () => {
  async function tippe(el: HTMLInputElement, wert: string) {
    const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!;
    await act(async () => {
      setter.call(el, wert);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    });
  }

  it('sends the corrected values, then loads the list and the preview again — no approval', async () => {
    await klick(document.querySelector('[data-testid="proposal-korrigieren"]'));
    const feld = document.querySelector<HTMLInputElement>(
      '[data-testid="proposal-korrektur"] input'
    )!;
    expect(feld.value).toBe('R2026-0044');
    getMock.mockClear();
    listenAntwort = [
      {
        ...VORLAGE,
        params: { re_nr: 'R2026-0045' },
        paramsVorgelegt: { re_nr: 'R2026-0044' },
        korrigiertVon: 'chefin',
      },
    ];
    await tippe(feld, 'R2026-0045');
    await klick(knopf('element.taskList.proposal.korrektur.uebernehmen'));
    expect(postMock).toHaveBeenCalledTimes(1);
    expect(postMock).toHaveBeenCalledWith('/api/apps/5/proposals/9/korrigieren', {
      params: { re_nr: 'R2026-0045' },
    });
    expect(getMock.mock.calls.map(([u]) => String(u))).toEqual([
      '/api/apps/5/proposals',
      '/api/apps/5/proposals/9/preview',
    ]);
    expect(document.querySelector('[data-testid="proposal-korrektur"]')).toBeNull();
    expect(document.querySelector('[data-testid="proposal-korrigiert"]')).not.toBeNull();
  });

  it('cancelling sends nothing', async () => {
    await klick(document.querySelector('[data-testid="proposal-korrigieren"]'));
    await klick(knopf('common.cancel'));
    expect(postMock).not.toHaveBeenCalled();
    expect(knopf('element.taskList.proposal.approve')).toBeDefined();
  });
});
