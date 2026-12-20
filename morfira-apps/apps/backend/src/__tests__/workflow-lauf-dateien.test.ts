import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * Files of a waiting run are stored as a reference in the saved state (ADR 0415): on pausing, the
 * envelope moves into the run storage, on resuming it becomes the envelope again — the steps after
 * it see the same shape as before.
 */

const dateien = new Map<string, { run: number; filename: string; mime: string; bytes: Buffer }>();
let resumeState: unknown = null;

const queryMock = vi.fn(async (sql: string, params: unknown[] = []) => {
  if (/SELECT config FROM app\.workflow/.test(sql)) {
    return {
      rows: [
        {
          config: {
            steps: [{ type: 'approval', message: 'ok?' }],
          },
        },
      ],
      rowCount: 1,
    };
  }
  if (/INSERT INTO app\.workflow_run_step/.test(sql)) return { rows: [{ id: 1 }], rowCount: 1 };
  if (/INSERT INTO app\.workflow_run\b/.test(sql)) return { rows: [{ id: 5 }], rowCount: 1 };
  if (/INSERT INTO app\.workflow_run_file/.test(sql)) {
    const id = `f-${dateien.size + 1}`;
    dateien.set(id, {
      run: params[0] as number,
      filename: params[1] as string,
      mime: params[2] as string,
      bytes: params[4] as Buffer,
    });
    return { rows: [{ id }], rowCount: 1 };
  }
  if (/SET status = 'waiting', resume_state = \$1/.test(sql)) {
    resumeState = JSON.parse(String(params[0]));
    return { rows: [], rowCount: 1 };
  }
  if (
    /SELECT workflow_id, status, resume_state, started_by(, verantwortlich)? FROM app\.workflow_run/.test(
      sql
    )
  ) {
    return {
      rows: [{ workflow_id: 1, status: 'waiting', resume_state: resumeState, started_by: 'buero' }],
      rowCount: 1,
    };
  }
  if (/SELECT id::text AS id, filename, mime_type, bytes FROM app\.workflow_run_file/.test(sql)) {
    const ids = params[1] as string[];
    return {
      rows: ids
        .filter((i) => dateien.get(i)?.run === params[0])
        .map((id) => ({
          id,
          filename: dateien.get(id)!.filename,
          mime_type: dateien.get(id)!.mime,
          bytes: dateien.get(id)!.bytes,
        })),
      rowCount: 1,
    };
  }
  return { rows: [], rowCount: 1 };
});

vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { startWorkflow, resumeWorkflowRun } = await import('../services/workflows/engine.js');

beforeEach(() => {
  dateien.clear();
  resumeState = null;
});

describe('Lauf-Ablage am Wartepunkt', () => {
  it('lagert die Datei aus und liest sie beim Fortsetzen wieder als Hülle ein', async () => {
    const pdf = { base64: 'JVBERi0x', mimeType: 'application/pdf', filename: 'angebot.pdf' };
    const start = await startWorkflow(1, { startedBy: 'buero', initialVars: { pdf } });
    expect(start.status).toBe('waiting');

    // What is stored is a reference, not content.
    const gespeichert = (resumeState as { vars: Record<string, unknown> }).vars['pdf'];
    expect(gespeichert).toEqual({
      fileRef: 'f-1',
      filename: 'angebot.pdf',
      mimeType: 'application/pdf',
      size: 6,
    });
    expect(JSON.stringify(resumeState)).not.toContain('JVBERi0x');
    expect(dateien.get('f-1')?.bytes.toString('base64')).toBe('JVBERi0x');

    const weiter = await resumeWorkflowRun(5, 'approved', 'chefin');
    expect(weiter.status).toBe('success');
    expect(weiter.vars['pdf']).toMatchObject({ base64: 'JVBERi0x', filename: 'angebot.pdf' });
  });

  it('ein Verweis auf die Datei eines anderen Laufs bleibt ein Verweis', async () => {
    dateien.set('f-fremd', {
      run: 99,
      filename: 'x.pdf',
      mime: 'application/pdf',
      bytes: Buffer.from('X'),
    });
    resumeState = {
      stack: [],
      visited: [],
      index: 0,
      pausedNodeId: 'n1',
      pausedNodeType: 'approval',
      vars: {
        pdf: { fileRef: 'f-fremd', filename: 'x.pdf', mimeType: 'application/pdf', size: 1 },
      },
    };
    queryMock.mockImplementationOnce(async () => ({
      rows: [{ workflow_id: 1, status: 'waiting', resume_state: resumeState, started_by: 'b' }],
      rowCount: 1,
    }));
    const { dateienEinlesen } = await import('../services/workflows/lauf-dateien.js');
    const vars = await dateienEinlesen(5, {
      pdf: { fileRef: 'f-fremd', filename: 'x', mimeType: 'y', size: 1 },
    });
    expect(vars['pdf']).not.toHaveProperty('base64');
  });
});
