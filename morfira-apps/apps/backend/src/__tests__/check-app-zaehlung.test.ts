import { describe, it, expect, vi } from 'vitest';
import { resolve } from 'node:path';

/**
 * The findings of `check_app` in the run log (ADR 0500, follow-up G4d). The log truncates every
 * result to 400 characters; for M4 ("which rule does the assistant fix itself?") a dedicated
 * catcher at the backend was therefore needed. The example is the start of the M2c run (electrical, 40 hints).
 */

const createMessageMock = vi.fn();
vi.mock('../services/ai/llm-client.js', () => ({
  createMessage: createMessageMock,
  isAiConfigured: () => true,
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

const { checkAppZaehlung, MAX_REGELN } = await import('../services/ai/check-app-zaehlung.js');
const { runAgent } = await import('../services/ai/agent.js');
const { AGENT_TOOLS } = await import('../services/ai/tools.js');
const kern = await import(resolve(import.meta.dirname, '../../../../scripts/pruefstand-kern.mjs'));

const M2C = {
  structure: [
    { kind: 'design', page: 'auftraege', message: 'Seite "auftraege" beginnt ohne Kopf' },
  ],
  pages: [
    {
      slug: 'auftraege',
      problems: [
        { id: 'design-no-header', severity: 'warning', messageKey: 'problems.designNoHeader' },
        {
          id: 'field-issue:1:options.pageSize:options.pagination',
          severity: 'warning',
          messageKey: 'problems.fieldRequires',
          messageParams: {
            element: 'table',
            field: 'options.pageSize',
            other: 'options.pagination',
          },
        },
      ],
    },
  ],
  actions: [],
  reports: [],
  appearance: [],
  access: [
    { code: 'seite-ohne-recht', severity: 'info', page: 'start' },
    { code: 'seite-ohne-recht', severity: 'info', page: 'kunden' },
    { code: 'rolle-unbekannt', severity: 'warning', page: 'kunden' },
  ],
  menu: [{ page: 'stundenzettel', severity: 'info', messageKey: 'problems.menuPageWithoutIcon' }],
  surface: {
    hints: 19,
    rules: [
      { messageKey: 'problems.surfaceSelectCodes', count: 6, fix: '…', at: [] },
      { messageKey: 'problems.surfaceListWithoutEmptyText', count: 13, fix: '…', at: [] },
    ],
  },
  dataModel: [{ severity: 'info', messageKey: 'problems.dataSelectCodes' }],
  totalProblems: 3,
};

describe('checkAppZaehlung', () => {
  it('zählt je Regel, getrennt nach Problem und Hinweis', () => {
    expect(checkAppZaehlung(JSON.stringify(M2C))).toEqual({
      totalProblems: 3,
      probleme: {
        'access:rolle-unbekannt': 1,
        designNoHeader: 1,
        'fieldRequires:options.pageSize': 1,
        'structure:design': 1,
      },
      hinweise: {
        'surface:surfaceListWithoutEmptyText': 13,
        'surface:surfaceSelectCodes': 6,
        'access:seite-ohne-recht': 2,
        'dataModel:dataSelectCodes': 1,
        'menu:menuPageWithoutIcon': 1,
      },
    });
  });

  it('ist gedeckelt und sagt, wie viel weggelassen wurde', () => {
    const viele = {
      totalProblems: 0,
      surface: {
        rules: Array.from({ length: MAX_REGELN + 5 }, (_, i) => ({
          messageKey: `problems.r${i}`,
          count: 1,
        })),
      },
    };
    const z = checkAppZaehlung(JSON.stringify(viele))!;
    expect(Object.keys(z.hinweise)).toHaveLength(MAX_REGELN);
    expect(z.weggelassen).toBe(5);
    expect(JSON.stringify(z).length).toBeLessThan(2000);
  });

  it('kein check_app-Ergebnis: null', () => {
    expect(checkAppZaehlung('kein json')).toBeNull();
    expect(checkAppZaehlung('{"updated":true}')).toBeNull();
  });
});

describe('im Lauf-Protokoll und im Bericht des Prüfstands', () => {
  it('der Lauf legt die Zählung neben das gekürzte Ergebnis', async () => {
    const check = AGENT_TOOLS.find((t) => t.definition.name === 'check_app')!;
    const echt = check.handler;
    check.handler = async () => JSON.stringify(M2C);
    try {
      createMessageMock
        .mockResolvedValueOnce({
          text: '',
          toolCalls: [{ id: 't1', name: 'check_app', input: {} }],
          raw: [{ type: 'tool_use', id: 't1', name: 'check_app', input: {} }],
        })
        .mockResolvedValueOnce({ text: 'Geprüft.', toolCalls: [], raw: [] });
      const r = await runAgent([{ role: 'user', content: 'prüfe' }], { appId: 1, username: 'a' });
      const eintrag = r.toolCalls.find((c) => c.name === 'check_app')!;
      expect(eintrag.result!.length).toBeLessThan(500);
      expect(eintrag.befunde).toEqual(checkAppZaehlung(JSON.stringify(M2C)));

      // The test bench report names them — before, it only held the name of the tool.
      const zeilen = kern.checkAppAbschnitt(r.toolCalls) as string[];
      expect(zeilen.join('\n')).toContain('`check_app` #1: 3 Probleme');
      expect(zeilen.join('\n')).toContain('surface:surfaceListWithoutEmptyText 13');
    } finally {
      check.handler = echt;
    }
  });
});
