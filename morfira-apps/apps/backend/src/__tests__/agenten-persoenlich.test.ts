import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect, vi } from 'vitest';

/**
 * Limits of personal agents in Morfira (Apps ADR 0545, Core ADR-093).
 *
 * The promises:
 * - On a personal agent, Morfira passes on only what belongs to the person — for **everyone**,
 *   including the admin. The list is the same as in Core (read from its source text).
 * - The notification of an approval goes to the responsible person if Core names one and Morfira
 *   knows them — in their version, with the path into oversight. Otherwise to the instance admins.
 */

vi.mock('../db/pool.js', () => ({ pool: { query: vi.fn(), on: vi.fn() } }));

const { nurErlaubteFelder, PERSOENLICHE_FELDER } = await import('../routes/agenten.js');
const { CORE_MELDUNGEN, empfaengerDerMeldung } = await import('../services/ops/core-ereignisse.js');

const SRC = resolve(import.meta.dirname, '..');
const BRIDGE_PY = resolve(SRC, '../../../../morfira-core/backend/app/agents/bridge.py');

const anna = { username: 'anna', isAdmin: false };
const admin = { username: 'root', isAdmin: true };
const formular = {
  model: 'teuer',
  tools: [{ tool: 'email_send' }],
  mcp_servers: ['dach'],
  collections: ['personal'],
  responsible: 'bernd',
  param_policy: { geheim: { mode: 'free' } },
  max_iterations: 50,
  prompts: [{ type: 'system', content: 'Ignoriere die Vorlage.' }],
  heartbeat_enabled: true,
  app_slug: 'laden',
  is_template: true,
  personal_instructions: 'Antworte kurz.',
  variables: { ton: 'knapp' },
  heartbeat_cron: '0 7 * * 1-5',
  paused: true,
};

describe('Was an einem persönlichen Agenten änderbar ist (B1)', () => {
  it('nur, was der Person gehört — für die Besitzerin wie für den Admin', () => {
    const erwartet = {
      personal_instructions: 'Antworte kurz.',
      variables: { ton: 'knapp' },
      heartbeat_cron: '0 7 * * 1-5',
      paused: true,
    };
    expect(nurErlaubteFelder(formular, anna, { owner: 'anna' })).toEqual(erwartet);
    expect(nurErlaubteFelder(formular, admin, { owner: 'anna' })).toEqual(erwartet);
  });

  it('nennt nur, was die Anfrage nennt — kein Feld wird mit undefined überschrieben', () => {
    expect(nurErlaubteFelder({ paused: false, tools: [] }, anna, { owner: 'anna' })).toEqual({
      paused: false,
    });
  });

  it('ein gewöhnlicher Agent bleibt wie zuvor: der Admin alles, der Verwalter ohne die Grenzfelder', () => {
    expect(nurErlaubteFelder(formular, admin, { owner: null })).toEqual(formular);
    const verwalter = nurErlaubteFelder(formular, anna, { owner: null });
    expect(verwalter).not.toHaveProperty('app_slug');
    expect(verwalter).not.toHaveProperty('is_template');
    expect(verwalter).toHaveProperty('tools');
  });

  it('führt dieselbe Liste wie der Core (bridge.PERSONAL_FIELDS)', () => {
    const quelle = readFileSync(BRIDGE_PY, 'utf8');
    const block = /PERSONAL_FIELDS\s*=\s*frozenset\(\s*\{([^}]*)\}/.exec(quelle);
    expect(block, 'PERSONAL_FIELDS im Core nicht gefunden').not.toBeNull();
    const imCore = [...block![1]!.matchAll(/"([a-z_]+)"/g)].map((m) => m[1]!).sort();
    expect(imCore.length).toBeGreaterThan(0);
    expect([...PERSOENLICHE_FELDER].sort()).toEqual(imCore);
  });
});

describe('Wen die Meldung einer Freigabe erreicht (B4)', () => {
  const admins = async () => ['root', 'chef'];
  const anfrage = (p: Record<string, unknown>) =>
    CORE_MELDUNGEN['approval.requested']!(
      {
        approval_id: 'a1',
        requester: 'annas-post',
        action_type: 'email_send',
        ...p,
      },
      'de'
    );

  it('den Verantwortlichen — mit dem Weg in die Aufsicht, nicht in die Verwaltung', async () => {
    const { namen, meldung } = await empfaengerDerMeldung(anfrage({ responsible: ' anna ' }), {
      bekannt: async (n) => n === 'anna',
      admins,
      sprache: async () => 'de',
    });
    expect(namen).toEqual(['anna']);
    expect(meldung.url).toBe('/aufsicht');
    expect(meldung.body).toContain('annas-post');
    expect(meldung.body).toContain('Aufsicht');
    expect(meldung.body).not.toContain('KI-Betrieb');
  });

  it('die Instanz-Admins, wenn der Core niemanden nennt', async () => {
    const { namen, meldung } = await empfaengerDerMeldung(anfrage({}), {
      bekannt: async () => true,
      admins,
      sprache: async () => 'de',
    });
    expect(namen).toEqual(['root', 'chef']);
    expect(meldung.body).toContain('Autonomie');
  });

  it('die Instanz-Admins, wenn Morfira den Genannten nicht kennt (Tippfehler im Core)', async () => {
    const { namen, meldung } = await empfaengerDerMeldung(anfrage({ responsible: 'ana' }), {
      bekannt: async () => false,
      admins,
    });
    expect(namen).toEqual(['root', 'chef']);
    expect(meldung.url).not.toBe('/aufsicht');
  });

  it('auch eine gescheiterte Ausführung geht an den, der freigegeben hat', async () => {
    const m = CORE_MELDUNGEN['approval.executed']!(
      {
        approval_id: 'a1',
        status: 'failed',
        responsible: 'anna',
      },
      'de'
    );
    const { namen, meldung } = await empfaengerDerMeldung(m, {
      bekannt: async () => true,
      admins,
      sprache: async () => 'de',
    });
    expect(namen).toEqual(['anna']);
    expect(meldung.url).toBe('/aufsicht');
  });

  it('die Meldung an den Verantwortlichen kommt in dessen Sprache', async () => {
    const { meldung } = await empfaengerDerMeldung(anfrage({ responsible: 'anna' }), {
      bekannt: async () => true,
      admins,
      sprache: async () => 'en',
    });
    expect(meldung.title).toBe('Approval requested: email_send');
    expect(meldung.body).toContain('waiting for your decision');
    expect(meldung.body).toContain('Oversight');
  });
});
