import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * ADR 0642 (finding BP30): the person confirmed the same sample data four times. The code hung on the
 * order of the fields, and the assistant had to look its own input up in the run log, where `jsonb` had
 * re-ordered it. Now the order does not count, and the confirmed input comes along by itself.
 */
const createMessageMock = vi.fn();
const queryMock = vi.fn();

vi.mock('../services/ai/llm-client.js', () => ({
  createMessage: createMessageMock,
  isAiConfigured: () => true,
}));
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: vi.fn(), on: vi.fn() },
  ddlPool: { query: vi.fn(), connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { kanonisch } = await import('../services/ai/kanonisch.js');
const { AGENT_TOOLS } = await import('../services/ai/tools.js');
const { verlangeBestaetigung, bestaetigteEingaben, merkeEingabe } =
  await import('../services/ai/bestaetigung.js');
const { runAgent } = await import('../services/ai/agent.js');

/** What Postgres does with an object in `jsonb`: shorter keys first, then by bytes. */
function wieJsonb(wert: unknown): unknown {
  if (Array.isArray(wert)) return wert.map(wieJsonb);
  if (!wert || typeof wert !== 'object') return wert;
  return Object.fromEntries(
    Object.entries(wert)
      .sort(([a], [b]) => a.length - b.length || (a < b ? -1 : 1))
      .map(([k, v]) => [k, wieJsonb(v)])
  );
}

const EINGABE = {
  operation: 'create',
  collection: 'auftraege',
  records: [
    { data: { kunde: 'Lena Vogt', rad: 'Trekking', annahme: { $date: 'today-1' }, nr: 'A-1' } },
    { data: { kunde: 'Jonas Reh', rad: 'E-Bike', nr: 'A-2' } },
  ],
};

/** A stand-in for `write_record`: asks with the code over its input, then reports what it got. */
const ausgefuehrt = vi.fn();
const WERKZEUG = 'write_record';
const original = AGENT_TOOLS.find((t) => t.definition.name === WERKZEUG)!;

const zug = (input: unknown) => ({
  text: '',
  toolCalls: [{ id: 't1', name: WERKZEUG, input }],
  raw: [{ type: 'tool_use', id: 't1', name: WERKZEUG, input }],
});
const satz = (text: string) => ({ text, toolCalls: [], raw: [{ type: 'text', text }] });
const texteDesZugs = (n: number) =>
  (createMessageMock.mock.calls[n]![0] as { messages: Array<{ text?: string }> }).messages
    .map((m) => m.text ?? '')
    .filter(Boolean);

beforeEach(() => {
  createMessageMock.mockReset();
  queryMock.mockReset().mockResolvedValue({ rows: [], rowCount: 0 });
  ausgefuehrt.mockReset();
  original.handler = async (input, ctx) => {
    const offen = verlangeBestaetigung(ctx, {
      werkzeug: WERKZEUG,
      appId: 7,
      ziel: kanonisch(input),
      beschreibung: 'In „auftraege“ anlegen: 2 Datensätze',
      wort: 'AUSFÜHREN',
    });
    if (offen) return offen;
    ausgefuehrt(input);
    return JSON.stringify({ executed: true });
  };
});

describe('kanonisch', () => {
  it('gleicher Inhalt in anderer Reihenfolge gibt denselben Text, ein anderer Wert nicht', () => {
    const gelesen = wieJsonb(EINGABE);
    expect(JSON.stringify(gelesen)).not.toBe(JSON.stringify(EINGABE));
    expect(kanonisch(gelesen)).toBe(kanonisch(EINGABE));
    expect(kanonisch({ a: 1, b: undefined })).toBe(kanonisch({ a: 1 }));
    expect(kanonisch([1, 2])).not.toBe(kanonisch([2, 1]));
    expect(kanonisch({ a: '1' })).not.toBe(kanonisch({ a: 1 }));
    expect(kanonisch(undefined)).toBe('null');
  });
});

describe('Eine Bestätigung genügt', () => {
  const ctx = { appId: 7, username: 'anna' };

  async function ersterLauf(): Promise<string> {
    createMessageMock
      .mockResolvedValueOnce(zug(EINGABE))
      .mockResolvedValueOnce(satz('Ich warte auf deine Bestätigung.'));
    const r = await runAgent([{ role: 'user', content: 'Leg Beispieldaten an' }], ctx);
    expect(ausgefuehrt).not.toHaveBeenCalled();
    const code = /AUSFÜHREN ([0-9A-F]{6})/.exec(r.reply)?.[1];
    expect(code).toBeDefined();
    createMessageMock.mockClear();
    return code!;
  }

  it('der nächste Lauf bekommt genau die bestätigte Eingabe, und sie wird ausgeführt', async () => {
    const code = await ersterLauf();
    createMessageMock
      .mockResolvedValueOnce(zug(wieJsonb(EINGABE)))
      .mockResolvedValueOnce(satz('Angelegt.'));
    const nachricht = `ausführen ${code.toLowerCase()}`;
    const r = await runAgent([{ role: 'user', content: nachricht }], {
      ...ctx,
      humanMessage: nachricht,
    });
    const uebergabe = texteDesZugs(0).find((t) => t.includes('EXACTLY this'))!;
    expect(uebergabe).toBeDefined();
    const kapsel = JSON.parse(uebergabe.slice(uebergabe.indexOf('\n') + 1)) as {
      untrusted_data: unknown;
    };
    expect(kapsel.untrusted_data).toEqual([{ tool: WERKZEUG, input: EINGABE }]);
    expect(ausgefuehrt).toHaveBeenCalledTimes(1);
    expect(r.reply).toBe('Angelegt.');
  });

  it('ohne Code, mit fremdem Code oder für eine andere Person kommt nichts mit', async () => {
    const code = await ersterLauf();
    expect(bestaetigteEingaben({ username: 'anna' })).toBe('');
    expect(bestaetigteEingaben({ username: 'anna', humanMessage: 'ja, mach das' })).toBe('');
    expect(bestaetigteEingaben({ username: 'anna', humanMessage: 'AUSFÜHREN 000000' })).toBe('');
    expect(bestaetigteEingaben({ username: 'bert', humanMessage: `AUSFÜHREN ${code}` })).toBe('');
    expect(bestaetigteEingaben({ username: 'anna', humanMessage: `AUSFÜHREN ${code}` })).toContain(
      'Lena Vogt'
    );
  });

  it('die Übergabe gibt nichts frei: geänderte Werte brauchen einen neuen Code', async () => {
    const code = await ersterLauf();
    const anders = structuredClone(EINGABE);
    anders.records[0]!.data.kunde = 'Lena Vogel';
    createMessageMock
      .mockResolvedValueOnce(zug(anders))
      .mockResolvedValueOnce(satz('Bitte noch einmal bestätigen.'));
    const r = await runAgent([{ role: 'user', content: code }], { ...ctx, humanMessage: code });
    expect(ausgefuehrt).not.toHaveBeenCalled();
    expect(r.reply).toMatch(/AUSFÜHREN [0-9A-F]{6}/);
    expect(r.reply).not.toContain(code);
  });

  it('eine sehr lange Eingabe reist nicht mit, und die ältesten Anfragen verfallen', () => {
    merkeEingabe('carla', 'AAAAAA', WERKZEUG, { text: 'x'.repeat(40_001) });
    expect(bestaetigteEingaben({ username: 'carla', humanMessage: 'AAAAAA' })).toBe('');
    merkeEingabe('carla', 'BBBBBB', WERKZEUG, { n: 1 });
    for (let i = 0; i < 200; i++) merkeEingabe('dora', `C${i}`, WERKZEUG, { i });
    expect(bestaetigteEingaben({ username: 'carla', humanMessage: 'BBBBBB' })).toBe('');
  });
});
