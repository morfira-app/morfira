import { describe, it, expect } from 'vitest';
import pgBuild from 'node-sql-parser/build/postgresql';
import mysqlBuild from 'node-sql-parser/build/mysql';
import tsqlBuild from 'node-sql-parser/build/transactsql';
import { buildSql } from '../build-sql.js';
import { builderDialect, parserDatabase, type SqlDialectId } from '../dialect.js';
import { sqlToModel, type SqlAstParser } from '../sql-parse-model.js';
import {
  ACTIONS,
  COMMON,
  MYSQL_ONLY,
  PG_ACTIONS,
  PG_ONLY,
  TOKENS,
  TSQL_ONLY,
} from './sql-korpus.js';

/**
 * GUARD of the round trip text ↔ graphic (ADR 0206).
 *
 * Invariant: for every representable query, `parse(build(parse(sql)))` equals `parse(sql)` —
 * the syntax tree of the written-back text means the same as that of the original (apart from pure
 * presentation: quoting style, `AS` before alias, added `ASC`, `JOIN` = `INNER JOIN`). And the model
 * is a fixed point: read twice, the same. What the graphic cannot represent is reported as an
 * obstacle — never falsified. The corpus grows with every query that was represented wrongly.
 */

const parsers: Record<string, SqlAstParser> = {
  PostgresQL: new pgBuild.Parser() as unknown as SqlAstParser,
  MySQL: new mysqlBuild.Parser() as unknown as SqlAstParser,
  TransactSQL: new tsqlBuild.Parser() as unknown as SqlAstParser,
};
const parserFor = (d: SqlDialectId) => parsers[parserDatabase(d)] as SqlAstParser;

/** `${…}` → fixed placeholders, so that both texts are compared equally protected. */
function protect(sql: string, map: Map<string, number>): string {
  return sql.replace(/\$\{[^}]+\}/g, (m) => {
    if (!map.has(m)) map.set(m, map.size);
    return `__tok_${map.get(m)}__`;
  });
}

const QUOTE_TYPES = new Set(['backticks_quote_string', 'double_quote_string', 'default']);
const JOINS: Record<string, string> = {
  JOIN: 'INNER JOIN',
  'LEFT OUTER JOIN': 'LEFT JOIN',
  'RIGHT OUTER JOIN': 'RIGHT JOIN',
  'FULL OUTER JOIN': 'FULL JOIN',
};

/** Strip pure presentation — what is different afterwards is meant differently. */
function normalize(ast: unknown): unknown {
  const walk = (v: unknown, key: string): unknown => {
    if (Array.isArray(v)) {
      return v.map((x, i) => {
        const n = walk(x, key) as Record<string, unknown>;
        // Comma join = CROSS JOIN
        if (key === 'from' && i > 0 && n && typeof n === 'object' && !n['join']) {
          return { ...n, join: 'CROSS JOIN' };
        }
        return n;
      });
    }
    if (v === null || typeof v !== 'object') {
      if (key === 'join' && typeof v === 'string') return JOINS[v] ?? v;
      if (key === 'operator' && v === '<>') return '!=';
      return v;
    }
    let o = v as Record<string, unknown>;
    // The parser reads `NOT (x)` as the function NOT, `NOT x` as a unary expression — same meaning.
    if (o['type'] === 'function') {
      const names = (o['name'] as { name?: { value?: string }[] } | undefined)?.name ?? [];
      const args = (o['args'] as { value?: unknown[] } | undefined)?.value ?? [];
      if (names.length === 1 && names[0]?.value?.toUpperCase() === 'NOT' && args.length === 1) {
        o = { type: 'unary_expr', operator: 'NOT', expr: args[0] };
      }
    }
    // Bezeichner { type: quote, value } → Text
    if (
      Object.keys(o).length === 2 &&
      typeof o['value'] === 'string' &&
      QUOTE_TYPES.has(String(o['type']))
    ) {
      return o['value'];
    }
    if ('expr' in o && Object.keys(o).length === 1) {
      const inner = walk(o['expr'], 'expr');
      if (typeof inner === 'string') return inner;
    }
    const out: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(o)) {
      if (['loc', 'collate', 'parentheses', 'tableList', 'columnList', 'schema'].includes(k)) {
        continue;
      }
      if ((k === 'db' || k === 'on') && x === null) continue;
      out[k] = walk(x, k);
    }
    if (key === 'orderby' || (out['expr'] !== undefined && 'type' in out && 'nulls' in out)) {
      if (out['type'] === null) out['type'] = 'ASC';
    }
    if (key !== 'orderby' && Array.isArray(o) === false && out['type'] === null && 'expr' in out) {
      out['type'] = 'ASC';
    }
    // Bring LIMIT in all spellings to { limit, offset }
    if (key === 'limit' && out && Array.isArray(out['value'])) {
      const vals = (out['value'] as { value: number }[]).map((x) => x.value);
      const sep = out['seperator'];
      if (sep === ',') return { limit: vals[1], offset: vals[0] };
      if (sep === 'offset') {
        return vals.length === 1 ? { offset: vals[0] } : { limit: vals[0], offset: vals[1] };
      }
      return vals.length ? { limit: vals[0] } : {};
    }
    return out;
  };
  return walk(ast, '');
}

