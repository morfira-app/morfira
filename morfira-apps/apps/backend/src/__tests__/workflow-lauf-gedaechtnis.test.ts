import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * The memory of a workflow run (ADR 0414): the engine records
 * per step what it changed in the variables, stores the final state as a snapshot, and provides the
 * run as a data run — also for actions that it calls.
 */

const queryMock = vi.fn();
const runActionMock = vi.fn();

vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
vi.mock('../services/actions/engine.js', () => ({ runAction: runActionMock }));

const { startWorkflow } = await import('../services/workflows/engine.js');
const { aktuellerWorkflowLauf, laufSetzenSql } = await import('../services/records/daten-lauf.js');
const { protokollWert, variablenAbbild, variablenStand, variablenUnterschied } =
  await import('../services/workflows/lauf-gedaechtnis.js');

function primeConfig(config: unknown) {
  let stepId = 200;
  queryMock.mockReset();
  queryMock.mockImplementation(async (text: string) => {
    if (/SELECT config FROM app\.workflow/.test(text)) return { rows: [{ config }], rowCount: 1 };
    if (/INSERT INTO app\.workflow_run_step/.test(text))
      return { rows: [{ id: ++stepId }], rowCount: 1 };
    if (/INSERT INTO app\.workflow_run\b/.test(text)) return { rows: [{ id: 31 }], rowCount: 1 };
    return { rows: [], rowCount: 1 };
  });
}

/** The parameters of the UPDATEs on `workflow_run_step` (step end), in order. */
const schrittEnden = () =>
  queryMock.mock.calls
    .filter(([sql]) => /UPDATE app\.workflow_run_step SET status/.test(String(sql)))
    .map(([, p]) => p as unknown[]);

beforeEach(() => runActionMock.mockReset());

describe('Engine: Unterschied je Schritt und Endstand (W1/W2)', () => {
  it('schreibt den Unterschied der Variablen in die Protokollzeile des Schritts', async () => {
    primeConfig({
      steps: [
        { type: 'set_variable', key: 'kunde', value: 'Meier' },
        { type: 'set_variable', key: 'kunde', value: 'Huber' },
        { type: 'log', message: 'nichts geändert' },
      ],
    });
    const result = await startWorkflow(1, { startedBy: 'buero', initialVars: { start: 1 } });
    expect(result.status).toBe('success');

    const diffs = schrittEnden().map((p) => (p[4] === null ? null : JSON.parse(String(p[4]))));
    expect(diffs).toEqual([
      { neu: { kunde: 'Meier' } },
      { geaendert: { kunde: { vorher: 'Meier', nachher: 'Huber' } } },
      null,
    ]);
  });

  it('speichert den Endstand als Abbild — eine Datei ohne Inhalt', async () => {
    primeConfig({ steps: [{ type: 'log', message: 'x' }] });
    const datei = { base64: 'QUJDRA==', mimeType: 'application/pdf', filename: 'angebot.pdf' };
    await startWorkflow(1, { startedBy: 'buero', initialVars: { pdf: datei } });

    const ende = queryMock.mock.calls.find(([sql]) =>
      /UPDATE app\.workflow_run SET status = \$1, error = \$2, vars = \$4/.test(String(sql))
    );
    const vars = JSON.parse(String((ende![1] as unknown[])[3]));
    expect(vars).toEqual({
      pdf: { $datei: true, filename: 'angebot.pdf', mimeType: 'application/pdf', size: 4 },
    });
  });

  it('eine aufgerufene Aktion schreibt unter der Kennung des Laufs (W3)', async () => {
    let gesehen: number | undefined;
    let sql = '';
    runActionMock.mockImplementation(async () => {
      gesehen = aktuellerWorkflowLauf();
      sql = laufSetzenSql();
      return { runId: 9, status: 'success', vars: {}, events: [] };
    });
    primeConfig({ steps: [{ type: 'invoke_action', targetAppId: 2, actionId: 7 }] });
    await startWorkflow(1, { startedBy: 'buero' });
    expect(gesehen).toBe(31);
    expect(sql).toContain("set_config('morfira.workflow_run', '31', true)");
    expect(aktuellerWorkflowLauf()).toBeUndefined();
  });
});

describe('lauf-gedaechtnis (pur)', () => {
  it('kürzt lange Texte und Listen mit Kennzeichen', () => {
    expect(protokollWert('x'.repeat(3000))).toMatchObject({ $gekuerzt: 'text', laenge: 3000 });
    const liste = protokollWert(Array.from({ length: 60 }, (_, i) => i)) as {
      $gekuerzt: string;
      laenge: number;
      anfang: unknown[];
    };
    expect(liste.$gekuerzt).toBe('liste');
    expect(liste.laenge).toBe(60);
    expect(liste.anfang).toHaveLength(50);
  });

  it('ersetzt einen zu großen Wert durch sein Kennzeichen', () => {
    const gross = Array.from({ length: 40 }, () => 'y'.repeat(1900));
    expect(protokollWert(gross)).toMatchObject({ $gekuerzt: 'wert' });
  });

  it('das Abbild behält jeden Namen, auch über der Gesamtgrenze', () => {
    const vars: Record<string, unknown> = {};
    for (let i = 0; i < 60; i++) vars[`v${i}`] = Array.from({ length: 4 }, () => 'z'.repeat(1900));
    const abbild = variablenAbbild(vars);
    expect(Object.keys(abbild)).toHaveLength(60);
    expect(JSON.stringify(abbild).length).toBeLessThanOrEqual(256_000 + 5_000);
  });

  it('sieht neu, geändert und entfernt — und nichts, wenn nichts geschah', () => {
    const vars: Record<string, unknown> = { a: 1, b: { x: 1 }, c: 3 };
    const stand = variablenStand(vars);
    expect(variablenUnterschied(stand, vars)).toBeNull();
    vars['b'] = { x: 2 };
    vars['d'] = 'neu';
    delete vars['c'];
    expect(variablenUnterschied(stand, vars)).toEqual({
      neu: { d: 'neu' },
      geaendert: { b: { vorher: { x: 1 }, nachher: { x: 2 } } },
      entfernt: ['c'],
    });
  });
});
