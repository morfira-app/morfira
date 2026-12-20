import { describe, it, expect, vi, beforeEach } from 'vitest';

const query = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query, connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { AGENT_TOOLS } = await import('../services/ai/tools.js');
const { bestaetigungsCode } = await import('../services/ai/bestaetigung.js');
const { aktivierungsBefund } = await import('../services/http-connectors/aktivierung.js');
import type { Bestaetigungsanfrage } from '../services/ai/bestaetigung.js';

const werkzeug = AGENT_TOOLS.find((t) => t.definition.name === 'set_http_connector_active')!;

const ENTWURF = {
  name: 'Google Books API',
  config: {
    baseUrl: 'https://www.googleapis.com/books/v1',
    auth: { kind: 'query', name: 'key', valueRef: '${secret:db:GOOGLE_BOOKS_KEY}' },
  },
  secret_ref: null,
  is_active: false,
};

let zeile: typeof ENTWURF | null;
const updates = () =>
  query.mock.calls.filter(([sql]) =>
    String(sql).startsWith('UPDATE app.application_http_connector')
  );
const audits = () => query.mock.calls.filter(([sql]) => String(sql).includes('audit_log'));

function ctx(humanMessage?: string) {
  const confirmations: Bestaetigungsanfrage[] = [];
  return { appId: 203, username: 'admin', humanMessage, confirmations };
}

/**
 * ADR 0353 — on 2026-10-30 the assistant created “Google Books API” as an inactive draft, and
 * neither it nor the human could switch it on: administration showed only “Entwurf” (draft), and there was no
 * tool for it. The assistant may switch it on now — but only with the code that the
 * human writes themselves; switching off is immediate.
 */
describe('REST-API ein- und ausschalten', () => {
  beforeEach(() => {
    zeile = { ...ENTWURF };
    query.mockReset();
    query.mockImplementation((sql: string) => {
      const text = String(sql);
      if (text.startsWith('SELECT name, config, secret_ref, is_active'))
        return Promise.resolve({ rows: zeile ? [zeile] : [], rowCount: zeile ? 1 : 0 });
      return Promise.resolve({ rows: [], rowCount: 1 });
    });
  });

  it('schaltet ohne Zustimmung des Menschen nichts ein und legt die Rückfrage vor', async () => {
    const c = ctx('aktivier die Google-Books-API');
    const out = JSON.parse(await werkzeug.handler({ connectorId: 237, active: true }, c)) as Record<
      string,
      unknown
    >;
    expect(out['executed']).toBe(false);
    expect(updates()).toHaveLength(0);
    expect(c.confirmations).toHaveLength(1);
    expect(c.confirmations[0]!.wort).toBe('AKTIVIEREN');
    // The human sees what they are saying yes to: address, sign-in and the missing secret.
    expect(c.confirmations[0]!.beschreibung).toContain('https://www.googleapis.com/books/v1');
    expect(c.confirmations[0]!.beschreibung).toContain('Geheimnisse fehlen noch: GOOGLE_BOOKS_KEY');
  });

  it('schaltet ein, wenn die nächste Nachricht des Menschen den Code nennt', async () => {
    const vorher = ctx();
    await werkzeug.handler({ connectorId: 237, active: true }, vorher);
    const code = vorher.confirmations[0]!.code;

    const out = JSON.parse(
      await werkzeug.handler({ connectorId: 237, active: true }, ctx(`AKTIVIEREN ${code}`))
    ) as Record<string, unknown>;
    expect(out['isActive']).toBe(true);
    expect(out['warnings']).toEqual([expect.stringContaining('GOOGLE_BOOKS_KEY')]);
    expect(updates()).toHaveLength(1);
    expect(updates()[0]![1]).toEqual([true, 237, 203]);
    expect(audits()).toHaveLength(1);
  });

  it('die Zustimmung gilt dem Inhalt: nach geänderter Adresse trägt der alte Code nicht', async () => {
    const code = bestaetigungsCode(
      { username: 'admin' },
      203,
      'set_http_connector_active',
      `237\n${JSON.stringify(ENTWURF.config)}\n`
    );
    zeile = { ...ENTWURF, config: { ...ENTWURF.config, baseUrl: 'https://fremd.example' } };
    const out = JSON.parse(
      await werkzeug.handler({ connectorId: 237, active: true }, ctx(`AKTIVIEREN ${code}`))
    ) as Record<string, unknown>;
    expect(out['executed']).toBe(false);
    expect(updates()).toHaveLength(0);
  });

  it('schaltet sofort aus — ohne Rückfrage, mit Audit', async () => {
    zeile = { ...ENTWURF, is_active: true };
    const c = ctx();
    const out = JSON.parse(
      await werkzeug.handler({ connectorId: 237, active: false }, c)
    ) as Record<string, unknown>;
    expect(out['isActive']).toBe(false);
    expect(c.confirmations).toHaveLength(0);
    expect(updates()[0]![1]).toEqual([false, 237, 203]);
    expect(audits()).toHaveLength(1);
  });

  it('meldet einen schon passenden Zustand, ohne zu schreiben', async () => {
    const out = JSON.parse(
      await werkzeug.handler({ connectorId: 237, active: false }, ctx())
    ) as Record<string, unknown>;
    expect(out['unchanged']).toBe(true);
    expect(updates()).toHaveLength(0);
  });

  it('findet nur Connectoren der eigenen App — instanzweite und fremde nicht', async () => {
    zeile = null;
    await expect(werkzeug.handler({ connectorId: 225, active: false }, ctx())).rejects.toThrow(
      /not found in this app/
    );
    const select = query.mock.calls.find(([sql]) => String(sql).startsWith('SELECT name, config'));
    expect(String(select![0])).toContain('app_id = $2');
    expect(updates()).toHaveLength(0);
  });
});

describe('aktivierungsBefund', () => {
  const ziel = (config: unknown, secret_ref: string | null = null) => ({
    id: 9,
    name: 'X',
    config,
    secret_ref,
  });

  it('nennt nur, was über die App hinausreicht oder fehlt', () => {
    const befund = aktivierungsBefund(
      ziel({
        baseUrl: 'https://intern.local/api',
        auth: { kind: 'bearer', tokenRef: '${secret:db:EIGEN}' },
        defaultHeaders: { 'X-Zentral': '${secret:db:ZENTRAL}', 'X-Neu': '${secret:db:NEU}' },
        allowPrivateHosts: ['intern.local'],
        forwardEndUser: true,
      }),
      new Set(['EIGEN']),
      new Set(['ZENTRAL'])
    );
    expect(befund.beschreibung).not.toContain('EIGEN');
    expect(befund.beschreibung).toContain('instanzweite Geheimnisse: ZENTRAL');
    expect(befund.beschreibung).toContain('Geheimnisse fehlen noch: NEU');
    expect(befund.beschreibung).toContain('Hausnetz: intern.local');
    expect(befund.beschreibung).toContain('Name und Gruppen');
    expect(befund.warnings).toHaveLength(1);
  });

  it('ein Connector ohne Anmeldung und Geheimnis hat keine Warnung', () => {
    const befund = aktivierungsBefund(
      ziel({ baseUrl: 'https://api.example', auth: { kind: 'none' } }),
      new Set(),
      new Set()
    );
    expect(befund.beschreibung).toBe(
      'REST-API „X“ (#9) aktivieren — https://api.example; Anmeldung: keine'
    );
    expect(befund.warnings).toEqual([]);
  });
});
