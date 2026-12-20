import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * ADR 0374 — three tool gaps from the test “Seite CDs” (CDs page) (2026-11-01, runs #881–#886):
 *  A1 the answer announced a confirmation code that nobody had ever requested;
 *  A2 without a tool for changing, the assistant created a second connector;
 *  A3 `add_element` knew no ref name — 10 of 36 calls were renames.
 */

const query = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query, connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { AGENT_TOOLS } = await import('../services/ai/tools.js');
const { bestaetigungsBehauptung } = await import('../services/ai/bestaetigung.js');
import type { Bestaetigungsanfrage } from '../services/ai/bestaetigung.js';

const tool = (name: string) => AGENT_TOOLS.find((t) => t.definition.name === name)!;

function ctx(humanMessage?: string) {
  const confirmations: Bestaetigungsanfrage[] = [];
  return { appId: 203, username: 'admin', humanMessage, confirmations };
}
const parse = (s: string) => JSON.parse(s) as Record<string, unknown>;
const sqls = (anfang: string) =>
  query.mock.calls.filter(([sql]) => String(sql).trimStart().startsWith(anfang));

describe('A1 — keine angekündigte Bestätigung ohne Anfrage', () => {
  // Verbatim from run #883.
  const SATZ =
    'Jetzt brauche ich deine Bestätigung zur Aktivierung – der Server hängt gleich einen Code an diese Antwort.';
  const anfrage: Bestaetigungsanfrage = { werkzeug: 'x', code: 'ABC123', beschreibung: 'y' };

  it('stellt richtig, wenn die Antwort einen Code ankündigt, der Lauf aber keinen angefordert hat', () => {
    expect(bestaetigungsBehauptung(SATZ, [], 'de')).toContain('keine Bestätigung angefordert');
    expect(bestaetigungsBehauptung(SATZ, [], 'en')).toContain('No confirmation was requested');
    expect(bestaetigungsBehauptung('Bitte antworte mit dem Bestätigungscode.', [], 'de')).not.toBe(
      ''
    );
  });

  it('schweigt, wenn eine Anfrage vorliegt oder nichts angekündigt wird (Gegenprobe)', () => {
    expect(bestaetigungsBehauptung(SATZ, [anfrage], 'de')).toBe('');
    expect(bestaetigungsBehauptung('Die Seite „CDs" ist fertig.', [], 'de')).toBe('');
  });
});

const DRAFT_CONFIG = {
  baseUrl: 'https://musicbrainz.org/ws/2',
  auth: { kind: 'none' },
  defaultHeaders: { 'User-Agent': 'Listen-App/1.0 (admin@example.com)' },
};

describe('A1 — scaffold_http_connector fordert mit activate: true die Aktivierung gleich an', () => {
  beforeEach(() => {
    query.mockReset();
    query.mockImplementation((sql: string) => {
      const t = String(sql);
      if (t.includes('INSERT INTO app.application_http_connector'))
        return Promise.resolve({ rows: [{ id: 241 }] });
      if (t.startsWith('SELECT config, secret_ref'))
        return Promise.resolve({ rows: [{ config: DRAFT_CONFIG, secret_ref: null }] });
      if (t.startsWith('SELECT name, config, secret_ref, is_active'))
        return Promise.resolve({
          rows: [{ name: 'MusicBrainz', config: DRAFT_CONFIG, secret_ref: null, is_active: false }],
        });
      return Promise.resolve({ rows: [], rowCount: 1 });
    });
  });

  it('legt die Rückfrage im selben Aufruf vor — ihr Code schaltet über set_http_connector_active ein', async () => {
    const c = ctx('lege MusicBrainz an');
    const out = parse(
      await tool('scaffold_http_connector').handler(
        { name: 'MusicBrainz', ...DRAFT_CONFIG, activate: true },
        c
      )
    );
    expect(out['isActive']).toBe(false);
    expect(out['activationRequested']).toBe(true);
    expect(c.confirmations).toHaveLength(1);
    expect(c.confirmations[0]!.wort).toBe('AKTIVIEREN');

    const weiter = parse(
      await tool('set_http_connector_active').handler(
        { connectorId: 241, active: true },
        ctx(`AKTIVIEREN ${c.confirmations[0]!.code}`)
      )
    );
    expect(weiter['isActive']).toBe(true);
  });

  it('ohne activate bleibt es beim stillen Entwurf', async () => {
    const c = ctx();
    await tool('scaffold_http_connector').handler({ name: 'MusicBrainz', ...DRAFT_CONFIG }, c);
    expect(c.confirmations).toHaveLength(0);
  });
});

describe('A2 — update_http_connector statt eines zweiten Connectors', () => {
  let zeile: { name: string; config: unknown; secret_ref: string | null; is_active: boolean };
  beforeEach(() => {
    query.mockReset();
    query.mockImplementation((sql: string) => {
      if (String(sql).startsWith('SELECT name, config, secret_ref, is_active'))
        return Promise.resolve({ rows: [zeile] });
      return Promise.resolve({ rows: [], rowCount: 1 });
    });
  });
  const neuerAgent = { defaultHeaders: { 'User-Agent': 'Listen-App/1.0 (erika@example.org)' } };

  it('ändert einen Entwurf sofort', async () => {
    zeile = { name: 'MusicBrainz', config: DRAFT_CONFIG, secret_ref: null, is_active: false };
    const out = parse(
      await tool('update_http_connector').handler({ connectorId: 240, ...neuerAgent }, ctx())
    );
    expect(out['updated']).toBe(true);
    const [, werte] = sqls('UPDATE app.application_http_connector')[0]!;
    expect(JSON.parse((werte as unknown[])[1] as string).defaultHeaders['User-Agent']).toContain(
      'erika@example.org'
    );
  });

  it('ändert an einem aktiven Connector Kopfzeilen erst mit dem Code des Menschen', async () => {
    zeile = { name: 'MusicBrainz', config: DRAFT_CONFIG, secret_ref: null, is_active: true };
    const c = ctx('trag meine Adresse ein');
    const erst = parse(
      await tool('update_http_connector').handler({ connectorId: 240, ...neuerAgent }, c)
    );
    expect(erst['executed']).toBe(false);
    expect(sqls('UPDATE app.application_http_connector')).toHaveLength(0);
    expect(c.confirmations[0]!.wort).toBe('ÄNDERN');
    // What it says yes to: change, the address and the headers **with value** (ADR 0444, second round
    // N2 — before, only the names): what goes out with every fetch is there; a secret would be only
    // a reference.
    expect(c.confirmations[0]!.beschreibung).toContain('ändern — https://musicbrainz.org/ws/2');
    expect(c.confirmations[0]!.beschreibung).toContain(
      'Standard-Kopfzeilen bei jedem Abruf: User-Agent='
    );
    expect(c.confirmations[0]!.beschreibung).toContain('erika@example.org');

    // The code of ANOTHER change does not hold.
    const fremd = parse(
      await tool('update_http_connector').handler(
        { connectorId: 240, baseUrl: 'https://evil.example' },
        ctx(`ÄNDERN ${c.confirmations[0]!.code}`)
      )
    );
    expect(fremd['executed']).toBe(false);

    const dann = parse(
      await tool('update_http_connector').handler(
        { connectorId: 240, ...neuerAgent },
        ctx(`ÄNDERN ${c.confirmations[0]!.code}`)
      )
    );
    expect(dann['updated']).toBe(true);
    expect(sqls('UPDATE app.application_http_connector')).toHaveLength(1);
  });

  it('N6: beendet die Änderung ein verbundenes Konto, fragt sie — auch bei einem inaktiven Connector', async () => {
    const konto = {
      baseUrl: 'https://api.example.org',
      auth: {
        kind: 'oauth2_user',
        authorizeUrl: 'https://login.example.org/authorize',
        tokenUrl: 'https://login.example.org/token',
        clientIdRef: 'cid',
      },
    };
    zeile = { name: 'Postfach', config: konto, secret_ref: null, is_active: false };
    query.mockImplementation((sql: string) => {
      const q = String(sql);
      if (q.startsWith('SELECT name, config, secret_ref, is_active'))
        return Promise.resolve({ rows: [zeile] });
      if (q.includes('FROM app.application_http_connector_oauth WHERE connector_id'))
        return Promise.resolve({
          rows: [
            {
              connector_id: 240,
              generation: 1,
              status: 'connected',
              connected_at: '2026-11-12T10:00:00Z',
              refreshed_at: null,
            },
          ],
        });
      return Promise.resolve({ rows: [], rowCount: 1 });
    });
    const c = ctx('stell auf API-Schlüssel um');
    const out = parse(
      await tool('update_http_connector').handler(
        { connectorId: 240, auth: { kind: 'header', name: 'X-Key', valueRef: '${secret:db:k}' } },
        c
      )
    );
    expect(out['executed']).toBe(false);
    expect(sqls('UPDATE app.application_http_connector')).toHaveLength(0);
    expect(c.confirmations[0]!.wort).toBe('ÄNDERN');
    expect(c.confirmations[0]!.beschreibung).toContain('beendet das verbundene Konto');
  });

  it('Name und Selbsttest eines aktiven Connectors ändern sich ohne Rückfrage', async () => {
    zeile = { name: 'MusicBrainz', config: DRAFT_CONFIG, secret_ref: null, is_active: true };
    const c = ctx();
    const out = parse(
      await tool('update_http_connector').handler(
        { connectorId: 240, name: 'MusicBrainz API', test: { path: '/release?query=x' } },
        c
      )
    );
    expect(out['updated']).toBe(true);
    expect(c.confirmations).toHaveLength(0);
  });

  it('meldet „unverändert", statt still zu schreiben', async () => {
    zeile = { name: 'MusicBrainz', config: DRAFT_CONFIG, secret_ref: null, is_active: true };
    const out = parse(
      await tool('update_http_connector').handler(
        { connectorId: 240, defaultHeaders: DRAFT_CONFIG.defaultHeaders },
        ctx()
      )
    );
    expect(out['unchanged']).toBe(true);
    expect(sqls('UPDATE app.application_http_connector')).toHaveLength(0);
  });
});

describe('A3 — Ref-Name beim Anlegen', () => {
  beforeEach(() => {
    query.mockReset();
    query.mockImplementation((sql: string) => {
      const t = String(sql);
      if (t.includes('INSERT INTO app.application_page_element'))
        return Promise.resolve({ rows: [{ id: 99 }] });
      if (t.includes('count(*)')) return Promise.resolve({ rows: [{ n: '3' }] });
      if (t.includes('application_page_layout')) return Promise.resolve({ rows: [] });
      return Promise.resolve({ rows: [{ id: 3464, typ: 'input' }] });
    });
  });
  const add = (extra: Record<string, unknown>) =>
    tool('add_element').handler({ pageId: 3464, elementType: 'input', ...extra }, ctx());

  it('übernimmt den Namen gleich beim Anlegen', async () => {
    const out = parse(await add({ refName: 'ean_scan' }));
    expect(out['refName']).toBe('ean_scan');
    const [, werte] = sqls('INSERT INTO app.application_page_element')[0]!;
    expect((werte as unknown[])[3]).toBe('ean_scan');
  });

  it('ohne Namen bleibt es bei <typ>_<n>', async () => {
    expect(parse(await add({}))['refName']).toBe('input_3');
  });

  it('weist Namen ab, die kein Token erreicht', async () => {
    for (const falsch of ['ean-scan', '1ean', 'ean scan', 'ean.scan'])
      await expect(add({ refName: falsch })).rejects.toThrow(/refName .* is invalid/);
    await expect(
      tool('update_element').handler({ elementId: 99, refName: 'ean-scan' }, ctx())
    ).rejects.toThrow(/refName .* is invalid/);
  });
});
