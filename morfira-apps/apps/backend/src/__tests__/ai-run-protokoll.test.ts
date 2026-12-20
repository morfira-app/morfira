import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const query = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query, on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { startAiRun, finishAiRun, promptFingerprint, aiRunWriteFailures, resetAiRunWriteFailures } =
  await import('../services/ai/ai-runs.js');
const { agentBudget, MAX_ITERATIONS } = await import('../services/ai/agent-limits.js');

/**
 * ADR 0120 — the bracket around an AI run. Until then prompt, actions and result lay in three
 * logs that did not know each other.
 */
describe('startAiRun', () => {
  beforeEach(() => {
    query.mockReset();
    resetAiRunWriteFailures();
  });

  it('legt den Lauf an und gibt seine Kennung zurück', async () => {
    query.mockResolvedValue({ rows: [{ id: 42 }] });
    const id = await startAiRun({
      appId: 203,
      username: 'admin',
      kind: 'builder',
      prompt: 'baue mir eine Seite',
      budget: 14,
    });
    expect(id).toBe(42);
    const werte = query.mock.calls[0]?.[1] as unknown[];
    expect(werte).toContain(203);
    expect(werte).toContain('builder');
    expect(werte).toContain(14);
  });

  it('hält das Budget fest — ohne es ist `iterations` nicht deutbar (Befund B3)', async () => {
    query.mockResolvedValue({ rows: [{ id: 1 }] });
    await startAiRun({
      appId: null,
      username: 'a',
      kind: 'builder',
      prompt: 'x',
      budget: agentBudget(true),
    });
    expect(query.mock.calls[0]?.[0]).toContain('budget');
    expect(query.mock.calls[0]?.[1]).toContain(agentBudget(true));
  });

  it('kippt den Lauf nicht, wenn das Protokoll nicht schreiben kann', async () => {
    query.mockRejectedValue(new Error('DB weg'));
    const id = await startAiRun({
      appId: 1,
      username: 'a',
      kind: 'builder',
      prompt: 'x',
      budget: 8,
    });
    // A run without a log is better than no run — the error is counted, not thrown.
    expect(id).toBeNull();
    expect(aiRunWriteFailures()).toBe(1);
  });
});

describe('finishAiRun', () => {
  beforeEach(() => {
    query.mockReset();
    resetAiRunWriteFailures();
  });

  it('trägt Ergebnis, Verbrauch und Abbruchgrund nach', async () => {
    query.mockResolvedValue({ rows: [] });
    await finishAiRun(42, {
      iterations: 14,
      stopReason: 'max_iterations',
      toolCalls: [{ name: 'add_element', input: {} }],
      usage: { inputTokens: 209211, outputTokens: 1626 },
      durationMs: 90123,
      reply: 'abgebrochen',
    });
    const [sql, werte] = query.mock.calls[0] as [string, unknown[]];
    expect(sql).toContain('UPDATE app.ai_run');
    expect(werte).toContain('max_iterations');
    expect(werte).toContain(209211);
    expect(werte).toContain(90123);
  });

  it('ohne Kennung passiert nichts — kein Absturz, kein Schreibversuch', async () => {
    await finishAiRun(null, { durationMs: 5 });
    expect(query).not.toHaveBeenCalled();
  });
});

describe('promptFingerprint', () => {
  it('gleicher Prompt, gleicher Fingerabdruck', () => {
    expect(promptFingerprint('abc')).toBe(promptFingerprint('abc'));
  });

  it('eine geänderte Zeile ändert ihn — das ist der Zweck (L6)', () => {
    // That way it can later be told whether a run ran against the old or the new state.
    expect(promptFingerprint('abc')).not.toBe(promptFingerprint('abd'));
  });

  it('ist kurz genug für eine Tabellenspalte', () => {
    expect(promptFingerprint('x')).toHaveLength(16);
  });
});

/**
 * Spike V2: does the link hold? Checked against the source text, because the alternative would be a
 * full agent run against a real database — and because the rule applies to **all**
 * tools, including those someone adds later.
 */
describe('Die Aktionsspur ist zuordenbar (Spike V2)', () => {
  const lies = (rel: string) => readFileSync(fileURLToPath(new URL(rel, import.meta.url)), 'utf-8');

  it('das Audit-Log führt die Lauf-Kennung mit', () => {
    const audit = lies('../services/audit-service.ts');
    expect(audit).toContain('runId');
    expect(audit).toMatch(/INSERT INTO app\.audit_log[^`]*run_id/);
  });

  it('jeder Audit-Aufruf der Werkzeuge reicht sie durch', () => {
    const tools = lies('../services/ai/tools.ts');
    const audits = tools.match(/audit\(\{/g)?.length ?? 0;
    // Structure changes are logged by the DDL service itself (ADR 0229) — the run travels there in the
    // `actor`. Every agent trigger must carry it.
    const agentActors = tools.match(/via: 'agent'/g)?.length ?? 0;
    const actorsMitRun = tools.match(/via: 'agent', runId: ctx\.runId \?\? null/g)?.length ?? 0;
    const mitRun = tools.match(/runId: ctx\.runId \?\? null/g)?.length ?? 0;
    expect(audits).toBeGreaterThan(15);
    expect(agentActors).toBeGreaterThan(0);
    expect(actorsMitRun).toBe(agentActors);
    expect(mitRun).toBe(audits + agentActors);
  });

  it('der Lauf wird vor dem Agenten angelegt — sonst kennen die Werkzeuge ihn nicht', () => {
    const ops = lies('../routes/admin/ops.ts');
    const startPos = ops.indexOf('startAiRun(');
    // Since ADR 0180 the agent runs in the bracket of its run (`runInAiRun(runId, () => runAgent(…))`)
    // — so what is searched for is the call, no longer the `await` before it.
    const agentPos = ops.indexOf('runAgent(');
    expect(startPos).toBeGreaterThan(-1);
    expect(startPos).toBeLessThan(agentPos);
  });

  it('auch ein abgestürzter Lauf wird abgeschlossen', () => {
    const ops = lies('../routes/admin/ops.ts');
    // The interesting run is the one that fails — it must not be left incomplete.
    // A block of the AI quota carries its own reason (ADR 0181), everything else `error`.
    expect(ops).toMatch(
      /catch[\s\S]{0,200}finishAiRun\(runId, \{[\s\S]{0,200}stopReason: (isAiBudgetExhausted\(err\) \? 'budget_exhausted' : )?'error'/
    );
  });
});

describe('Das Budget kommt aus einer Hand', () => {
  it('agentBudget rechnet die Reparatur-Runden mit ein', () => {
    expect(agentBudget(false)).toBe(MAX_ITERATIONS);
    expect(agentBudget(true)).toBeGreaterThan(MAX_ITERATIONS);
  });
});
