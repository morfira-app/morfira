import { describe, it, expect, vi, beforeEach } from 'vitest';
import { createHash } from 'node:crypto';

const poolQuery = vi.fn();
const poolConnect = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: {
    query: (...a: unknown[]) => poolQuery(...a),
    connect: () => poolConnect(),
    on: vi.fn(),
  },
  // The import creates the structure as owner (ADR 0210/0212): the app's schema, collection tables.
  ddlPool: {
    query: vi.fn(async () => ({ rows: [], rowCount: 0 })),
    connect: vi.fn(async () => ({
      query: vi.fn(async () => ({ rows: [], rowCount: 0 })),
      release: vi.fn(),
    })),
    on: vi.fn(),
  },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { importApp } = await import('../services/app-transfer.js');

/**
 * The import creates the stored calculation rules (ADR 0068). The test runs the **real** path, not
 * just the schema: the first version computed the code hash in SQL (`encode(sha256($4::bytea), …)`)
 * and thereby used the same parameter once as text and once as bytea — Postgres rejected that with
 * “inconsistent types deduced for parameter $4”. The suite was green because no test ever called
 * this path.
 */

interface Aufruf {
  sql: string;
  values: unknown[];
}

/** `importApp` fetches the transaction client itself — the mock hands it over via `pool.connect`. */
function client(protokoll: Aufruf[]) {
  return {
    release: vi.fn(),
    query: vi.fn((sql: string, values: unknown[] = []) => {
      protokoll.push({ sql, values });
      if (sql.includes('INSERT INTO app.application') && sql.includes('RETURNING id')) {
        return Promise.resolve({ rows: [{ id: 1 }], rowCount: 1 });
      }
      return Promise.resolve({ rows: [], rowCount: 0 });
    }),
  };
}

const bundle = {
  morfiraExport: 1 as const,
  application: { slug: 'demo', name: 'Demo' },
  pages: [],
  jsFunctions: [
    {
      name: 'council_config',
      description: 'Baut die Council-Config',
      code: 'function transform(i){ return i }',
      inputExample: { a: 1 },
      timeoutMs: 1500,
      isActive: true,
    },
  ],
};

beforeEach(() => poolQuery.mockReset());

describe('importApp — Rechenvorschriften', () => {
  it('legt die Funktion an und übergibt den Hash als eigenen Parameter', async () => {
    const protokoll: Aufruf[] = [];
    poolConnect.mockResolvedValue(client(protokoll));
    await importApp(bundle as never, { username: 'admin' });

    const insert = protokoll.find((a) => a.sql.includes('application_js_function'));
    expect(insert).toBeDefined();
    const [, name, beschreibung, code, hash, beispiel, timeout, aktiv, nutzer] = insert!.values;
    expect(name).toBe('council_config');
    expect(beschreibung).toBe('Baut die Council-Config');
    expect(code).toBe('function transform(i){ return i }');
    // The same hash as when saving via the UI — and a parameter of its own, not a second use of
    // `code`.
    expect(hash).toBe(
      createHash('sha256')
        .update(code as string, 'utf8')
        .digest('hex')
    );
    expect(JSON.parse(beispiel as string)).toEqual({ a: 1 });
    expect(timeout).toBe(1500);
    // An uploaded bundle brings code along — it arrives deactivated (ADR 0174); only the factory
    // source takes over `isActive` (guard: import-inaktiv.test.ts).
    expect(aktiv).toBe(false);
    expect(nutzer).toBe('admin');
  });

  it('legt die Funktionen vor den Seiten an — eine Aktion soll sie vorfinden', async () => {
    const protokoll: Aufruf[] = [];
    poolConnect.mockResolvedValue(client(protokoll));
    await importApp(bundle as never, { username: 'admin' });
    const fn = protokoll.findIndex((a) => a.sql.includes('application_js_function'));
    const seite = protokoll.findIndex((a) => a.sql.includes('application_page'));
    if (seite >= 0) expect(fn).toBeLessThan(seite);
    expect(fn).toBeGreaterThanOrEqual(0);
  });

  it('kommt ohne das Feld aus — alte Bündel importieren unverändert', async () => {
    const protokoll: Aufruf[] = [];
    const ohne = { ...bundle } as Record<string, unknown>;
    delete ohne['jsFunctions'];
    poolConnect.mockResolvedValue(client(protokoll));
    await importApp(ohne as never, { username: 'admin' });
    expect(protokoll.some((a) => a.sql.includes('application_js_function'))).toBe(false);
  });
});
