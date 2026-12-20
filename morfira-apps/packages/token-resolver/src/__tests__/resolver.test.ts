import { describe, it, expect } from 'vitest';
import { resolveTokens, resolveSqlTokens, extractTokenRefs, validateTokenSafety } from '../index.js';
import type { ContextTree } from '@morfira/types';

const ctx: ContextTree = {
  sys: {
    LOCALE: 'de',
    CURRENT_DATE: '2026-06-04',
    CURRENT_TIME: '10:00:00',
    CURRENT_DATETIME: '2026-06-04T10:00:00Z',
    CURRENT_YEAR: '2026',
    CURRENT_MONTH: '06',
    CURRENT_DAY: '04',
    CURRENT_TIMESTAMP: 1749081600000,
    TODAY: '2026-06-04', NOW: '2026-06-04T10:00:00Z', USER: 'admin',
  },
  user: {
    USERNAME: 'erika',
    DISPLAY_NAME: 'Erika M.',
    USER_ID: 1,
    DOMAIN: 'morfira',
    ROLES: ['admin'],
    IS_ADMIN: true,
    IS_SUPERADMIN: false,
  },
  app: { APP_ID: 1, APP_NAME: 'TestApp' },
  page: {
    PAGE_ID: 10,
    PAGE_NAME: 'Dashboard',
    PAGE_SLUG: 'dashboard',
    elements: {
      datePicker: { value: '2026-01-01', _type: 'date-picker' },
      statusDropdown: { value: 'active', _type: 'dropdown', label: 'Aktiv' },
    },
  },
  params: { STATUS: 'open', YEAR: '2026' },
  flow: {},
};

describe('resolveTokens', () => {
  it('resolves explicit scope token', () => {
    expect(resolveTokens('Hello ${user.USERNAME}!', ctx)).toBe('Hello erika!');
  });

  it('resolves system token', () => {
    expect(resolveTokens('Date: ${sys.CURRENT_DATE}', ctx)).toBe('Date: 2026-06-04');
  });

  it('resolves params token with auto-scope', () => {
    expect(resolveTokens('Status: ${STATUS}', ctx)).toBe('Status: open');
  });

  it('returns fallback when token missing', () => {
    expect(resolveTokens('${params.MISSING|Alle}', ctx)).toBe('Alle');
  });

  it('returns original placeholder when token missing and no fallback', () => {
    expect(resolveTokens('${UNKNOWN}', ctx)).toBe('${UNKNOWN}');
  });

  it('resolves nested element value', () => {
    expect(resolveTokens('${page.elements.datePicker.value}', ctx)).toBe('2026-01-01');
  });

  it('resolves multiple tokens in one string', () => {
    const result = resolveTokens('${user.DISPLAY_NAME} / ${sys.CURRENT_YEAR}', ctx);
    expect(result).toBe('Erika M. / 2026');
  });

  it('auto-resolves params before user context', () => {
    // YEAR is in params, should resolve to params.YEAR not sys.CURRENT_YEAR
    expect(resolveTokens('${YEAR}', ctx)).toBe('2026');
  });

  it('resolves app context token', () => {
    expect(resolveTokens('${app.APP_NAME}', ctx)).toBe('TestApp');
  });
});

describe('validateTokenSafety', () => {
  it('throws for non-admin using raw SQL (double pipe)', () => {
    expect(() => validateTokenSafety('WHERE ${FILTER||1=1}', false)).toThrow();
  });

  it('allows admin to use raw SQL', () => {
    expect(() => validateTokenSafety('WHERE ${FILTER||1=1}', true)).not.toThrow();
  });

  it('allows regular tokens for non-admin', () => {
    expect(() => validateTokenSafety('${user.USERNAME}', false)).not.toThrow();
  });

  // ADR 0270: Only the raw replacement value in the token is blocked, not the SQL concatenation operator.
  it('allows the SQL concatenation operator outside of tokens for non-admin', () => {
    expect(() =>
      validateTokenSafety("SELECT a.nr || ' · ' || k.name FROM t WHERE x = ${params.X}", false)
    ).not.toThrow();
  });

  it('allows a markdown table with pipes for non-admin', () => {
    expect(() => validateTokenSafety('| A || B |\n${user.USERNAME}', false)).not.toThrow();
  });

  it('still rejects the raw fallback when the template also concatenates', () => {
    expect(() => validateTokenSafety("SELECT a || b ${FILTER||1=1}", false)).toThrow();
  });
});

