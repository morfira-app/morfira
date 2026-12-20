import { describe, it, expect } from 'vitest';
import type { ContextTree } from '@morfira/types';
import { escapeHtml, resolveSqlTokens, resolveTokens } from '../index.js';

/**
 * ADR 0173 — the resolver inserts values it did not write. Three guards: identity without a
 * scope never comes from the request, the prototype is not a context, and inserted values can be
 * encoded for the target format without touching the template.
 */

function kontext(params: Record<string, string>): ContextTree {
  return {
    sys: {
      LOCALE: 'de',
      CURRENT_DATE: '2026-01-01',
      CURRENT_TIME: '10:00:00',
      CURRENT_DATETIME: '2026-01-01T10:00:00Z',
      CURRENT_YEAR: '2026',
      CURRENT_MONTH: '01',
      CURRENT_DAY: '01',
      CURRENT_TIMESTAMP: 0,
      TODAY: '2026-01-01',
      NOW: '2026-01-01T10:00:00Z',
      USER: 'anna',
    },
    user: {
      USERNAME: 'anna',
      DISPLAY_NAME: 'Anna Beispiel',
      USER_ID: 7,
      DOMAIN: 'firma',
      ROLES: ['viewer'],
      IS_ADMIN: false,
      IS_SUPERADMIN: false,
    },
    app: { APP_ID: 1, APP_NAME: 'Test' },
    page: { PAGE_ID: 1, PAGE_NAME: 'Seite', PAGE_SLUG: 'seite', elements: {} },
    params,
    flow: {},
  };
}

describe('Identitäts-Tokens ohne Scope kommen nie aus den Anfrage-Parametern', () => {
  const fremd = kontext({
    USERNAME: 'chef',
    DISPLAY_NAME: 'Chef',
    USER_ID: '1',
    DOMAIN: 'andere',
    ROLES: 'admin',
    IS_ADMIN: 'true',
    IS_SUPERADMIN: 'true',
    USER: 'chef',
  });

  it('löst jeden Identitätsnamen aus dem Nutzerkontext auf', () => {
    expect(resolveTokens('${USERNAME}', fremd)).toBe('anna');
    expect(resolveTokens('${DISPLAY_NAME}', fremd)).toBe('Anna Beispiel');
    expect(resolveTokens('${USER_ID}', fremd)).toBe('7');
    expect(resolveTokens('${DOMAIN}', fremd)).toBe('firma');
    expect(resolveTokens('${ROLES}', fremd)).toBe('viewer');
    expect(resolveTokens('${IS_ADMIN}', fremd)).toBe('false');
    expect(resolveTokens('${IS_SUPERADMIN}', fremd)).toBe('false');
    expect(resolveTokens('${USER}', fremd)).toBe('anna');
  });

  it('bindet in SQL den Nutzer, nicht den Parameter', () => {
    const sql = resolveSqlTokens('SELECT * FROM t WHERE owner = ${USERNAME}', fremd);
    expect(sql.values).toEqual(['anna']);
  });

  it('lässt ausdrücklich geschriebene Parameter und andere Namen unverändert', () => {
    expect(resolveTokens('${params.USERNAME}', fremd)).toBe('chef');
    expect(resolveTokens('${STATUS}', kontext({ STATUS: 'offen' }))).toBe('offen');
  });

  it('greift auch nicht über Seitenwerte aus dem Anfragekörper', () => {
    const ctx = kontext({});
    (ctx.page as unknown as Record<string, unknown>)['USERNAME'] = 'chef';
    expect(resolveTokens('${USERNAME}', ctx)).toBe('anna');
  });
});

describe('Der Prototyp ist kein Kontext', () => {
  it('liest weder constructor noch __proto__', () => {
    const ctx = kontext({ STATUS: 'offen' });
    expect(resolveTokens('${params.constructor}', ctx)).toBe('${params.constructor}');
    expect(resolveTokens('${params.__proto__}', ctx)).toBe('${params.__proto__}');
    expect(resolveTokens('${constructor|leer}', ctx)).toBe('leer');
    expect(resolveTokens('${params.STATUS.toString}', ctx)).toBe('${params.STATUS.toString}');
  });

  it('liest eigene Felder und Array-Positionen weiter', () => {
    const ctx = kontext({});
    ctx.page.elements['liste'] = { value: [{ name: 'Erster' }], _type: 'table' };
    expect(resolveTokens('${page.elements.liste.value.0.name}', ctx)).toBe('Erster');
  });
});

describe('Eingesetzte Werte lassen sich für das Zielformat kodieren', () => {
  it('maskiert nur die Werte, nicht die Vorlage', () => {
    const ctx = kontext({ name: '<a href="https://example.test">Bitte neu anmelden</a>' });
    const html = resolveTokens('<b>Hallo ${params.name}</b>', ctx, false, { encode: escapeHtml });
    expect(html).toBe(
      '<b>Hallo &lt;a href=&quot;https://example.test&quot;&gt;Bitte neu anmelden&lt;/a&gt;</b>'
    );
  });

  it('lässt Ersatzwerte und stehengebliebene Platzhalter dem Autor', () => {
    const ctx = kontext({});
    expect(
      resolveTokens('${params.fehlt|<i>leer</i>} ${params.fehlt}', ctx, false, {
        encode: escapeHtml,
      })
    ).toBe('<i>leer</i> ${params.fehlt}');
  });

  it('escapeHtml deckt Inhalt und Attribut ab', () => {
    expect(escapeHtml(`<&>"'`)).toBe('&lt;&amp;&gt;&quot;&#39;');
  });
});
