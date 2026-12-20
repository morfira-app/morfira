import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

/**
 * Guard for ADR 0420 part 2: Whoever answers for it when no human
 * is signed in must be named **beforehand** — on the MCP access, on the workflow, on the action, in
 * operations. Three places where this can be forgotten:
 *
 *  1. a new save path for workflows or actions without `verantwortlich`,
 *  2. an MCP access that becomes active without a responsible person,
 *  3. a schedule job that does not run in the name of operations.
 */

const settings = new Map<string, string>();
const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
vi.mock('../services/instance-settings.js', async (orig) => ({
  ...(await orig<typeof import('../services/instance-settings.js')>()),
  getInstanceSetting: vi.fn(async (key: string) => settings.get(key) ?? null),
  betreiber: vi.fn(async () => settings.get('ops.betreiber') ?? null),
}));

const { updateMcpClient } = await import('../services/mcp-clients.js');
const { createDailyScheduler } = await import('../services/scheduling/daily-scheduler.js');
const { aktuellerNachweis, currentCostBearer } = await import('../services/ai/cost-bearer.js');

const SRC = join(import.meta.dirname, '..');

function quellen(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) return name === '__tests__' ? [] : quellen(p);
    return p.endsWith('.ts') ? [p] : [];
  });
}

afterEach(() => {
  settings.clear();
  queryMock.mockReset();
  vi.useRealTimers();
});

describe('Speicherwege für Workflows und Aktionen (E8)', () => {
  it('jedes Anlegen nennt den Verantwortlichen', () => {
    const ohne: string[] = [];
    let gefunden = 0;
    for (const datei of quellen(SRC)) {
      const text = readFileSync(datei, 'utf8');
      for (const m of text.matchAll(
        /INSERT INTO app\.(workflow|application_action) \(([^)]*)\)/g
      )) {
        gefunden += 1;
        if (!/\bverantwortlich\b/.test(m[2]!)) ohne.push(`${relative(SRC, datei)}: ${m[1]}`);
      }
    }
    // Without this assertion the check would stay empty and thus be green for no reason. (Six, since
    // the bundle import creates actions in one place — `schreibeAktion`, ADR 0456.)
    expect(gefunden).toBeGreaterThanOrEqual(6);
    expect(ohne, `Anlegen ohne verantwortlich (ADR 0420, E8): ${ohne.join(', ')}`).toEqual([]);
  });
});

describe('MCP-Zugang (E7)', () => {
  it('wird ohne Verantwortlichen nicht aktiv — auch nicht ein Bestandszugang', async () => {
    queryMock.mockResolvedValue({
      rows: [
        { id: 4, name: 'alt', scopes: [], app_ids: [], is_active: false, verantwortlich: null },
      ],
      rowCount: 1,
    });
    await expect(updateMcpClient(4, { isActive: true })).rejects.toThrow(/responsible person/);
    // Whoever names them as well may switch it on.
    await expect(
      updateMcpClient(4, { isActive: true, verantwortlich: 'chefin' })
    ).resolves.toBeTruthy();
  });
});

describe('Zeitplan-Jobs (Betreiber)', () => {
  it('der Tages-Scheduler führt seinen Job im Namen des Betriebs aus', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 10, 8, 2, 0, 30));
    settings.set('test.runHour', '2');
    settings.set('ops.betreiber', 'betrieb');
    let gesehen: unknown = null;
    const s = createDailyScheduler({
      hourSettingKey: 'test.runHour',
      defaultHour: 2,
      isEnabled: async () => true,
      run: async () => {
        gesehen = { ...aktuellerNachweis(), bearer: currentCostBearer()?.bearer };
      },
      label: 'Test',
      job: 'test',
    });
    s.init();
    await vi.advanceTimersByTimeAsync(60_000);
    s.stop();
    expect(gesehen).toEqual({
      verantwortlich: 'betrieb',
      ausfuehrend: 'system',
      bearer: 'system:test',
    });
  });
});
