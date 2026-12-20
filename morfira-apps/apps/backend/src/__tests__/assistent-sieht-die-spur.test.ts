import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * Guard for ADR 0146 — the assistant sees what the admin sees.
 *
 * The diagnostic core (ADR 0083/0084) made it reliable for **server** errors; the page in the
 * browser stayed outside. Nothing traveled along from inspection mode: no values, no rows,
 * no errors, no events. “Bei mir kommt ein gelber Kasten” (I get a yellow box) it could not grasp.
 *
 * What is checked are the three promises on which this hangs: the bundle arrives (and is capped
 * **if** it is too large — visibly, not silently), the tools are there and reading, and the
 * prompt says what to do with the bundle.
 */

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  queryReadOnly: vi.fn().mockResolvedValue({ rows: [] }),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { kappeDiagnose } = await import('../routes/admin/ops.js');
const { DIAGNOSTIC_TOOLS } = await import('../services/ai/tools-diagnostics.js');
const { AGENT_TOOLS } = await import('../services/ai/tools.js');
const { SYSTEM_PROMPT } = await import('../services/ai/system-prompt.js');

beforeEach(() => {
  queryMock.mockReset();
  queryMock.mockResolvedValue({ rows: [], rowCount: 0 });
});

describe('das Bündel reist mit — gekappt, aber nicht still', () => {
  it('lässt ein normales Bündel unangetastet', () => {
    expect(kappeDiagnose('kurz')).toBe('kurz');
  });

  it('kappt ein zu großes und **sagt es**', () => {
    const gekappt = kappeDiagnose('x'.repeat(50_000));
    expect(gekappt.length).toBeLessThan(50_000);
    expect(gekappt).toContain('truncated: true');
  });

  it('behält den **jüngsten** Teil der Spur nicht — sondern den Anfang des Bündels', () => {
    // Deliberately so: the bundle begins with hints and the element table; the trace follows
    // and is itself already capped to the last entries (ADR 0142).
    expect(kappeDiagnose('ANFANG' + 'x'.repeat(50_000), 100).startsWith('ANFANG')).toBe(true);
  });
});

describe('die Diagnose-Werkzeuge', () => {
  const namen = DIAGNOSTIC_TOOLS.map((t) => t.definition.name);

  it('sind vollständig registriert', () => {
    expect(namen.sort()).toEqual([
      'get_ai_run',
      'get_request_trace',
      'list_ai_runs',
      'list_diagnostic_errors',
      'test_data_source',
    ]);
    for (const name of namen) {
      expect(AGENT_TOOLS.map((t) => t.definition.name)).toContain(name);
    }
  });

  it('weist eine Kennung ab, die keine ist — bevor sie gesucht wird', async () => {
    const werkzeug = DIAGNOSTIC_TOOLS.find((t) => t.definition.name === 'get_request_trace')!;
    await expect(
      werkzeug.handler({ requestId: 'kaputt id!' }, { appId: 1, username: 'admin' })
    ).rejects.toThrow(/shape/);
    expect(queryMock).not.toHaveBeenCalled();
  });

  it('sagt es, wenn zu einer Kennung nichts vorliegt — statt eine Erklärung erfinden zu lassen', async () => {
    const werkzeug = DIAGNOSTIC_TOOLS.find((t) => t.definition.name === 'get_request_trace')!;
    const antwort = JSON.parse(
      await werkzeug.handler({ requestId: 'req-1' }, { appId: 1, username: 'admin' })
    ) as { note?: string };
    expect(antwort.note).toContain('No records');
  });

  it('deckelt jede Liste', async () => {
    const werkzeug = DIAGNOSTIC_TOOLS.find((t) => t.definition.name === 'list_ai_runs')!;
    await werkzeug.handler({ limit: 9999 }, { appId: 1, username: 'admin' });
    expect((queryMock.mock.calls[0]?.[1] as unknown[])[3]).toBe(100);
  });

  it('list_ai_runs: nur eigene Läufe, und in einer neuen App auch der Lauf, der sie anlegte', async () => {
    // Demo findings L2/A1: the plan was in the founding run, which ran under the originating app — in the
    // new app the assistant did not find it, with Sonnet as with Opus.
    const werkzeug = DIAGNOSTIC_TOOLS.find((t) => t.definition.name === 'list_ai_runs')!;
    await werkzeug.handler({}, { appId: 459, username: 'erika' });
    const [sql, params] = queryMock.mock.calls.at(-1) as [string, unknown[]];
    expect(sql).toContain("object_type = 'application'");
    expect(sql).toContain("action = 'create'");
    expect(sql).toContain('username = $5');
    expect(params[0]).toBe(459);
    expect(params[4]).toBe('erika');
  });

  it('list_ai_runs: ohne den laufenden Lauf, der Gründungslauf gekennzeichnet', async () => {
    // Demo run 909: the own, still running run was at the top, without an answer — the assistant read it
    // instead of the founding run 908, and the task including sample data was missing in all further stages.
    const werkzeug = DIAGNOSTIC_TOOLS.find((t) => t.definition.name === 'list_ai_runs')!;
    await werkzeug.handler({}, { appId: 476, username: 'erika', runId: 909 });
    const [sql, params] = queryMock.mock.calls.at(-1) as [string, unknown[]];
    expect(sql).toMatch(/AND \(\$6::int IS NULL OR id <> \$6\)/);
    expect(sql).toContain('AS created_this_app');
    expect(params[5]).toBe(909);
    expect(werkzeug.definition.description).toContain('created_this_app');
  });

  it('verlangt für den Probelauf eine Quelle statt still nichts zu tun', async () => {
    const werkzeug = DIAGNOSTIC_TOOLS.find((t) => t.definition.name === 'test_data_source')!;
    await expect(werkzeug.handler({}, { appId: 1, username: 'admin' })).rejects.toThrow(
      /dataSource/
    );
  });

  it('hält die App-Bindung eines gesperrten Laufs ein (ADR 0129)', async () => {
    const werkzeug = DIAGNOSTIC_TOOLS.find((t) => t.definition.name === 'test_data_source')!;
    await expect(
      werkzeug.handler(
        { dataSource: { type: 'sql', query: 'SELECT 1' }, appId: 99 },
        { appId: 1, username: 'admin', lockedAppId: 1 }
      )
    ).rejects.toThrow(/locked to app 1/);
  });

  it('beschreibt sich als lesend — kein Werkzeug hier schreibt', () => {
    for (const t of DIAGNOSTIC_TOOLS) {
      expect((t.definition.description ?? '').toLowerCase()).toMatch(/read-only|nothing is saved/);
    }
  });
});

describe('der System-Prompt weist auf das Bündel hin', () => {
  it('sagt, dass es zuerst gelesen wird und keine Datenzeilen trägt', () => {
    expect(SYSTEM_PROMPT).toContain('RUNTIME DIAGNOSTICS BUNDLE');
    expect(SYSTEM_PROMPT).toContain('no data rows');
    expect(SYSTEM_PROMPT).toContain('get_request_trace');
  });
});
