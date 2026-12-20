import { describe, it, expect, vi, beforeEach } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

/**
 * Guard for ADR 0446 § 1 “Whoever sets `effect` carries the claim”: the level of an action drops only
 * through operations on an **enabled** connector — a human enabled it, and with it the claims of its
 * operations. That holds only as long as **no agent path** can change the operations of an enabled
 * connector without a follow-up question. In `master` (as of ADR 0446) there is no tool for it; this
 * test turns red as soon as one appears:
 *
 *  1. **Who writes connector descriptors?** Every place in the backend that inserts or changes
 *     `application_http_connector` is listed here with its reason. A new place (a tool, a service) is
 *     red until someone shows that it asks on an enabled connector.
 *  2. **No agent tool accepts operations** — no `operations` in the input schema of an assistant
 *     tool (not even via MCP, which offers the same tools).
 *  3. **`update_http_connector` keeps the operations**, even when it is given some.
 *
 * Since ADR 0443/0444, `set_connector_operations` writes operations — with a follow-up question on the
 * enabled connector and for `readConfirmed`; that is entered here with proof (behavior below), not relaxed.
 */

const SRC = fileURLToPath(new URL('..', import.meta.url));

function dateien(dir: string): string[] {
  return readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    if (statSync(p).isDirectory()) return n === '__tests__' ? [] : dateien(p);
    return /\.ts$/.test(n) ? [p] : [];
  });
}

/** Inserting or changing `application_http_connector` itself — not the neighboring tables (`_oauth`, `_grant`). */
const SCHREIBT = /\b(INSERT\s+INTO|UPDATE)\s+app\.application_http_connector\b(?!_)/g;

/** Who writes today, and why that is not an agent path to the operations without a follow-up question. */
const BEKANNT: Record<string, { anzahl: number; grund: string }> = {
  'routes/admin/connectors.ts': {
    anzahl: 2,
    grund: 'Verwaltung — Sitzung eines Admins (requireAdmin), kein Agent',
  },
  'services/app-transfer.ts': {
    anzahl: 1,
    grund:
      'Import/Zurückholen: Menschen über die Verwaltung; ein Agent nur über scaffold_from_template — eine NEUE App aus einer Vorlage, die ein Admin in die Bibliothek gelegt hat (Aussagen des Vorlagen-Autors)',
  },
  'services/ai/tools-operationen.ts': {
    anzahl: 1,
    grund:
      'set_connector_operations (ADR 0444): am eingeschalteten Connector erst nach der Rückfrage mit Code (ÄNDERN), die jede Operation samt Wirkung nennt; `readConfirmed` auch am Entwurf nur mit Rückfrage — belegt unten',
  },
  'services/http-connectors/vorlagen/index.ts': {
    anzahl: 1,
    grund:
      'connectorAusVorlage (ADR 0447, 0449): Verwaltung und create_connector_from_template — auch die einzige Schreibstelle des Skill-Seams `http-connector` (der Seam selbst schreibt nichts, der Assistent bekommt Skill-Vorlagen nicht) — legt IMMER ausgeschaltet an (`is_active` fest `false` im SQL, Stufe `inactive`); die Aussagen über `effect` stammen aus der Werksdatei bzw. der Datei, die ein Mensch in der Vorschau sah; einschalten nur ein Mensch mit dem Dialog, der jede Operation nennt, oder set_http_connector_active mit Rückfrage — belegt unten',
  },
  'services/ai/tools.ts': {
    anzahl: 3,
    grund:
      'scaffold_http_connector (INSERT, immer ausgeschaltet), set_http_connector_active (nur is_active, Einschalten mit Rückfrage), update_http_connector (übernimmt operations aus dem Bestand — Punkt 3)',
  },
};

