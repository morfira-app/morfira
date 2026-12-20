import { describe, it, expect, vi, beforeEach } from 'vitest';

const query = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: (...a: unknown[]) => query(...a), connect: vi.fn(), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const runJsTransform = vi.fn();
vi.mock('../services/skills/sandbox/js-runner.js', () => ({
  runJsTransform: (...a: unknown[]) => runJsTransform(...a),
}));

await import('../services/actions/engine.js'); // registers all handlers (side effect)
const { getStepHandler } = await import('../services/actions/registry.js');

/**
 * **The step contract is `{ output }`.** The engine puts exactly this field into `vars` under the
 * `resultKey` (`vars[resultKey] = result.output`). A handler that instead returns under the
 * resultKey itself writes nothing: `${vars.<key>.value}` stays in the next step as a literal, and
 * the error only shows up where the value is needed — with `http_request` as “not a valid
 * dictionary” from the remote end.
 *
 * That is exactly how `js_transform` behaved. It only came to light when the step could run at all
 * for the first time after the union fix (ADR note in CLAUDE.md, rule 15a).
 */

const kontext = () =>
  ({
    context: {
      sys: {},
      user: {},
      app: { APP_ID: 1 },
      page: { elements: {} },
      params: {},
      flow: {},
      vars: {},
    },
    appId: 1,
    isAdmin: false,
    vars: {},
    // The step reads the stored function through the action's transaction client.
    client: { query },
  }) as never;

beforeEach(() => {
  query.mockReset();
  runJsTransform.mockReset();
  query.mockResolvedValue({
    rows: [{ code: 'function transform(i){return i}', code_hash: 'abc', timeout_ms: 1000 }],
  });
  runJsTransform.mockResolvedValue({ ok: true, value: '{"members":[]}', durationMs: 3 });
});

describe('js_transform — der Step-Contract', () => {
  it('gibt sein Ergebnis unter `output` zurück, nicht unter dem resultKey', async () => {
    const handler = getStepHandler('js_transform');
    expect(handler).toBeDefined();
    const ergebnis = (await handler!(
      { type: 'js_transform', fn: 'f', input: '{}', resultKey: 'cfg' } as never,
      kontext()
    )) as { output?: { ok: boolean; value: unknown }; cfg?: unknown };

    expect(ergebnis.output).toBeDefined();
    expect(ergebnis.cfg).toBeUndefined();
    expect(ergebnis.output).toMatchObject({ ok: true, value: '{"members":[]}' });
  });

  it('reicht den Rückgabewert der Sandbox unverändert durch — auch als JSON-Text', async () => {
    runJsTransform.mockResolvedValue({ ok: true, value: '{"a":1}', durationMs: 1 });
    const handler = getStepHandler('js_transform');
    const ergebnis = (await handler!(
      { type: 'js_transform', fn: 'f', input: '{}', resultKey: 'x' } as never,
      kontext()
    )) as { output: { value: unknown } };
    // The value must arrive as text so that `{"$fromJson": "${vars.x.value}"}` ihn parsen kann.
    expect(ergebnis.output.value).toBe('{"a":1}');
  });

  it('kippt den Lauf bei einem Sandbox-Fehler (Voreinstellung)', async () => {
    runJsTransform.mockResolvedValue({ ok: false, error: 'boom', durationMs: 1 });
    const handler = getStepHandler('js_transform');
    await expect(
      handler!({ type: 'js_transform', fn: 'f', input: '{}', resultKey: 'x' } as never, kontext())
    ).rejects.toThrow(/boom/);
  });
});

describe('js_transform — ein Datensatz als Eingabe (ADR 0620)', () => {
  it('ein Platzhalter allein reicht den Datensatz hinein, nicht den Text „[object Object]“', async () => {
    const ctx = kontext() as unknown as {
      context: { vars: Record<string, unknown> };
      vars: Record<string, unknown>;
    };
    ctx.context.vars = { zeile: { name: 'Anna', posten: [1, 2] } };
    await getStepHandler('js_transform')!(
      { type: 'js_transform', fn: 'f', input: '${vars.zeile}', resultKey: 'cfg' } as never,
      ctx as never
    );
    const eingaben = runJsTransform.mock.calls[0]!.flat();
    expect(JSON.stringify(eingaben)).toContain('"posten":[1,2]');
    expect(JSON.stringify(eingaben)).not.toContain('[object Object]');
  });
});
