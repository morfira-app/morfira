import { describe, expect, it, vi } from 'vitest';

/**
 * ADR 0422: staged execution skips the consent **only** with an approval. Without it,
 * an action “after consent” still demands the human's code — the exception must not
 * soften the rule.
 */

vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
const runAction = vi.fn().mockResolvedValue({ runId: 1, status: 'success', vars: {}, steps: [] });
vi.mock('../services/actions/engine.js', () => ({ runAction }));

const { fuehreAktionGestuftAus } = await import('../services/ai/tools-daten.js');
const { runInDatenLauf } = await import('../services/records/daten-lauf.js');

const STORNO = {
  name: 'Rechnung stornieren',
  risk: { level: 'confirm' as const, reasons: [{ kind: 'notify' as const }] },
  params: [{ key: 're_nr', label: 'Nr', type: 'text' as const, required: true }],
  paramsUsed: ['re_nr'],
};

const aufruf = (freigabe?: { von: string; vorlageId: number }) =>
  runInDatenLauf(5, () =>
    fuehreAktionGestuftAus({
      appId: 1,
      actionId: 12,
      aktion: STORNO as never,
      rohParams: { re_nr: 'R1' },
      ctx: { username: 'mcp:x#4', runId: 5, humanMessage: undefined, confirmations: [] },
      context: { params: {}, sys: {}, user: {}, app: {}, page: {}, flow: {} } as never,
      isAdmin: false,
      ...(freigabe ? { freigabe } : {}),
    })
  );

describe('Zustimmung und Freigabe in der gestuften Ausführung', () => {
  it('ohne Freigabe: Zustimmung verlangt, nichts ausgeführt', async () => {
    const out = await aufruf();
    expect(runAction).not.toHaveBeenCalled();
    expect(out).not.toMatch(/"status":"success"/);
  });

  it('mit Freigabe eines Menschen: ausgeführt', async () => {
    await aufruf({ von: 'alice', vorlageId: 9 });
    expect(runAction).toHaveBeenCalledOnce();
  });
});