function astOf(sql: string, dialect: SqlDialectId, map: Map<string, number>): unknown {
  return normalize(
    parserFor(dialect).astify(protect(sql, map).replace(/;\s*$/, ''), {
      database: parserDatabase(dialect),
    })
  );
}

function roundTrip(sql: string, dialect: SqlDialectId, actions = false) {
  const parser = parserFor(dialect);
  const opts = { actions };
  const first = sqlToModel(sql, dialect, parser, undefined, opts);
  if (first.kind !== 'model') return { ok: false as const, why: first.obstacles.join(',') };
  const rebuilt = buildSql(first.model, builderDialect(dialect));
  const second = sqlToModel(rebuilt, dialect, parser, undefined, opts);
  if (second.kind !== 'model') {
    return { ok: false as const, why: `rebuilt not parseable: ${rebuilt}` };
  }
  const map = new Map<string, number>();
  const a = astOf(sql, dialect, map);
  const b = astOf(rebuilt, dialect, map);
  return {
    ok: true as const,
    rebuilt,
    sameAst: a,
    rebuiltAst: b,
    m1: first.model,
    m2: second.model,
  };
}

const RUNS: [SqlDialectId, string[]][] = [
  ['postgres', [...COMMON, ...TOKENS, ...PG_ONLY]],
  ['mysql', [...COMMON, ...TOKENS, ...MYSQL_ONLY]],
  ['mssql', [...COMMON, ...TOKENS, ...TSQL_ONLY]],
];

describe('Rundreise Text → Modell → Text (Korpus)', () => {
  for (const [dialect, corpus] of RUNS) {
    describe(dialect, () => {
      it.each(corpus)('%s', (sql) => {
        const r = roundTrip(sql, dialect);
        expect(r.ok, r.ok ? '' : r.why).toBe(true);
        if (!r.ok) return;
        expect(r.rebuiltAst, `zurückgeschrieben: ${r.rebuilt}`).toEqual(r.sameAst);
        // Fixed point: the model of the written-back text is the same model.
        expect(r.m2).toEqual(r.m1);
        // Tokens survive verbatim.
        for (const tok of sql.match(/\$\{[^}]+\}/g) ?? []) expect(r.rebuilt).toContain(tok);
      });
    });
  }

  it('umfasst mindestens 60 Abfragen je Lauf', () => {
    for (const [, corpus] of RUNS) expect(corpus.length).toBeGreaterThanOrEqual(60);
  });
});

const ACTION_RUNS: [SqlDialectId, string[]][] = [
  ['postgres', [...ACTIONS, ...PG_ACTIONS]],
  ['mysql', ACTIONS],
  ['mssql', ACTIONS],
];

