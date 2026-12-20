import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * The platform's acceptance check after a build run (demo finding U18, ADR 0398): if the run changed
 * pages, the platform looks at them — once with a round back to the model, and in the end always as a
 * note under the answer. The numbers come from the live look at the defects page (run 905).
 */

const createMessageMock = vi.fn();
const blickMock = vi.fn();
const exportMock = vi.fn();
const snapshotMock = vi.fn();
const validateMock = vi.fn();

vi.mock('../services/ai/llm-client.js', () => ({
  createMessage: createMessageMock,
  isAiConfigured: () => true,
}));
vi.mock('../services/ai/builder-validate.js', async (orig) => ({
  ...((await orig()) as object),
  snapshotApp: (...a: unknown[]) => snapshotMock(...a),
  validateBuiltApp: (...a: unknown[]) => validateMock(...a),
}));
vi.mock('../services/app-transfer.js', () => ({
  exportApp: (...a: unknown[]) => exportMock(...a),
}));
vi.mock('../services/ai/tools-blick.js', async (orig) => ({
  ...((await orig()) as object),
  blickAufSeite: (...a: unknown[]) => blickMock(...a),
}));
vi.mock('../db/pool.js', () => ({
  pool: {
    query: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }),
    connect: vi.fn(),
    on: vi.fn(),
  },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { runAgent } = await import('../services/ai/agent.js');
const { AGENT_TOOLS } = await import('../services/ai/tools.js');

const toolUse = (name: string, id = 't1') => ({
  text: '',
  toolCalls: [{ id, name, input: {} }],
  raw: [{ type: 'tool_use', id, name, input: {} }],
});
const stop = (text: string) => ({ text, toolCalls: [], raw: [{ type: 'text', text }] });

const seite = (slug: string, elements: unknown[] = []) => ({ slug, elements, layouts: {} });
const buendel = (...pages: unknown[]) => ({ pages }) as never;

/** A look result with the given findings in both widths. */
function blick(pfad: string, befunde: Array<{ art: string; ref?: string; text: string }>) {
  return {
    pfad,
    teile: (['desktop', 'tablet'] as const).map((ansicht) => ({
      ansicht,
      ergebnis: {},
      befunde: ansicht === 'desktop' ? befunde : [],
    })),
  };
}
const DOPPELT = {
  art: 'doppeltes_scrollen',
  ref: 'liste',
  text: 'liste: fills the page but 874px of it scroll inside while the page scrolls too (double scrolling)',
};

const sitzung = {
  userId: 1,
  username: 'anna',
  displayName: 'Anna',
  domain: 'local',
  roles: [],
  isAdmin: true,
  isSuperAdmin: false,
};
const lauf = () =>
  runAgent(
    [{ role: 'user', content: 'bau die Mängelliste' }],
    { appId: 1, username: 'anna', sitzung },
    undefined,
    {
      selfRepair: true,
    }
  );

/**
 * What the model read as a message from the platform. The mock holds a reference to the history, which
 * keeps growing afterwards — hence searched for instead of “the last message”.
 */
const gelesen = (): string => {
  const msgs = (createMessageMock.mock.calls.at(-1)![0] as { messages: Array<{ text?: string }> })
    .messages;
  return msgs.map((m) => m.text ?? '').find((t) => t.includes('[Platform acceptance check]')) ?? '';
};

beforeEach(() => {
  createMessageMock.mockReset();
  blickMock.mockReset();
  validateMock.mockReset().mockResolvedValue([]);
  snapshotMock.mockReset().mockResolvedValue(buendel(seite('maengel'), seite('start')));
  // Afterwards: the defects page has one more element, the start page is unchanged.
  exportMock
    .mockReset()
    .mockResolvedValue(buendel(seite('maengel', [{ ref_name: 'liste' }]), seite('start')));
});

describe('Abnahme nach dem Bau (U18)', () => {
  it('sieht die geänderte Seite an, spielt den Befund einmal zurück und vermerkt das Ergebnis', async () => {
    createMessageMock
      .mockResolvedValueOnce(toolUse('layout_page'))
      .mockResolvedValueOnce(stop('Mängelliste gebaut.'))
      .mockResolvedValueOnce(toolUse('layout_page', 't2'))
      .mockResolvedValueOnce(stop('Mängelliste gebaut, Kopf neben die Liste gesetzt.'));
    blickMock
      .mockResolvedValueOnce(blick('/arch/maengel', [DOPPELT]))
      .mockResolvedValueOnce(blick('/arch/maengel', []));

    const r = await lauf();

    // Only the changed page, as the run's human, in both widths.
    expect(blickMock).toHaveBeenCalledTimes(2);
    expect(blickMock).toHaveBeenCalledWith(1, 'maengel', sitzung, ['desktop', 'tablet']);
    // The model read the finding — encapsulated, because it carries page content.
    const auftrag = gelesen();
    expect(auftrag).toContain('[Platform acceptance check]');
    expect(auftrag).toContain('/arch/maengel (desktop)');
    expect(auftrag).toContain('double scrolling');
    // The answer: what the model wrote, with the server's acceptance check underneath.
    expect(r.reply).toMatch(/^Mängelliste gebaut, Kopf neben/);
    expect(r.reply).toContain('— Abnahme der Plattform (Desktop und Tablet) —');
    expect(r.reply).toContain('- /arch/maengel: angesehen, ohne Befund');
    // Visible in the log as an act of the platform.
    expect(r.toolCalls.filter((c) => c.name === 'look_at_page')).toEqual([
      expect.objectContaining({ input: { page: 'maengel', by: 'platform' } }),
      expect.objectContaining({ input: { page: 'maengel', by: 'platform' } }),
    ]);
  });

  it('die Runde bringt ihre Schritte mit — ein Bau, der kurz vor der Grenze fertig wird, endet regulär (ADR 0496)', async () => {
    // As in five of six runs of case S1-seitenarten: done after 13 of 14 steps.
    for (let k = 0; k < 12; k++)
      createMessageMock.mockResolvedValueOnce(toolUse('add_element', `t${k}`));
    createMessageMock
      .mockResolvedValueOnce(stop('Seiten gebaut.'))
      .mockResolvedValueOnce(toolUse('layout_page', 'r1'))
      .mockResolvedValueOnce(stop('Seiten gebaut, Befund der Abnahme behoben.'));
    blickMock
      .mockResolvedValueOnce(blick('/arch/maengel', [DOPPELT]))
      .mockResolvedValueOnce(blick('/arch/maengel', []));

    const r = await lauf();
    expect(r.stopReason).toBeUndefined();
    expect(r.iterations).toBe(15);
    // The budget that applied at the end is in the log: 13 steps + 3 for the round.
    expect(r.budget).toBe(16);
    expect(r.reply).toMatch(/^Seiten gebaut, Befund der Abnahme behoben/);
  });

  it('ein Bau, der die 14 Schritte selbst braucht, endet weiter an der Grenze (ADR 0130)', async () => {
    createMessageMock.mockResolvedValue(toolUse('add_element'));
    const r = await lauf();
    expect(r.stopReason).toBe('max_iterations');
    expect(r.iterations).toBe(14);
    expect(r.budget).toBe(14);
  });

  it('nur eine Runde: was danach offen bleibt, steht im Vermerk', async () => {
    createMessageMock
      .mockResolvedValueOnce(toolUse('layout_page'))
      .mockResolvedValueOnce(stop('a'))
      .mockResolvedValueOnce(stop('b'));
    blickMock.mockResolvedValue(blick('/arch/maengel', [DOPPELT]));

    const r = await lauf();

    expect(createMessageMock).toHaveBeenCalledTimes(3);
    expect(r.reply).toContain('- /arch/maengel: doppeltes Scrollen (liste)');
  });

  it('was erst nach der Nachbesserung auftaucht, steht gesondert im Vermerk (ADR 0500, M2c)', async () => {
    // M2c, `/auftraege`: the rework turned the work area into a scrolling page; the list
    // then sat in a 400 px box — the note read like a leftover, not like a consequence.
    const INNEN = {
      art: 'innen_verdeckt',
      ref: 'liste',
      text: 'liste: 372px of its content are only reachable by scrolling inside a 400px box',
    };
    createMessageMock
      .mockResolvedValueOnce(toolUse('layout_page'))
      .mockResolvedValueOnce(stop('a'))
      .mockResolvedValueOnce(toolUse('layout_page', 't2'))
      .mockResolvedValueOnce(stop('b'));
    blickMock
      .mockResolvedValueOnce(blick('/arch/maengel', [DOPPELT]))
      .mockResolvedValueOnce(blick('/arch/maengel', [DOPPELT, INNEN]));

    const r = await lauf();

    expect(r.reply).toContain(
      '- /arch/maengel: doppeltes Scrollen (liste); neu nach der Nachbesserung: Inhalt hinter innerer Scrollkante (liste)'
    );
  });

  it('eine Seite, die erst die Nachbesserung änderte, wird zuerst angesehen (ADR 0500)', async () => {
    // Six pages new, four looked at. The rework changes only “f” — the fifth, which at the first
    // look was above the upper limit. Without priority it would stay unseen after its change.
    const sechs = ['a', 'b', 'c', 'd', 'e', 'f'];
    snapshotMock
      .mockResolvedValueOnce(buendel())
      .mockResolvedValueOnce(buendel(...sechs.map((s) => seite(s))));
    exportMock
      .mockResolvedValueOnce(buendel(...sechs.map((s) => seite(s))))
      .mockResolvedValueOnce(
        buendel(...sechs.map((s) => (s === 'f' ? seite(s, [{ ref_name: 'neu' }]) : seite(s))))
      );
    createMessageMock
      .mockResolvedValueOnce(toolUse('create_page'))
      .mockResolvedValueOnce(stop('a'))
      .mockResolvedValueOnce(toolUse('layout_page', 't2'))
      .mockResolvedValueOnce(stop('b'));
    blickMock.mockImplementation(async (_a: number, slug: string) =>
      blick(`/x/${slug}`, slug === 'a' ? [DOPPELT] : [])
    );

    const r = await lauf();

    const reihenfolge = blickMock.mock.calls.map((c) => c[1]);
    expect(reihenfolge.slice(0, 4)).toEqual(['a', 'b', 'c', 'd']);
    expect(reihenfolge[4]).toBe('f');
    expect(r.reply).toContain('- /x/f: angesehen, ohne Befund');
  });

  it('reine Hinweise (Formularfelder, „nicht fertig“) lösen keine Runde aus', async () => {
    createMessageMock
      .mockResolvedValueOnce(toolUse('layout_page'))
      .mockResolvedValueOnce(stop('ok'));
    blickMock.mockResolvedValue(
      blick('/arch/maengel', [
        { art: 'kleines_feld', ref: 'erfassen', text: 'erfassen: 2 form field(s) …' },
        { art: 'nicht_fertig', text: 'not ready' },
      ])
    );

    const r = await lauf();

    expect(createMessageMock).toHaveBeenCalledTimes(2);
    expect(r.reply).toContain('kleine Eingabefelder am Tablet (Plattform-Maß) (erfassen)');
  });

  it('ohne Dienst oder Sitzung bleibt die Antwort, wie sie war', async () => {
    createMessageMock
      .mockResolvedValueOnce(toolUse('layout_page'))
      .mockResolvedValueOnce(stop('ok'));
    blickMock.mockResolvedValue(null);

    const r = await lauf();

    expect(r.reply).toBe('ok');
  });

  it('ein gescheiterter Blick wird gesagt, nicht verschwiegen', async () => {
    createMessageMock
      .mockResolvedValueOnce(toolUse('layout_page'))
      .mockResolvedValueOnce(stop('ok'));
    blickMock.mockRejectedValue(new Error('blick service: HTTP 429 busy'));

    const r = await lauf();

    expect(r.reply).toContain('- maengel: nicht angesehen (blick service: HTTP 429 busy)');
  });

  it('höchstens vier Seiten — die übrigen werden genannt', async () => {
    const sechs = ['a', 'b', 'c', 'd', 'e', 'f'];
    snapshotMock.mockResolvedValue(buendel());
    exportMock.mockResolvedValue(buendel(...sechs.map((s) => seite(s))));
    createMessageMock
      .mockResolvedValueOnce(toolUse('create_page'))
      .mockResolvedValueOnce(stop('ok'));
    blickMock.mockImplementation(async (_a: number, slug: string) => blick(`/x/${slug}`, []));

    const r = await lauf();

    expect(blickMock).toHaveBeenCalledTimes(4);
    expect(r.reply).toContain('nicht angesehen (mehr als 4 Seiten geändert): e, f');
  });

  it('ein Lauf, der nichts änderte, wird nicht angesehen', async () => {
    createMessageMock
      .mockResolvedValueOnce(toolUse('list_pages'))
      .mockResolvedValueOnce(stop('hier'));

    const r = await lauf();

    expect(blickMock).not.toHaveBeenCalled();
    expect(r.reply).toBe('hier');
  });

  it('der erste Bau einer App startet in einer anderen — die neue App wird mit angesehen und geprüft', async () => {
    // Demo run 908: from “Listen” (app 1 here) `create_app` → app 476, three pages built,
    // and neither self-repair nor acceptance check looked, because both knew only the run's app.
    const createApp = AGENT_TOOLS.find((t) => t.definition.name === 'create_app')!;
    const spy = vi
      .spyOn(createApp, 'handler')
      .mockResolvedValue(JSON.stringify({ created: true, appId: 476, slug: 'elektro' }));
    snapshotMock.mockResolvedValue(buendel(seite('start')));
    exportMock.mockImplementation(async (appId: number) =>
      appId === 476 ? buendel(seite('auftraege'), seite('kunden')) : buendel(seite('start'))
    );
    // Once a defect in the new app, none after the repair.
    let geprueft = 0;
    validateMock.mockImplementation(async (appId: number) =>
      appId === 476 && geprueft++ === 0
        ? [{ kind: 'design', message: 'Seite „kunden“: kopflose Seite' }]
        : []
    );
    createMessageMock
      .mockResolvedValueOnce(toolUse('create_app'))
      .mockResolvedValueOnce(toolUse('generate_crud_page', 't2'))
      .mockResolvedValueOnce(stop('App angelegt.'))
      .mockResolvedValueOnce(stop('App angelegt, Kopf ergänzt.'));
    blickMock.mockImplementation(async (_a: number, slug: string) => blick(`/elektro/${slug}`, []));

    const r = await lauf();
    spy.mockRestore();

    expect(validateMock).toHaveBeenCalledWith(476);
    const reparatur = (
      createMessageMock.mock.calls[3]![0] as { messages: Array<{ text?: string }> }
    ).messages
      .map((m) => m.text ?? '')
      .join('\n');
    expect(reparatur).toContain('App 476: Seite „kunden“: kopflose Seite');
    expect(blickMock).toHaveBeenCalledWith(476, 'auftraege', sitzung, ['desktop', 'tablet']);
    expect(blickMock).toHaveBeenCalledWith(476, 'kunden', sitzung, ['desktop', 'tablet']);
    expect(r.reply).toContain('- /elektro/auftraege: angesehen, ohne Befund');
  });

  it('GL1: ein Lauf aus der globalen Verwaltung (ohne App) hat das volle Budget, arbeitet nach create_app in der neuen App und nimmt sie ab (ADR 0501)', async () => {
    // GaLaBau demo, runs 1001–1003: `appId` empty → budget 8 instead of the logged 14, no
    // self-repair, no acceptance check; `add_element` without `appId` failed four times.
    const createApp = AGENT_TOOLS.find((t) => t.definition.name === 'create_app')!;
    const addElement = AGENT_TOOLS.find((t) => t.definition.name === 'add_element')!;
    const spyApp = vi
      .spyOn(createApp, 'handler')
      .mockResolvedValue(JSON.stringify({ created: true, appId: 557, slug: 'gruenwerk' }));
    let appIdBeimElement: number | null | undefined;
    const spyEl = vi.spyOn(addElement, 'handler').mockImplementation(async (_input, ctx) => {
      appIdBeimElement = ctx.appId;
      return JSON.stringify({ added: true });
    });
    exportMock.mockImplementation(async () => buendel(seite('kunden')));
    blickMock.mockImplementation(async (_a: number, slug: string) =>
      blick(`/gruenwerk/${slug}`, [])
    );
    createMessageMock
      .mockResolvedValueOnce(toolUse('create_app'))
      .mockResolvedValueOnce(toolUse('add_element', 't2'))
      .mockResolvedValueOnce(stop('App angelegt.'));

    const r = await runAgent(
      [{ role: 'user', content: 'baue mir eine App für den Betrieb' }],
      { appId: null, username: 'anna', sitzung },
      undefined,
      { selfRepair: true }
    );
    spyApp.mockRestore();
    spyEl.mockRestore();

    expect(r.budget).toBe(14);
    expect(appIdBeimElement).toBe(557);
    expect(validateMock).toHaveBeenCalledWith(557);
    expect(blickMock).toHaveBeenCalledWith(557, 'kunden', sitzung, ['desktop', 'tablet']);
    expect(r.createdApps).toEqual([557]);
    // No earlier state of an app of the run — there is none.
    expect(snapshotMock).not.toHaveBeenCalled();
  });
});
