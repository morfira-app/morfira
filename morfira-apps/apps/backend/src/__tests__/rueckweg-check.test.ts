import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * Guard for ADR 0519: the “return path for interventions” item in the operations check. Without a caretaker with
 * `wartung:act` it is dropped as long as there was never a sign of life; if a return path that ran falls silent,
 * it is always an open item; a failed restart in the last 24 h is a warning.
 */

let lage: { lage: string; at?: string; grund?: string };
let letzter: Record<string, unknown>;
let gebraucht: boolean;
let modul: boolean;

vi.mock('../services/betreuung/rueckweg.js', () => ({
  rueckwegLage: () => Promise.resolve(lage),
  auftragsErgebnis: () => Promise.resolve(letzter),
}));
vi.mock('../services/feature-flags.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/feature-flags.js')>()),
  isFeatureEnabled: () => Promise.resolve(modul),
}));
vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn(() => Promise.resolve({ rows: [{ gebraucht }] })), on: vi.fn() },
  queryReadOnly: vi.fn(),
}));

await import('../services/betriebs-check/pruefungen.js');
const { listBetriebsChecks } = await import('../services/betriebs-check/register.js');
const pruefe = () =>
  listBetriebsChecks()
    .find((c) => c.key === 'rueckweg')!
    .pruefe();

beforeEach(() => {
  lage = { lage: 'fehlt' };
  letzter = { kind: 'fehlt' };
  gebraucht = false;
  modul = true;
});

describe('Betriebs-Check „rueckweg“', () => {
  it('is left out while nobody may intervene and there never was a sign of life', async () => {
    expect(await pruefe()).toEqual({ status: 'ok', entfaellt: true });
    gebraucht = true;
    modul = false;
    expect((await pruefe()).entfaellt).toBe(true);
  });

  it('asks to set it up once a caretaker may intervene', async () => {
    gebraucht = true;
    expect(await pruefe()).toMatchObject({
      status: 'todo',
      grund: 'keineMeldung',
      tab: 'betreuung',
    });
  });

  it('always reports a return path that went silent', async () => {
    lage = { lage: 'gestoert', grund: 'letzte Erfolgsmeldung vor 1 h' };
    expect(await pruefe()).toMatchObject({ status: 'todo', grund: 'gestoert' });
  });

  it('is ok with a fresh sign of life, and warns about a failed restart of the last day', async () => {
    lage = { lage: 'ok', at: '2026-11-24T12:00:00Z' };
    expect(await pruefe()).toEqual({ status: 'ok', detail: '2026-11-24T12:00:00Z' });
    letzter = { kind: 'da', ok: false, at: new Date().toISOString(), detail: 'nicht gesund' };
    expect(await pruefe()).toMatchObject({
      status: 'warn',
      grund: 'auftragGescheitert',
      detail: 'nicht gesund',
    });
    letzter = { kind: 'da', ok: false, at: '2020-01-01T00:00:00Z', detail: 'alt' };
    expect((await pruefe()).status).toBe('ok');
  });
});