describe('Rundreise der Aktionsabfragen (ADR 0220)', () => {
  for (const [dialect, corpus] of ACTION_RUNS) {
    describe(dialect, () => {
      it.each(corpus)('%s', (sql) => {
        const r = roundTrip(sql, dialect, true);
        expect(r.ok, r.ok ? '' : r.why).toBe(true);
        if (!r.ok) return;
        expect(r.rebuiltAst, `zurückgeschrieben: ${r.rebuilt}`).toEqual(r.sameAst);
        expect(r.m2).toEqual(r.m1);
        for (const tok of sql.match(/\$\{[^}]+\}/g) ?? []) expect(r.rebuilt).toContain(tok);
      });
    });
  }

  it('liest sie nur mit actions — in Datenquellen bleiben sie gesperrt', () => {
    const r = sqlToModel('DELETE FROM filme WHERE nr = 1', 'postgres', parserFor('postgres'));
    expect(r).toEqual({ kind: 'blocked', obstacles: ['not-select'] });
  });

  it.each([
    ['UPDATE filme f SET titel = 1 FROM kauf k WHERE k.nr = f.nr', 'dml-join'],
    ['UPDATE filme SET titel = 1 RETURNING nr', 'returning'],
    ['UPDATE filme f SET titel = 1', 'dml-alias'],
    ['DELETE FROM filme USING kauf WHERE kauf.nr = filme.nr', 'dml-join'],
    ['WITH x AS (SELECT 1) DELETE FROM filme', 'with'],
    ['INSERT INTO archiv VALUES (1)', 'insert-columns'],
    ['INSERT INTO archiv (nr) VALUES (1), (2)', 'insert-rows'],
    ['INSERT INTO archiv (nr) VALUES (1) ON CONFLICT DO NOTHING', 'on-conflict'],
    ['INSERT INTO archiv (nr, titel) SELECT * FROM filme', 'insert-columns'],
  ])('%s → %s', (sql, obstacle) => {
    const r = sqlToModel(sql, 'postgres', parserFor('postgres'), undefined, { actions: true });
    expect(r).toEqual({ kind: 'blocked', obstacles: [obstacle] });
  });
});

describe('Nicht Darstellbares sperrt die Grafik (E1)', () => {
  it.each([
    ['SELECT a FROM x UNION SELECT a FROM y', 'union'],
    ['WITH t AS (SELECT 1 AS a) SELECT a FROM t', 'with'],
    ['SELECT * FROM (SELECT * FROM kunden) sub', 'subquery-from'],
    ['SELECT name, ROW_NUMBER() OVER (PARTITION BY ort ORDER BY name) FROM kunden', 'window'],
    ['SELECT DISTINCT ON (ort) ort, name FROM kunden', 'distinct-on'],
    ['SELECT * FROM a JOIN b USING (id)', 'using-join'],
    ['SELECT * FROM a JOIN b ON b.x > a.y', 'join-condition'],
    ['UPDATE kunden SET ort = 1', 'not-select'],
    ['SELECT 1; SELECT 2', 'multiple-statements'],
    ['SELEKT * FROM', 'syntax'],
  ])('%s → %s', (sql, obstacle) => {
    const r = sqlToModel(sql, 'postgres', parserFor('postgres'));
    expect(r).toEqual({ kind: 'blocked', obstacles: [obstacle] });
  });
});

describe('Bedeutung bleibt erhalten', () => {
  it('Postgres: ungequotete Großbuchstaben werden klein, gequotete bleiben', () => {
    const r = sqlToModel(
      'SELECT * FROM Kunden K JOIN "Orte" o ON o.id = K.ort_id',
      'postgres',
      parserFor('postgres')
    );
    expect(r.kind).toBe('model');
    if (r.kind !== 'model') return;
    expect(r.model.from).toEqual({ table: 'kunden', alias: 'k' });
    expect(r.model.joins[0]?.table).toBe('Orte');
  });

  it('ein Text, der wie eine Zahl aussieht, bleibt Text', () => {
    const r = sqlToModel(
      "SELECT * FROM kunden WHERE plz = '54290'",
      'postgres',
      parserFor('postgres')
    );
    expect(r.kind === 'model' && buildSql(r.model, builderDialect('postgres'))).toContain(
      "'54290'"
    );
  });

  it('übernimmt Diagramm-Positionen bekannter Tabellen', () => {
    const previous = {
      from: { table: 'kunden', alias: 'k' },
      joins: [],
      columns: [],
      filters: [],
      groupBy: [],
      orderBy: [],
      layout: { k: { x: 10, y: 20 }, weg: { x: 1, y: 1 } },
    };
    const r = sqlToModel('SELECT * FROM kunden k', 'postgres', parserFor('postgres'), previous);
    expect(r.kind === 'model' && r.model.layout).toEqual({ k: { x: 10, y: 20 } });
  });
});