describe('Agentenwege zu den Operationen eines Connectors (ADR 0446)', () => {
  it('jede Stelle, die einen Connector-Deskriptor schreibt, ist bekannt und begründet', () => {
    const gefunden: Record<string, number> = {};
    for (const datei of dateien(SRC)) {
      const n = [...readFileSync(datei, 'utf8').matchAll(SCHREIBT)].length;
      if (n > 0) gefunden[relative(SRC, datei)] = n;
    }
    expect(gefunden).toEqual(
      Object.fromEntries(Object.entries(BEKANNT).map(([k, v]) => [k, v.anzahl]))
    );
  });

  it('in tools.ts ändert genau ein UPDATE den Deskriptor (config) — update_http_connector', () => {
    const text = readFileSync(join(SRC, 'services/ai/tools.ts'), 'utf8');
    const updates = [...text.matchAll(/UPDATE app\.application_http_connector SET ([^'`]*)/g)].map(
      (m) => m[1] ?? ''
    );
    expect(updates.filter((u) => /\bconfig\b/.test(u))).toHaveLength(1);
  });
});

describe('Connector aus Vorlage (ADR 0447): neue Schreibstelle, immer ausgeschaltet', () => {
  it('das INSERT setzt is_active fest auf false — kein Wert von außen', () => {
    const text = readFileSync(join(SRC, 'services/http-connectors/vorlagen/index.ts'), 'utf8');
    const insert =
      /INSERT INTO app\.application_http_connector \(([^)]*)\)\s*VALUES \(([^)]*)\)/.exec(text);
    expect(insert).not.toBeNull();
    const spalten = insert![1]!.split(',').map((x) => x.trim());
    const werte = insert![2]!.split(',').map((x) => x.trim());
    expect(werte[spalten.indexOf('is_active')]).toBe('false');
  });
});

// ── Verhalten ─────────────────────────────────────────────────────────────────────────────────

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
const { AGENT_TOOLS } = await import('../services/ai/tools.js');

const LESEN = {
  key: 'liste',
  label: 'Liste',
  effect: 'read',
  method: 'GET',
  path: '/x',
  params: [],
};

beforeEach(() => {
  queryMock.mockReset();
  queryMock.mockImplementation(async (sql: string) => {
    if (/SELECT name, config, secret_ref, is_active FROM app\.application_http_connector/.test(sql))
      return {
        rows: [
          {
            name: 'dienst',
            config: {
              baseUrl: 'https://api.example.org',
              auth: { kind: 'none' },
              operations: [LESEN],
            },
            secret_ref: null,
            is_active: true,
          },
        ],
      };
    return { rows: [], rowCount: 0 };
  });
});

describe('Kein Agenten-Werkzeug nimmt Operationen an (ADR 0446)', () => {
  it('nur set_connector_operations nimmt Operationen an (Feld „operations“ oder „upsert“)', () => {
    const mit = AGENT_TOOLS.filter((t) => {
      const props = (t.definition.input_schema as { properties?: Record<string, unknown> })
        .properties;
      return props !== undefined && ('operations' in props || 'upsert' in props);
    }).map((t) => t.definition.name);
    expect(mit).toEqual(['set_connector_operations']);
  });

  describe('set_connector_operations ändert nichts ohne Rückfrage, wo es die Stufe senkt', () => {
    const tool = () => AGENT_TOOLS.find((t) => t.definition.name === 'set_connector_operations')!;
    const ctx = {
      appId: 4,
      username: 'agent',
      runId: 1,
      confirmations: [],
    } as unknown as Parameters<ReturnType<typeof tool>['handler']>[1];
    const mitConnector = (aktiv: boolean) =>
      queryMock.mockImplementation(async (sql: string) => {
        if (/SELECT name, config, is_active FROM app\.application_http_connector/.test(sql))
          return {
            rows: [
              {
                name: 'dienst',
                config: {
                  baseUrl: 'https://api.example.org',
                  auth: { kind: 'none' },
                  operations: [LESEN],
                },
                is_active: aktiv,
              },
            ],
          };
        return { rows: [], rowCount: 0 };
      });
    const updates = () =>
      queryMock.mock.calls.filter(([sql]) =>
        /UPDATE app\.application_http_connector SET config/.test(String(sql))
      );

    it('am eingeschalteten Connector: erst die Rückfrage, kein UPDATE', async () => {
      mitConnector(true);
      const out = await tool().handler(
        { connectorId: 7, upsert: [{ ...LESEN, effect: 'delete', method: 'DELETE' }] },
        ctx
      );
      expect(JSON.parse(String(out))).toMatchObject({
        executed: false,
        confirmationRequired: true,
      });
      expect(updates()).toEqual([]);
    });

    it('am Entwurf: „liest per POST“ bestätigen nur mit Rückfrage', async () => {
      mitConnector(false);
      const out = await tool().handler(
        {
          connectorId: 7,
          upsert: [{ ...LESEN, key: 'suche', method: 'POST', readConfirmed: true }],
        },
        ctx
      );
      expect(JSON.parse(String(out))).toMatchObject({
        executed: false,
        confirmationRequired: true,
      });
      expect(updates()).toEqual([]);
    });

    it('Gegenstück: am Entwurf ohne Bestätigung ändert es sofort (ein Entwurf senkt keine Stufe)', async () => {
      mitConnector(false);
      await tool().handler({ connectorId: 7, upsert: [{ ...LESEN, key: 'neu' }] }, ctx);
      expect(updates()).toHaveLength(1);
    });
  });

  it('update_http_connector an einem eingeschalteten Connector: mitgegebene Operationen bleiben ohne Wirkung', async () => {
    const tool = AGENT_TOOLS.find((t) => t.definition.name === 'update_http_connector')!;
    const out = await tool.handler(
      {
        appId: 4,
        connectorId: 7,
        name: 'dienst-neu',
        operations: [{ ...LESEN, effect: 'delete', method: 'DELETE' }],
        config: { operations: [] },
      },
      { appId: 4, username: 'agent', runId: 1, confirmations: [] } as unknown as Parameters<
        typeof tool.handler
      >[1]
    );
    expect(JSON.parse(out)).toMatchObject({ updated: true });
    const update = queryMock.mock.calls.find(([sql]) =>
      /UPDATE app\.application_http_connector SET name/.test(String(sql))
    );
    const config = JSON.parse(String((update?.[1] as unknown[])[1])) as { operations: unknown };
    expect(config.operations).toEqual([expect.objectContaining({ key: 'liste', effect: 'read' })]);
  });
});
