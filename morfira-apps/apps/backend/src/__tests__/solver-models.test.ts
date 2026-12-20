import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { hashStructure, upsertSolverModel, validateStructure } =
  await import('../services/solver/index.js');

/**
 * Contract of the stored optimization models (ADR 0147).
 *
 * The core is not storing, but **what must not be stored**: a structure
 * with references into the void. It would otherwise only surface in the engine — and there nobody knows
 * which row produced it. Plus the hash that makes a run attributable later.
 */

const GUELTIG = {
  parameters: [
    { key: 'items', kind: 'rows', fields: { id: 'text', cost: 'number', benefit: 'number' } },
    { key: 'budget', kind: 'number' },
  ],
  variables: [{ key: 'take', kind: 'binary', over: ['items'] }],
  constraints: [
    {
      name: 'within_budget',
      form: 'sum_at_most',
      terms: [{ variable: 'take', weight: 'cost' }],
      groupBy: [],
      limit: 'budget',
    },
  ],
  objective: { direction: 'max', terms: [{ variable: 'take', weight: 'benefit' }] },
};

beforeEach(() => {
  queryMock.mockReset().mockResolvedValue({ rows: [{ id: 1 }], rowCount: 1 });
});

describe('hashStructure', () => {
  it('is a full sha-256 hex digest', () => {
    const s = validateStructure(GUELTIG).structure!;
    expect(hashStructure(s)).toMatch(/^[0-9a-f]{64}$/);
  });

  it('ignores key order — otherwise it would prove nothing', () => {
    // Two identical models, just written with a different key order. Without
    // canonicalization they would have different hashes, and the hash could no longer prove
    // WHICH version produced a result.
    const a = validateStructure(GUELTIG).structure!;
    const b = validateStructure(
      JSON.parse(
        JSON.stringify({
          objective: GUELTIG.objective,
          variables: GUELTIG.variables,
          constraints: GUELTIG.constraints,
          parameters: GUELTIG.parameters,
        })
      )
    ).structure!;
    expect(hashStructure(a)).toBe(hashStructure(b));
  });

  it('changes when the structure changes', () => {
    const a = validateStructure(GUELTIG).structure!;
    const b = validateStructure({
      ...GUELTIG,
      objective: { direction: 'min', terms: GUELTIG.objective.terms },
    }).structure!;
    expect(hashStructure(a)).not.toBe(hashStructure(b));
  });
});

describe('validateStructure', () => {
  it('accepts a consistent model', () => {
    expect(validateStructure(GUELTIG).ok).toBe(true);
  });

  it('reports a shape error as invalid_shape, not as a cross-reference finding', () => {
    const result = validateStructure({ variables: [], objective: {} });
    expect(result.ok).toBe(false);
    expect(result.issues.every((i) => i.code === 'invalid_shape')).toBe(true);
  });

  it('reports a dangling reference with its path', () => {
    const result = validateStructure({
      ...GUELTIG,
      objective: { direction: 'max', terms: [{ variable: 'ghost' }] },
    });
    expect(result.ok).toBe(false);
    expect(result.issues.some((i) => i.code === 'unknown_variable')).toBe(true);
    expect(result.issues[0]!.path).toContain('objective.terms[0]');
  });
});

describe('upsertSolverModel', () => {
  const save = (structure: unknown) =>
    upsertSolverModel(
      1,
      {
        name: 'auswahl',
        label: 'Auswahl',
        structure: structure as never,
        engineDefault: 'greedy',
        timeBudgetMs: 10_000,
        seed: 42,
        isActive: true,
      },
      'admin'
    );

  it('refuses a structure with a dangling reference — and says where', async () => {
    const broken = { ...GUELTIG, variables: [{ key: 'take', kind: 'binary', over: ['ghosts'] }] };
    await expect(save(broken)).rejects.toMatchObject({
      statusCode: 400,
      details: {
        issues: expect.arrayContaining([expect.objectContaining({ path: expect.any(String) })]),
      },
    });
    expect(queryMock).not.toHaveBeenCalled();
  });

  it('stores the hash alongside the structure', async () => {
    await save(GUELTIG);
    const params = queryMock.mock.calls[0]![1] as unknown[];
    expect(params).toContain(hashStructure(validateStructure(GUELTIG).structure!));
  });
});

/**
 * Guard against the mocked pool's blind spot: `vi.mock('../db/pool.js')` answers
 * every query, **even one with a wrong column name**. A typo in a SELECT list
 * therefore only shows up on the running instance. The comparison against the migration is cheap
 * and closes exactly this gap.
 */