describe('extractTokenRefs', () => {
  it('extracts single token ref', () => {
    expect(extractTokenRefs('Hello ${user.USERNAME}')).toEqual(['user.USERNAME']);
  });

  it('extracts multiple token refs', () => {
    const refs = extractTokenRefs('${sys.CURRENT_DATE} and ${params.STATUS}');
    expect(refs).toEqual(['sys.CURRENT_DATE', 'params.STATUS']);
  });

  it('extracts ref without fallback', () => {
    expect(extractTokenRefs('${params.STATUS|Alle}')).toEqual(['params.STATUS']);
  });

  it('returns empty array for template without tokens', () => {
    expect(extractTokenRefs('no tokens here')).toEqual([]);
  });
});

describe('resolveSqlTokens', () => {
  it('binds a bare token as a $1 parameter', () => {
    const r = resolveSqlTokens('SELECT * FROM t WHERE s = ${params.STATUS}', ctx);
    expect(r.text).toBe('SELECT * FROM t WHERE s = $1');
    expect(r.values).toEqual(['open']);
  });

  it('consumes single quotes around a token and binds the bare value', () => {
    const r = resolveSqlTokens("SELECT * FROM t WHERE s = '${params.STATUS}'", ctx);
    expect(r.text).toBe('SELECT * FROM t WHERE s = $1');
    expect(r.values).toEqual(['open']);
  });

  it('numbers multiple parameters in order', () => {
    const r = resolveSqlTokens(
      'SELECT * FROM t WHERE s = ${params.STATUS} AND y = ${params.YEAR}',
      ctx
    );
    expect(r.text).toBe('SELECT * FROM t WHERE s = $1 AND y = $2');
    expect(r.values).toEqual(['open', '2026']);
  });

  it('does not inline a malicious element value (injection is bound, not concatenated)', () => {
    const r = resolveSqlTokens(
      "SELECT * FROM t WHERE name = '${page.elements.statusDropdown.value}'",
      ctx
    );
    expect(r.text).toBe('SELECT * FROM t WHERE name = $1');
    expect(r.values).toEqual(['active']);
  });

  it('binds the fallback value when the token is unresolved', () => {
    const r = resolveSqlTokens('SELECT * FROM t WHERE s = ${params.MISSING|all}', ctx);
    expect(r.text).toBe('SELECT * FROM t WHERE s = $1');
    expect(r.values).toEqual(['all']);
  });

  it('inlines admin raw double-pipe SQL instead of binding it', () => {
    const r = resolveSqlTokens('SELECT * FROM t ${params.MISSING||ORDER BY id}', ctx, true);
    expect(r.text).toBe('SELECT * FROM t ORDER BY id');
    expect(r.values).toEqual([]);
  });

  it('rejects raw double-pipe for non-admins', () => {
    expect(() => resolveSqlTokens('SELECT ${x||DROP}', ctx, false)).toThrow();
  });

  it('binds tokens in a concatenating query for non-admins', () => {
    const r = resolveSqlTokens("SELECT nr || ' – ' || name FROM t WHERE s = ${params.YEAR}", ctx, false);
    expect(r.text).toBe("SELECT nr || ' – ' || name FROM t WHERE s = $1");
    expect(r.values).toEqual(['2026']);
  });

  it('resolves the flow scope', () => {
    const withFlow: ContextTree = { ...ctx, flow: { TENANT: 'acme' } };
    const r = resolveSqlTokens('SELECT * FROM t WHERE tenant = ${flow.TENANT}', withFlow);
    expect(r.text).toBe('SELECT * FROM t WHERE tenant = $1');
    expect(r.values).toEqual(['acme']);
  });
});
