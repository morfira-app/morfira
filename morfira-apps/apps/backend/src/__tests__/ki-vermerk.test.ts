import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * The note at the end of e-mails an AI had a hand in (ADR 0618, README limitation “what an AI writes
 * into … e-mails is not marked as AI text”, decision D10):
 *  - A mail carries it when an assistant or foreign agent runs the action, or when the action or
 *    workflow that sends it contains an AI step — anywhere in it.
 *  - The instance can switch it off; from the factory it is on.
 *  - It is appended, never mixed into the text the author wrote.
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({ pool: { query: queryMock, on: vi.fn() } }));

const { enthaeltKiSchritt, kiVermerkAn, kiVermerkFuerAktion, kiVermerkFuerWorkflow, mitKiVermerk } =
  await import('../services/ai/ki-vermerk.js');
const { runWithCostBearer } = await import('../services/ai/cost-bearer.js');

const OHNE_KI = { nodes: [{ type: 'start' }, { type: 'upsert_record' }, { type: 'send_email' }] };
const MIT_KI = { nodes: [{ type: 'start' }, { type: 'ai_generate' }, { type: 'send_email' }] };
const TIEF = {
  nodes: [
    { type: 'for_each', body: { steps: [{ type: 'condition', then: [{ type: 'ai_classify' }] }] } },
  ],
};

/** The DB stand-in: the stored switch and the definitions by table. */
function db(opts: { schalter?: string | null; aktion?: unknown; workflow?: unknown }) {
  queryMock.mockImplementation(async (sql: string) => {
    if (sql.includes('app.instance_setting')) {
      return { rows: opts.schalter ? [{ value: opts.schalter }] : [] };
    }
    if (sql.includes('app.application_action')) {
      return { rows: opts.aktion ? [{ config: opts.aktion }] : [] };
    }
    if (sql.includes('app.workflow')) {
      return { rows: opts.workflow ? [{ config: opts.workflow }] : [] };
    }
    return { rows: [] };
  });
}

beforeEach(() => {
  queryMock.mockReset();
});

describe('enthaeltKiSchritt', () => {
  it('findet einen KI-Schritt auf jeder Ebene', () => {
    expect(enthaeltKiSchritt(MIT_KI)).toBe(true);
    expect(enthaeltKiSchritt(TIEF)).toBe(true);
    expect(enthaeltKiSchritt({ nodes: [{ type: 'knowledge_check' }] })).toBe(true);
  });

  it('eine Definition ohne KI-Schritt — oder gar keine — hat keinen', () => {
    expect(enthaeltKiSchritt(OHNE_KI)).toBe(false);
    for (const leer of [null, undefined, 'ai_generate', 7, {}, []]) {
      expect(enthaeltKiSchritt(leer)).toBe(false);
    }
    // A text that merely names a step type is not a step.
    expect(enthaeltKiSchritt({ nodes: [{ type: 'send_email', body: 'ai_generate' }] })).toBe(false);
  });
});

describe('wann eine Mail den Vermerk bekommt', () => {
  it('ab Werk an: Aktion mit KI-Schritt ja, ohne nein', async () => {
    db({ aktion: MIT_KI });
    expect(await kiVermerkAn()).toBe(true);
    expect(await kiVermerkFuerAktion([3])).toBe(true);
    db({ aktion: OHNE_KI });
    expect(await kiVermerkFuerAktion([3])).toBe(false);
  });

  it('auch der KI-Schritt der aufrufenden Aktion zählt', async () => {
    db({ aktion: MIT_KI });
    await kiVermerkFuerAktion([3, 9]);
    const abfrage = queryMock.mock.calls.find((c) => String(c[0]).includes('application_action'))!;
    expect(abfrage[1]).toEqual([[3, 9]]);
  });

  it('ein Ablauf mit KI-Schritt ja, ohne nein', async () => {
    db({ workflow: MIT_KI });
    expect(await kiVermerkFuerWorkflow(5)).toBe(true);
    db({ workflow: OHNE_KI });
    expect(await kiVermerkFuerWorkflow(5)).toBe(false);
  });

  it('sendet ein Assistent oder ein fremder Agent, braucht es keinen KI-Schritt', async () => {
    db({ aktion: OHNE_KI });
    for (const ausfuehrend of ['anwender-assistent', 'bau-assistent', 'mcp'] as const) {
      const ja = await runWithCostBearer(
        { bearer: 'erika', verantwortlich: 'erika', ausfuehrend },
        () => kiVermerkFuerAktion([3])
      );
      expect([ausfuehrend, ja]).toEqual([ausfuehrend, true]);
    }
    const mensch = await runWithCostBearer(
      { bearer: 'erika', verantwortlich: 'erika', ausfuehrend: 'mensch' },
      () => kiVermerkFuerAktion([3])
    );
    expect(mensch).toBe(false);
  });

  it('abgeschaltet gibt es ihn nie', async () => {
    db({ schalter: 'off', aktion: MIT_KI, workflow: MIT_KI });
    expect(await kiVermerkAn()).toBe(false);
    expect(await kiVermerkFuerAktion([3])).toBe(false);
    expect(await kiVermerkFuerWorkflow(5)).toBe(false);
  });
});

describe('mitKiVermerk', () => {
  it('hängt den Satz an — unter einem Trennstrich, der Text davor bleibt wörtlich', () => {
    const mail = mitKiVermerk('Guten Tag,\n\nIhr Angebot liegt bei.\n\n', false);
    expect(mail.startsWith('Guten Tag,\n\nIhr Angebot liegt bei.')).toBe(true);
    expect(mail).toMatch(/\n\n-- \n.+KI.+\n$/);
  });

  it('in einer HTML-Mail als eigener Absatz, ohne den Inhalt zu verändern', () => {
    const mail = mitKiVermerk('<p>Guten Tag</p>', true);
    expect(mail.startsWith('<p>Guten Tag</p>')).toBe(true);
    expect(mail).toMatch(/<p style="[^"]*">[^<]+<\/p>$/);
  });
});

describe('der Vermerk ist Zugabe', () => {
  it('lässt sich die Definition nicht lesen, geht die Mail ohne ihn hinaus — sie scheitert nicht daran', async () => {
    queryMock.mockImplementation(async (sql: string) => {
      if (sql.includes('app.instance_setting')) return { rows: [] };
      throw new Error('relation does not exist');
    });
    expect(await kiVermerkFuerAktion([3])).toBe(false);
    expect(await kiVermerkFuerWorkflow(5)).toBe(false);
    expect(await kiVermerkFuerAktion(undefined)).toBe(false);
  });
});
