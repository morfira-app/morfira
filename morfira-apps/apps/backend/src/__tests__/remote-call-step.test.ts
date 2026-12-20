import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { ContextTree } from '@morfira/types';

vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

await import('../services/actions/steps-remote.js'); // registers `remote_call`
const { getStepHandler } = await import('../services/actions/registry.js');

const { response } = await import('./helpers/http-response.js');
const fetchMock = vi.fn();
vi.stubGlobal('fetch', fetchMock);

// The call reads the response as a stream with a limit (ADR 0170) — hence a real stream response.
function jsonResponse(body: unknown, status = 200) {
  return response({ status, body: JSON.stringify(body) });
}

const clientQuery = vi.fn();
/** Route the def lookup vs. the grant lookup by SQL. */
function primeDb(opts: {
  serviceUrl?: string;
  grants?: string[];
  defFound?: boolean;
  secretRef?: string | null;
}) {
  clientQuery.mockImplementation(async (sql: string) => {
    if (sql.includes('skill_remote_step')) {
      return opts.defFound === false
        ? { rows: [], rowCount: 0 }
        : {
            rows: [
              {
                service_url: opts.serviceUrl ?? 'http://203.0.113.5:8080/',
                secret_ref: opts.secretRef ?? null,
                skill_id: 1,
              },
            ],
            rowCount: 1,
          };
    }
    if (sql.includes('skill_grant')) {
      return { rows: (opts.grants ?? []).map((capability) => ({ capability })), rowCount: 1 };
    }
    return { rows: [], rowCount: 0 };
  });
}

function makeCtx(over: { dryRun?: boolean; rows?: unknown } = {}) {
  const vars: Record<string, unknown> = { rows: over.rows ?? [{ a: 1 }] };
  return {
    context: { app: { APP_ID: 1 }, params: {}, vars } as unknown as ContextTree,
    vars,
    isAdmin: false,
    dryRun: over.dryRun ?? false,
    signal: new AbortController().signal,
    client: { query: clientQuery },
    events: [],
    notifications: [],
    artifacts: [],
    invokeStack: [1],
  };
}

const STEP = {
  type: 'remote_call',
  step: 'demo',
  sourceKey: 'rows',
  resultKey: 'out',
  onError: 'abort',
};

beforeEach(() => {
  clientQuery.mockReset();
  fetchMock.mockReset();
});

describe('remote_call step (Stufe C / AL6)', () => {
  it('calls the granted plugin service and returns its output', async () => {
    primeDb({ serviceUrl: 'http://203.0.113.5:8080/', grants: ['net:plugin:203.0.113.5'] });
    fetchMock.mockResolvedValueOnce(jsonResponse({ output: [{ a: 1, ok: true }] }));

    const result = await getStepHandler('remote_call')!(STEP as never, makeCtx() as never);

    expect(result.output).toEqual([{ a: 1, ok: true }]);
    const [url, init] = fetchMock.mock.calls[0]!;
    expect(url).toBe('http://203.0.113.5:8080/');
    expect(JSON.parse((init as { body: string }).body)).toMatchObject({
      step: 'demo',
      input: [{ a: 1 }],
    });
  });

  it('fails when the owning skill lacks a matching net:plugin grant (no bypass)', async () => {
    primeDb({ serviceUrl: 'http://203.0.113.5:8080/', grants: ['net:plugin:other.example.com'] });
    await expect(getStepHandler('remote_call')!(STEP as never, makeCtx() as never)).rejects.toThrow(
      /net:plugin/
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('fails when the remote step is unknown or its skill is inactive', async () => {
    primeDb({ defFound: false });
    await expect(getStepHandler('remote_call')!(STEP as never, makeCtx() as never)).rejects.toThrow(
      /not found|not active/
    );
  });

  it('blocks a link-local/metadata service host even if granted (SSRF guard)', async () => {
    primeDb({ serviceUrl: 'http://169.254.169.254/', grants: ['net:plugin:169.254.169.254'] });
    await expect(getStepHandler('remote_call')!(STEP as never, makeCtx() as never)).rejects.toThrow(
      /link-local|metadata/
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('maps a plugin error response and a non-200 to a clean step error', async () => {
    primeDb({ grants: ['net:plugin:203.0.113.5'] });
    fetchMock.mockResolvedValueOnce(jsonResponse({ error: 'boom' }));
    await expect(getStepHandler('remote_call')!(STEP as never, makeCtx() as never)).rejects.toThrow(
      /boom/
    );

    primeDb({ grants: ['net:plugin:203.0.113.5'] });
    fetchMock.mockResolvedValueOnce(jsonResponse({}, 502));
    await expect(getStepHandler('remote_call')!(STEP as never, makeCtx() as never)).rejects.toThrow(
      /HTTP 502/
    );
  });

  it('does not call the service in a dry run', async () => {
    const result = await getStepHandler('remote_call')!(
      STEP as never,
      makeCtx({ dryRun: true }) as never
    );
    expect(result.output).toMatchObject({ would: 'remote_call' });
    expect(clientQuery).not.toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
