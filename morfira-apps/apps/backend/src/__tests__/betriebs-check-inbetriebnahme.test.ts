import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * **Commissioning as a row in the operations check** (ADR 0461): under
 * “Betrieb › Zustand” (operations › health) it is a tab only as long as it is open — afterwards this is where it says that it is
 * done. When open, “Beheben” (fix) leads into the tab; the traffic light does not additionally trip (the
 * open steps are rated by the checks they refer to).
 */

const getSetupStatus = vi.fn();
vi.mock('../services/setup-status.js', () => ({ getSetupStatus }));

const { listBetriebsChecks, ampelVon } = await import('../services/betriebs-check/register.js');
await import('../services/betriebs-check/inbetriebnahme.js');

const pruefung = () => listBetriebsChecks().find((c) => c.key === 'inbetriebnahme')!;
const schritte = (offen: number, gesamt = 8) =>
  Array.from({ length: gesamt }, (_, i) => ({ key: `s${i}`, status: i < offen ? 'todo' : 'ok' }));

beforeEach(() => getSetupStatus.mockReset());

describe('Prüfung „inbetriebnahme“', () => {
  it('ist registriert — als Hinweis unter „Laufender Betrieb“', () => {
    expect(pruefung()).toMatchObject({ thema: 'betrieb', schwere: 'info' });
  });

  it('erledigt: in Ordnung, mit der Zahl der Schritte, ohne Sprung', async () => {
    getSetupStatus.mockResolvedValue({ steps: schritte(0), openCount: 0, complete: true });
    const befund = await pruefung().pruefe();
    expect(befund).toEqual({ status: 'ok', detail: '8/8' });
  });

  it('offen: Hinweis mit „Beheben“ in den Reiter der Inbetriebnahme — die Ampel bleibt, wie sie ist', async () => {
    getSetupStatus.mockResolvedValue({ steps: schritte(3), openCount: 3, complete: false });
    const befund = await pruefung().pruefe();
    expect(befund).toEqual({
      status: 'warn',
      grund: 'offen',
      detail: '5/8',
      href: '/admin-global/operations',
      tab: 'setup',
    });
    expect(
      ampelVon([{ key: 'inbetriebnahme', thema: 'betrieb', schwere: 'info', ...befund }])
    ).toBe('gruen');
  });

  it('der Index lädt die Prüfung, und `setup-status.ts` liest den Index nicht (kein Import-Kreis)', () => {
    const SRC = resolve(import.meta.dirname, '..');
    const index = readFileSync(join(SRC, 'services/betriebs-check/index.ts'), 'utf8');
    expect(index).toContain("import './inbetriebnahme.js';");
    const setup = readFileSync(join(SRC, 'services/setup-status.ts'), 'utf8');
    expect(setup).not.toMatch(/from '\.\/betriebs-check\/index\.js'/);
  });
});
