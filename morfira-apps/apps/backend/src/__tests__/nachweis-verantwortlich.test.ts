import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn().mockResolvedValue({ rows: [{ id: 1 }], rowCount: 1 }), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

import { pool } from '../db/pool.js';
import {
  aktuellerNachweis,
  nachweisLuecken,
  resetNachweisLuecken,
  runInAiRun,
  runWithCostBearer,
} from '../services/ai/cost-bearer.js';
import { logAudit } from '../services/audit-service.js';
import { startAiRun } from '../services/ai/ai-runs.js';
import { autorSetzenSql, autorWert, nachweisSetzen } from '../services/records/daten-lauf.js';

/**
 * Who executed, who answers for it (ADR 0420). The evidence
 * travels in the cost bearer's context — the same entry points, but its own rules: the cost bearer
 * is **replaced** at every entry point, the responsible person **inherited** as long as nobody says
 * otherwise, and `null` ends the inheriting (event workflow, E8).
 */

const query = vi.mocked(pool.query);

const MENSCH = { bearer: 'alice', verantwortlich: 'alice', ausfuehrend: 'mensch' } as const;

beforeEach(() => {
  query.mockClear();
  resetNachweisLuecken();
});

describe('Kontext: Erben, Ersetzen, Beenden', () => {
  it('erbt den Verantwortlichen in eine Aktion, ersetzt aber den Kostenträger', () => {
    const innen = runWithCostBearer(MENSCH, () =>
      runWithCostBearer({ bearer: 'alice', actionId: 7 }, () => aktuellerNachweis())
    );
    expect(innen).toEqual({ verantwortlich: 'alice', ausfuehrend: 'mensch' });
  });

  it('ein Workflow setzt Verantwortlichen und Art ausdrücklich — auch beim Fortsetzen durch einen anderen', () => {
    const fortgesetzt = runWithCostBearer({ ...MENSCH, bearer: 'bob', verantwortlich: 'bob' }, () =>
      runWithCostBearer(
        { bearer: 'alice', workflowId: 3, verantwortlich: 'alice', ausfuehrend: 'workflow' },
        () => aktuellerNachweis()
      )
    );
    expect(fortgesetzt).toEqual({ verantwortlich: 'alice', ausfuehrend: 'workflow' });
  });

  it('null beendet das Erben — ein Ereignis-Workflow verantwortet nicht, wer die Aktion klickte', () => {
    const n = runWithCostBearer(MENSCH, () =>
      runWithCostBearer(
        { bearer: 'system:event:x', verantwortlich: null, ausfuehrend: 'workflow' },
        () => aktuellerNachweis()
      )
    );
    expect(n.verantwortlich).toBeNull();
  });

  it('ein Assistenten-Lauf behält den Menschen und nennt sich als Ausführenden', () => {
    const n = runWithCostBearer(MENSCH, () =>
      runInAiRun(42, () => aktuellerNachweis(), 'anwender-assistent')
    );
    expect(n).toEqual({ verantwortlich: 'alice', ausfuehrend: 'anwender-assistent' });
    // Even without a run identifier (the log could not write) the kind remains.
    const ohneKennung = runWithCostBearer(MENSCH, () =>
      runInAiRun(null, () => aktuellerNachweis(), 'bau-assistent')
    );
    expect(ohneKennung.ausfuehrend).toBe('bau-assistent');
  });
});

describe('Schreibstellen', () => {
  it('logAudit schreibt Verantwortlichen und Art aus dem Kontext', async () => {
    await runWithCostBearer(MENSCH, () =>
      runInAiRun(
        5,
        () =>
          logAudit(pool, { username: 'alice', action: 'update', objectType: 'record', runId: 5 }),
        'bau-assistent'
      )
    );
    const [sql, params] = query.mock.calls[0]!;
    expect(sql).toContain('verantwortlich, ausfuehrend');
    expect((params as unknown[]).slice(-2)).toEqual(['alice', 'bau-assistent']);
    expect(nachweisLuecken()).toBe(0);
  });

  it('ohne Einstieg wird trotzdem geschrieben — und gezählt', async () => {
    await logAudit(pool, { username: 'system:retention', action: 'delete', objectType: 'record' });
    const [, params] = query.mock.calls[0]!;
    expect((params as unknown[]).slice(-2)).toEqual([null, null]);
    expect(nachweisLuecken()).toBe(1);
  });

  it('ein KI-Lauf hält den Verantwortlichen beim Start fest', async () => {
    await runWithCostBearer(MENSCH, () =>
      startAiRun({ appId: 1, username: 'alice', kind: 'builder', prompt: 'p', budget: 14 })
    );
    const [sql, params] = query.mock.calls[0]!;
    expect(sql).toContain('verantwortlich');
    expect((params as unknown[]).at(-1)).toBe('alice');
  });

  it('der Historien-Kontext bindet Namen als Wert, nie als SQL-Text', async () => {
    const name = "o'brien; DROP TABLE x --";
    await runWithCostBearer({ bearer: name, verantwortlich: name, ausfuehrend: 'mensch' }, () =>
      nachweisSetzen(pool, { username: name })
    );
    const [sql, params] = query.mock.calls[0]!;
    expect(sql).not.toContain('brien');
    expect(params).toEqual([JSON.stringify({ verantwortlich: name, ausfuehrend: 'mensch' }), name]);
    expect(autorSetzenSql('$3')).not.toContain('brien');
    const wert = runWithCostBearer({ bearer: name, verantwortlich: name }, () => autorWert(name));
    expect(JSON.parse(JSON.parse(wert).nachweis as string)).toEqual({
      verantwortlich: name,
      ausfuehrend: null,
    });
  });

  it('setzt den Lauf nur, wo er vorher schon galt (mitLauf)', async () => {
    await nachweisSetzen(pool, { username: 'u' });
    expect(query.mock.calls[0]![0]).not.toContain('morfira.run');
    await nachweisSetzen(pool, { mitLauf: true });
    expect(query.mock.calls[1]![0]).toContain('morfira.run');
  });
});