describe('SQL des Services passt zur Migration', () => {
  /**
   * Two tables, the same trap: `vi.mock('../db/pool.js')` also answers a query with a
   * wrong column name. A typo in a SELECT list therefore only shows up on the
   * running instance.
   *
   * **The check is deliberately coarse and complete rather than fine and leaky.** Two intermediate versions
   * of this guard looked smarter and covered less: the first read only snake_case words
   * and thus missed every column without an underscore (`structure`, `name`, `seed`); the second read
   * SELECT/RETURNING lists specifically and thus missed WHERE clauses and all queries that are in
   * single quotes instead of backticks. Now **every word** of every
   * SQL string is checked, minus a named list of SQL vocabulary.
   */
  const SQL_VOKABEL = new Set([
    'select',
    'from',
    'where',
    'and',
    'or',
    'not',
    'in',
    'is',
    'null',
    'as',
    'on',
    'set',
    'insert',
    'into',
    'values',
    'update',
    'delete',
    'returning',
    'conflict',
    'do',
    'nothing',
    'excluded',
    'order',
    'by',
    'limit',
    'offset',
    'desc',
    'asc',
    'group',
    'having',
    'with',
    'now',
    'true',
    'false',
    'count',
    'coalesce',
    'app',
  ]);

  const FAELLE = [
    {
      tabelle: 'application_solver_model',
      migration: '139_application_solver_model.sql',
      dateien: ['models.ts', 'run.ts'],
    },
    {
      tabelle: 'application_solver_job',
      migration: '141_application_solver_job.sql',
      dateien: ['jobs.ts'],
      /** Columns that a later migration added. */
      nachtraege: ['values'],
    },
  ] as const;

  for (const fall of FAELLE) {
    it(`${fall.tabelle}: uses only columns that the migration declares`, () => {
      const ddl = readFileSync(
        resolve(process.cwd(), '..', '..', 'db', 'migrations', fall.migration),
        'utf8'
      );
      const body = ddl.slice(ddl.indexOf('CREATE TABLE'), ddl.indexOf(');'));
      const declared = new Set<string>(
        body
          .split('\n')
          .map((l) => l.trim().replace(/--.*$/, '').trim())
          .map(
            (l) =>
              /^([a-z_]+)\s+(SERIAL|INTEGER|VARCHAR|TEXT|JSONB|BOOLEAN|TIMESTAMPTZ)/.exec(l)?.[1]
          )
          .filter((c): c is string => Boolean(c))
      );
      for (const nachtrag of ('nachtraege' in fall ? fall.nachtraege : []) as readonly string[]) {
        declared.add(nachtrag);
      }
      expect(declared.size, `Migration ${fall.migration} liess sich nicht lesen`).toBeGreaterThan(
        8
      );

      const src = fall.dateien
        .map((f) => readFileSync(resolve(process.cwd(), 'src', 'services', 'solver', f), 'utf8'))
        .join('\n');

      // Every string (backtick OR single quotes) that names this table
      // and begins like SQL.
      const kandidaten = [
        ...[...src.matchAll(/`([^`]*)`/gs)].map((m) => m[1]!),
        ...[...src.matchAll(/'([^']*)'/g)].map((m) => m[1]!),
      ];
      const sql = kandidaten.filter(
        (t) =>
          t.includes(`app.${fall.tabelle}`) && /^\s*(SELECT|INSERT|UPDATE|DELETE|WITH)\b/i.test(t)
      );
      expect(sql.length, `keine SQL-Zeichenketten fuer ${fall.tabelle}`).toBeGreaterThan(0);

      const used = new Set<string>();
      for (const stmt of sql) {
        const ohneWerte = stmt.replace(/'[^']*'/g, ' ').replace(/\$\d+/g, ' ');
        for (const wort of ohneWerte.match(/\b[a-z][a-z0-9_]*\b/g) ?? []) {
          if (!SQL_VOKABEL.has(wort)) used.add(wort);
        }
      }
      used.delete(fall.tabelle);

      const unknown = [...used].filter((c) => !declared.has(c));
      expect(
        unknown,
        `Spalten ohne Entsprechung in ${fall.migration}: ${unknown.join(', ')}`
      ).toEqual([]);
    });
  }
});

/**
 * The runtime view of a model (ADR 0150).
 *
 * It is deliberately narrower than the admin view: whoever fills in the form should supply values,
 * not learn how the computation works. A user endpoint that returned the whole structure would be
 * a silent disclosure of business logic — and the difference goes unnoticed by anyone on a change to
 * `getSolverModel` unless a test pins it down.
 */
describe('Laufzeit-Sicht gibt nur die Parameter her', () => {
  const ROUTE = resolve(process.cwd(), 'src', 'routes', 'apps.ts');

  it('selects parameters only — never constraints, variables or the objective', () => {
    const src = readFileSync(ROUTE, 'utf8');
    const start = src.indexOf("'/:appId/solver-models/:name/fields'");
    expect(start, 'Route nicht gefunden').toBeGreaterThan(0);
    const block = src.slice(start, src.indexOf('\n);', start));

    expect(block).toContain('model.structure.parameters');
    for (const verboten of [
      'structure.constraints',
      'structure.variables',
      'structure.objective',
    ]) {
      expect(block, `${verboten} darf die Laufzeit-Sicht nicht verlassen`).not.toContain(verboten);
    }
    // And certainly not the whole structure.
    expect(block).not.toMatch(/structure:\s*model\.structure/);
  });

  it('is behind app access, not open to every logged-in user', () => {
    const src = readFileSync(ROUTE, 'utf8');
    const start = src.indexOf("'/:appId/solver-models/:name/fields'");
    const block = src.slice(start, start + 400);
    expect(block).toContain('requireAuth');
    expect(block).toContain('requireAppAccess');
  });
});
