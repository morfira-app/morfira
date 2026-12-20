import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Guard for ADR 0422: **An agent proposes, a human approves**.
 *
 *  - Proposing works only for actions "after consent" ("nach Zustimmung") that a page offers, with
 *    parameters per contract — frozen when proposed.
 *  - Whoever could press the button may approve (E11); other people's proposals answer like unknown
 *    ones.
 *  - A double click does not execute twice; an approval runs in the name of the approver (E12).
 *  - No tool can certify the consent for itself: only the service sets `freigabe`.
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
vi.mock('../services/sse-manager.js', () => ({ sendToUser: vi.fn() }));
vi.mock('../services/ai/ai-runs.js', () => ({
  startAiRun: vi.fn().mockResolvedValue(77),
  finishAiRun: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('../services/records/lauf-ruecknahme.js', () => ({
  laufAenderungen: vi.fn().mockResolvedValue(null),
  laufRuecknehmen: vi.fn(),
}));
vi.mock('../services/app-variables.js', () => ({ applyAppVariables: vi.fn() }));

const STORNO = {
  id: 12,
  name: 'Rechnung stornieren',
  risk: { level: 'confirm', reasons: [{ kind: 'notify' }] },
  params: [{ key: 're_nr', label: 'Rechnungsnummer', type: 'text', required: true }],
  paramsUsed: ['re_nr'],
};
const BEZAHLT = {
  id: 11,
  name: 'Rechnung als bezahlt markieren',
  risk: { level: 'autonomous', reasons: [] },
  params: [{ key: 're_nr', label: 'Rechnungsnummer', type: 'text', required: true }],
  paramsUsed: ['re_nr'],
};
let fuerMenschen: (typeof STORNO)[] = [STORNO];
vi.mock('../services/assistant/aktionen.js', async (orig) => ({
  ...(await orig<typeof import('../services/assistant/aktionen.js')>()),
  angeboteneAktionen: vi.fn(async () => ({ ausfuehrbar: [STORNO, BEZAHLT], nurUeberDieSeite: [] })),
  anwenderAktionen: vi.fn(async () => ({ ausfuehrbar: fuerMenschen, nurUeberDieSeite: [] })),
}));
vi.mock('../mcp/opt-in.js', async (orig) => ({
  ...(await orig<typeof import('../mcp/opt-in.js')>()),
  resolveOptInApp: vi.fn(async () => ({ ok: true, id: 5 })),
}));
const gesehen: unknown[] = [];
vi.mock('../services/ai/tools-daten.js', async (orig) => {
  const echt = await orig<typeof import('../services/ai/tools-daten.js')>();
  const { aktuellerNachweis } = await import('../services/ai/cost-bearer.js');
  return {
    ...echt,
    fuehreAktionGestuftAus: vi.fn(
      async (opts: {
        freigabe?: unknown;
        rohParams: unknown;
        ctx: { username: string };
        context: { user: Record<string, unknown> };
      }) => {
        gesehen.push({
          ...aktuellerNachweis(),
          freigabe: opts.freigabe,
          params: opts.rohParams,
          als: opts.ctx.username,
          nutzer: opts.context.user['USERNAME'],
        });
        return JSON.stringify({ status: 'success', vars: { geheim: 1 }, steps: [] });
      }
    ),
  };
});

const { proposeActionTool, getProposalTool, listProposalsTool } =
  await import('../mcp/action-tools.js');
const { offeneVorlagen, vorlageEntscheiden, vorlageKorrigieren } =
  await import('../services/vorlagen.js');

const ZUGANG = {
  id: 4,
  name: 'buchhaltung-agent',
  scopes: ['actions:invoke', 'records:read'],
  appIds: [5],
  fachrolle: null,
  verantwortlich: 'chefin',
};

const zeile = (over: Record<string, unknown> = {}) => ({
  id: 9,
  app_id: 5,
  action_id: 12,
  aktion_name: 'Rechnung stornieren',
  params: { re_nr: 'R1' },
  begruendung: 'Kunde hat zurückgezogen',
  vorgelegt_von: 'mcp:buchhaltung-agent#4',
  zugang_verantwortlich: 'chefin',
  stand: 'wartet',
  erstellt_am: new Date('2026-11-08T10:00:00Z'),
  laeuft_ab_am: new Date('2026-11-11T10:00:00Z'),
  entschieden_von: null,
  entschieden_am: null,
  kommentar: null,
  lauf_id: null,
  ergebnis: null,
  ...over,
});

let holen = 1;
beforeEach(() => {
  gesehen.length = 0;
  fuerMenschen = [STORNO];
  holen = 1;
  queryMock.mockReset().mockImplementation(async (sql: string) => {
    if (sql.includes('INSERT INTO app.aktion_vorlage')) return { rows: [zeile()], rowCount: 1 };
    if (/UPDATE app\.aktion_vorlage\s+SET stand = \$3/.test(sql))
      return { rows: [], rowCount: holen };
    if (sql.includes('FROM app.aktion_vorlage')) return { rows: [zeile()], rowCount: 1 };
    return { rows: [], rowCount: 0 };
  });
});

const text = (r: { content: Array<{ text: string }> }) => r.content[0]!.text;

describe('Vorlegen (Werkzeug apps_propose_action)', () => {
  it('legt eine zustimmungspflichtige Aktion mit eingefrorenen Parametern vor', async () => {
    const r = await proposeActionTool(
      { app: 'buero', actionId: 12, params: { re_nr: 'R1' }, reason: 'Kunde hat zurückgezogen' },
      ZUGANG as never
    );
    expect(r.isError).toBeFalsy();
    expect(JSON.parse(text(r))).toMatchObject({ proposalId: 9, status: 'wartet' });
    const insert = queryMock.mock.calls.find(([s]) =>
      String(s).includes('INSERT INTO app.aktion_vorlage')
    )!;
    expect(insert[1]).toEqual(
      expect.arrayContaining([
        12,
        'Rechnung stornieren',
        JSON.stringify({ re_nr: 'R1' }),
        'mcp:buchhaltung-agent#4',
        'chefin',
      ])
    );
  });

  it('weist ab, was keine Freigabe braucht, und Parameter gegen den Vertrag', async () => {
    const sofort = await proposeActionTool(
      { app: 'buero', actionId: 11, params: { re_nr: 'R1' } },
      ZUGANG as never
    );
    expect(text(sofort)).toMatch(/apps_run_action/);
    const falsch = await proposeActionTool(
      { app: 'buero', actionId: 12, params: {} },
      ZUGANG as never
    );
    expect(falsch.isError).toBe(true);
    expect(
      queryMock.mock.calls.some(([s]) => String(s).includes('INSERT INTO app.aktion_vorlage'))
    ).toBe(false);
  });

  it('der Agent sieht nur eigene Vorlagen', async () => {
    await getProposalTool({ app: 'buero', proposalId: 9 }, ZUGANG as never);
    const lesen = queryMock.mock.calls.find(([s]) => String(s).includes('AND vorgelegt_von = $3'))!;
    expect(lesen[1]).toEqual([9, 5, 'mcp:buchhaltung-agent#4']);
  });
});

/**
 * B12: an agent without memory between two sessions did not find
 * its proposal again without an ID. `apps_list_proposals` lists the agent's own — only its own.
 */
describe('Eigene Vorlagen auflisten (apps_list_proposals, B12)', () => {
  const liste = () =>
    queryMock.mock.calls.find(([s]) => String(s).includes('ORDER BY erstellt_am DESC'))!;

  it('nennt nur die Vorlagen dieses Zugangs, neueste zuerst', async () => {
    queryMock.mockImplementation(async (sql: string) =>
      String(sql).includes('ORDER BY erstellt_am DESC')
        ? { rows: [zeile({ id: 10, stand: 'freigegeben', kommentar: 'passt' }), zeile()] }
        : { rows: [], rowCount: 0 }
    );
    const r = await listProposalsTool({ app: 'buero' }, ZUGANG as never);
    expect(r.isError).toBeFalsy();
    const a = JSON.parse(r.content[0]!.text);
    expect(a.proposals.map((v: { proposalId: number }) => v.proposalId)).toEqual([10, 9]);
    expect(a.proposals[0]).toMatchObject({ status: 'freigegeben', comment: 'passt' });
    expect(a.truncated).toBe(false);
    const [sql, params] = liste();
    expect(String(sql)).toContain('vorgelegt_von = $2');
    expect(params).toEqual([5, 'mcp:buchhaltung-agent#4', 21]);
  });

  it('filtert nach Stand, kappt die Menge und meldet die Kappung', async () => {
    queryMock.mockImplementation(async (sql: string) =>
      String(sql).includes('ORDER BY erstellt_am DESC')
        ? { rows: [zeile({ id: 3 }), zeile({ id: 2 }), zeile({ id: 1 })] }
        : { rows: [], rowCount: 0 }
    );
    const r = await listProposalsTool(
      { app: 'buero', status: 'wartet', limit: 2 },
      ZUGANG as never
    );
    const a = JSON.parse(r.content[0]!.text);
    expect(a.proposals).toHaveLength(2);
    expect(a.truncated).toBe(true);
    const [sql, params] = liste();
    expect(String(sql)).toContain('AND stand = $4');
    expect(params).toEqual([5, 'mcp:buchhaltung-agent#4', 3, 'wartet']);
  });

  it('ein Zugang ohne Aktionen bekommt nichts', async () => {
    const r = await listProposalsTool({ app: 'buero' }, {
      ...ZUGANG,
      scopes: ['records:read'],
    } as never);
    expect(r.isError).toBe(true);
    expect(queryMock.mock.calls.some(([s]) => String(s).includes('aktion_vorlage'))).toBe(false);
  });
});

describe('Freigeben (E11, E12)', () => {
  const alice = { username: 'alice', isAdmin: false };

  it('führt im Namen des Freigebenden aus, mit den eingefrorenen Parametern', async () => {
    const v = await vorlageEntscheiden(5, 9, alice, 'freigeben', null);
    expect(v.stand).toBe('freigegeben');
    expect(gesehen).toEqual([
      {
        verantwortlich: 'alice',
        ausfuehrend: 'mcp',
        freigabe: { von: 'alice', vorlageId: 9 },
        params: { re_nr: 'R1' },
        // A foreign agent executes as its own account (ADR 0420).
        als: 'mcp:buchhaltung-agent#4',
        nutzer: 'mcp:buchhaltung-agent#4',
      },
    ]);
    // What the action read does not go back to the agent (review MCP S-30).
    expect(v.ergebnis).not.toHaveProperty('vars');
  });

  it('eine Vorlage des persönlichen Assistenten läuft als seine Person (ADR 0568, H11)', async () => {
    const anna = { username: 'anna', isAdmin: false };
    queryMock.mockImplementation(async (sql: string) => {
      const z = zeile({
        vorgelegt_von: 'assistent:anna',
        zugang_verantwortlich: 'anna',
        fuer_person: 'anna',
      });
      if (/UPDATE app\.aktion_vorlage\s+SET stand = \$3/.test(sql))
        return { rows: [], rowCount: 1 };
      if (sql.includes('FROM app.aktion_vorlage')) return { rows: [z], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    });
    const v = await vorlageEntscheiden(5, 9, anna, 'freigeben', null);
    expect(v.stand).toBe('freigegeben');
    expect(gesehen).toEqual([
      expect.objectContaining({ verantwortlich: 'anna', als: 'anna', nutzer: 'anna' }),
    ]);
  });

  it('wer den Knopf nicht drücken dürfte, findet die Vorlage nicht', async () => {
    fuerMenschen = [];
    await expect(vorlageEntscheiden(5, 9, alice, 'freigeben', null)).rejects.toMatchObject({
      statusCode: 404,
    });
    expect(await offeneVorlagen(5, alice)).toEqual([]);
    expect(gesehen).toEqual([]);
  });

  it('ein zweiter Klick führt nicht noch einmal aus', async () => {
    holen = 0;
    await expect(vorlageEntscheiden(5, 9, alice, 'freigeben', null)).rejects.toMatchObject({
      statusCode: 409,
    });
    expect(gesehen).toEqual([]);
    // The lock is in the SQL, not in a check before it: only a waiting, non-expired proposal is
    // taken over — two simultaneous clicks do not both win.

    const uebernahme = queryMock.mock.calls.find(([q]) => /SET stand = \$3/.test(String(q)))!;
    expect(String(uebernahme[0])).toMatch(/AND stand = 'wartet' AND laeuft_ab_am > now\(\)/);
  });

  it('ablehnen führt nichts aus und nimmt die Begründung mit', async () => {
    const v = await vorlageEntscheiden(5, 9, alice, 'ablehnen', 'Erst mit dem Kunden sprechen');
    expect(v.stand).toBe('abgelehnt');
    expect(v.kommentar).toBe('Erst mit dem Kunden sprechen');
    expect(gesehen).toEqual([]);
  });
});

describe('Die Zustimmung bescheinigt nur der Dienst', () => {
  it('kein Werkzeug setzt `freigabe:` — nur services/vorlagen.ts', () => {
    const SRC = join(import.meta.dirname, '..');
    const dateien = (d: string): string[] =>
      readdirSync(d).flatMap((n) => {
        const p = join(d, n);
        if (statSync(p).isDirectory()) return n === '__tests__' ? [] : dateien(p);
        return p.endsWith('.ts') ? [p] : [];
      });
    const setzen = dateien(SRC)
      .filter((p) => /\bfreigabe:\s*\{/.test(readFileSync(p, 'utf8')))
      .map((p) => relative(SRC, p));
    expect(setzen).toEqual(['services/vorlagen.ts']);
  });
});

/**
 * ADR 0597: the person corrects a waiting proposal before approving.
 * Whoever may decide may correct; keys neither come nor go; the values pass the contract; the
 * original stays; the proposal keeps waiting — a correction is no approval.
 */
describe('Vorlage korrigieren (ADR 0597)', () => {
  const alice = { username: 'alice', isAdmin: false };
  const update = () =>
    queryMock.mock.calls.find(([s]) => /SET params = \$3::jsonb/.test(String(s)));

  beforeEach(() => {
    queryMock.mockImplementation(async (sql: string, params?: unknown[]) => {
      if (/SET params = \$3::jsonb/.test(sql)) {
        return {
          rows: [
            zeile({
              params: JSON.parse(String(params?.[2])),
              params_vorgelegt: { re_nr: 'R1' },
              korrigiert_von: params?.[3],
            }),
          ],
          rowCount: 1,
        };
      }
      if (sql.includes('FROM app.aktion_vorlage')) return { rows: [zeile()], rowCount: 1 };
      return { rows: [], rowCount: 0 };
    });
  });

  it('changes the value, keeps the original, and the proposal keeps waiting', async () => {
    const v = await vorlageKorrigieren(5, 9, alice, { re_nr: 'R2' });
    expect(v).toMatchObject({
      params: { re_nr: 'R2' },
      paramsVorgelegt: { re_nr: 'R1' },
      korrigiertVon: 'alice',
      stand: 'wartet',
    });
    const [sql, params] = update()!;
    // Only the first correction keeps the original — a second one does not overwrite it.
    expect(String(sql)).toContain('params_vorgelegt = COALESCE(params_vorgelegt, params)');
    expect(String(sql)).toContain("stand = 'wartet'");
    expect(params).toEqual([9, 5, JSON.stringify({ re_nr: 'R2' }), 'alice']);
    // Correcting starts nothing.
    expect(gesehen).toEqual([]);
  });

  it('neither adds nor removes a parameter', async () => {
    await expect(
      vorlageKorrigieren(5, 9, alice, { re_nr: 'R2', betrag: '100' })
    ).rejects.toMatchObject({ statusCode: 400 });
    await expect(vorlageKorrigieren(5, 9, alice, {})).rejects.toMatchObject({ statusCode: 400 });
    expect(update()).toBeUndefined();
  });

  it('the values pass the contract like a proposal', async () => {
    await expect(vorlageKorrigieren(5, 9, alice, { re_nr: '' })).rejects.toMatchObject({
      statusCode: 422,
    });
    expect(update()).toBeUndefined();
  });

  it('whoever could not press the button does not see the proposal', async () => {
    fuerMenschen = [];
    await expect(vorlageKorrigieren(5, 9, alice, { re_nr: 'R2' })).rejects.toMatchObject({
      statusCode: 404,
    });
    expect(update()).toBeUndefined();
  });

  it('a decided proposal is not corrected afterwards', async () => {
    queryMock.mockImplementation(async (sql: string) =>
      sql.includes('FROM app.aktion_vorlage')
        ? { rows: [zeile({ stand: 'freigegeben' })], rowCount: 1 }
        : { rows: [], rowCount: 0 }
    );
    await expect(vorlageKorrigieren(5, 9, alice, { re_nr: 'R2' })).rejects.toMatchObject({
      statusCode: 409,
    });
  });

  it('the same values are no correction', async () => {
    const v = await vorlageKorrigieren(5, 9, alice, { re_nr: 'R1' });
    expect(v.korrigiertVon).toBeNull();
    expect(update()).toBeUndefined();
  });
});
