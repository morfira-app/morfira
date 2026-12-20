import { describe, it, expect, vi } from 'vitest';

vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn().mockResolvedValue({ rows: [], rowCount: 0 }), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

import { pool } from '../db/pool.js';
import { buildUsagePatterns, escapeLike, findUsages } from '../services/usage-search.js';

describe('escapeLike (pure)', () => {
  it('neutralisiert LIKE-Wildcards und Backslash', () => {
    expect(escapeLike('a%b_c\\d')).toBe('a\\%b\\_c\\\\d');
    expect(escapeLike('plain')).toBe('plain');
  });
});

describe('buildUsagePatterns (pure)', () => {
  it('variable: das ${app.KEY}-Token (Unterstrich = LIKE-Wildcard, wird escaped)', () => {
    expect(buildUsagePatterns('variable', 'KUNDEN_URL')).toEqual(['%${app.KUNDEN\\_URL}%']);
    expect(buildUsagePatterns('variable', 'FOO')).toEqual(['%${app.FOO}%']);
  });

  it('secret: Token-Form + zitierte secret_ref-Form', () => {
    expect(buildUsagePatterns('secret', 'smtp')).toEqual(['%${secret:db:smtp}%', '%"db:smtp"%']);
  });

  it('collection: JSONB-Text-Form (mit Leerzeichen) + kompakte Form', () => {
    expect(buildUsagePatterns('collection', 'kunden')).toEqual([
      '%"collection": "kunden"%',
      '%"collection":"kunden"%',
    ]);
  });

  it('action: Zahlen mit Terminatoren gegen Präfix-Treffer (5 trifft nicht 50)', () => {
    const patterns = buildUsagePatterns('action', '5');
    expect(patterns).toContain('%"actionId": 5,%');
    expect(patterns).toContain('%"actionId": 5}%');
    for (const p of patterns) {
      expect(p.endsWith('5,%') || p.endsWith('5}%')).toBe(true);
    }
  });

  it('escapt Schlüssel mit Wildcards', () => {
    expect(buildUsagePatterns('variable', 'A%B')[0]).toBe('%${app.A\\%B}%');
  });

  it('element: Token-Formen enden auf . oder } (ref trifft nicht ref_2) + UI-Rule-Referenzfelder', () => {
    const patterns = buildUsagePatterns('element', 'kunde');
    expect(patterns).toContain('%${page.elements.kunde.%');
    expect(patterns).toContain('%${page.elements.kunde}%');
    expect(patterns).toContain('%"sourceRef": "kunde"%');
    expect(patterns).toContain('%"targetRef":"kunde"%');
    // No open prefix pattern: every token form carries a terminator.
    expect(patterns).not.toContain('%${page.elements.kunde%');
    // Underscores in the ref are escaped (kunde_2 as a key matches exactly).
    expect(buildUsagePatterns('element', 'kunde_2')[0]).toBe('%${page.elements.kunde\\_2.%');
  });

  it('workflow: workflowId mit Terminatoren gegen Präfix-Treffer (analog actionId)', () => {
    const patterns = buildUsagePatterns('workflow', '5');
    expect(patterns).toContain('%"workflowId": 5,%');
    expect(patterns).toContain('%"workflowId": 5}%');
    for (const p of patterns) {
      expect(p.endsWith('5,%') || p.endsWith('5}%')).toBe(true);
    }
  });
});

/**
 * Guard for the columns that `findUsages` actually touches.
 *
 * The occasion is a real failure: both page joins read `p.name` — `app.application_page` never
 * had that column (the title is in `meta`). Because the five queries run via a `Promise.all`,
 * the one error pulled down the whole search, and every schema save was acknowledged with
 * `Internal server error`. A mocked pool cannot replace Postgres — but it can record
 * **which** columns the queries name, and that is exactly the source of error here.
 */
describe('findUsages (Spaltenbezüge)', () => {
  async function collectQueries(): Promise<string[]> {
    const query = vi.mocked(pool.query);
    query.mockClear();
    await findUsages(1, 'variable', 'KUNDEN_URL');
    return query.mock.calls.map((call) => String(call[0]));
  }

  it('liest den Seitennamen aus meta, nicht aus einer nicht existierenden name-Spalte', async () => {
    const queries = await collectQueries();
    const pageJoins = queries.filter((q) => q.includes('app.application_page p'));
    expect(pageJoins).toHaveLength(2);
    for (const q of pageJoins) {
      expect(q).toMatch(/p\.meta->>'title'/);
      expect(q).not.toMatch(/\bp\.name\b/);
    }
  });

  it('sortiert über den Ausgabenamen — `ORDER BY p.name` wäre derselbe Fehler', async () => {
    for (const q of await collectQueries()) {
      expect(q).not.toMatch(/ORDER BY\s+p\.name/);
    }
  });
});
