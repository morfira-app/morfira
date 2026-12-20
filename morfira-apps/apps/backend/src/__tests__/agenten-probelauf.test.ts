import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';

/**
 * Dry run and recipes (Apps ADR 0595, Core ADR-114).
 *
 * The promises:
 * - The test run of the workspace becomes a dry run only on request (`probe: true`) — and then
 *   Core is told so; nothing else starts a dry run: a step or an element that ran "dry" would
 *   silently do nothing.
 * - Only whoever may edit the agent may test it, dry or not.
 * - The recipes are complete, and what a model reads of them is English.
 */

const queryMock = vi.fn(async (sql: unknown, params?: unknown[]) => {
  const s = String(sql);
  if (s.includes('SELECT id FROM app.application WHERE slug')) {
    return { rows: params?.[0] === 'dach' ? [{ id: 3 }] : [] };
  }
  if (s.includes('FROM app.application_user_role WHERE app_id')) {
    return { rows: params?.[0] === 3 && params?.[1] === 'carla' ? [{ role: 'admin' }] : [] };
  }
  return { rows: [], rowCount: 0 };
});
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
vi.mock('../services/audit-service.js', () => ({ audit: vi.fn(), logAudit: vi.fn() }));
vi.mock('../services/ai/ai-budget.js', async (orig) => ({
  ...(await orig<typeof import('../services/ai/ai-budget.js')>()),
  assertWithinAiBudget: vi.fn(async () => undefined),
}));
vi.mock('../services/ai/ai-usage.js', async (orig) => ({
  ...(await orig<typeof import('../services/ai/ai-usage.js')>()),
  recordAiUsage: vi.fn(async () => undefined),
}));

const MAHNWESEN = {
  name: 'mahnwesen',
  parent: null,
  model: 'lokal',
  profile: '',
  active: true,
  paused: false,
  responsible: 'anna',
  app_slug: 'dach',
  is_template: false,
  template_of: null,
  owner: null,
  expires_at: null,
  heartbeat_enabled: false,
  heartbeat_cron: null,
  has_output_schema: false,
  output_schema: {},
  tools: [],
  mcp_servers: [],
  playbook_suggestion: false,
};

const coreAufrufe: Array<{ pfad: string; o: Record<string, unknown> }> = [];
const LAUF_EIGEN = '11111111-1111-4111-8111-111111111111';
const LAUF_GESTARTET = '22222222-2222-4222-8222-222222222222';
const LAUF_FREMD = '33333333-3333-4333-8333-333333333333';
vi.mock('../services/ai/core-agenten.js', async (orig) => {
  const echt = await orig<typeof import('../services/ai/core-agenten.js')>();
  const coreAgenten = vi.fn(async (pfad: string, o: Record<string, unknown> = {}) => {
    coreAufrufe.push({ pfad, o });
    // A booked run (Core ADR-116): whose it is and who oversees it.
    if (pfad === `/agent-runs/${LAUF_EIGEN}`) {
      return { agent: 'mahnwesen', responsible: 'anna', started_by: null };
    }
    if (pfad === `/agent-runs/${LAUF_GESTARTET}`) {
      return { agent: 'mahnwesen', responsible: 'anna', started_by: 'dora' };
    }
    if (pfad === `/agent-runs/${LAUF_FREMD}`) {
      return { agent: 'anderer', responsible: 'bernd', started_by: 'bernd' };
    }
    return {
      run_id: 'lauf-1',
      answer: 'Ich hätte zwei Mahnungen entworfen.',
      finish_reason: 'stop',
      agent_path: ['mahnwesen'],
      tool_calls: [],
      usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 15 },
      output_valid: null,
      output_error: null,
      approvals: [],
      dry_run: true,
      dry_actions: [
        {
          agent: 'mahnwesen',
          tool: 'email_send',
          arguments: { to: 'meier@example.org' },
          category: 'external_write',
          needs_approval: true,
        },
      ],
    };
  });
  return {
    ...echt,
    listeAgenten: vi.fn(async () => ({ agents_enabled: true, agents: [MAHNWESEN] })),
    coreAgenten,
    // The real `starteAgent` calls the module's own `coreAgenten`; rebuilt here on the mock so the
    // body that reaches Core is visible.
    starteAgent: vi.fn(async (name: string, o: Record<string, unknown>) =>
      coreAgenten(echt.laufPfad(name, o['dryRun'] === true), {
        method: 'POST',
        body: {
          question: o['question'],
          variables: o['variables'] ?? {},
          mode: 'wait',
          ...(o['wiederholt'] ? { retry_of: o['wiederholt'] } : {}),
        },
        person: o['person'],
      })
    ),
  };
});

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const { AGENTEN_REZEPTE } = await import('../services/ai/agenten-rezepte.js');

const token = (username: string, isAdmin = false) =>
  `Bearer ${signToken({
    userId: isAdmin ? 1 : 7,
    username,
    displayName: username,
    domain: 'morfira',
    roles: isAdmin ? ['admin'] : ['user'],
    isAdmin,
    isSuperAdmin: false,
  })}`;

beforeEach(() => {
  coreAufrufe.length = 0;
});

const teste = (wer: string, admin: boolean, body: Record<string, unknown>) =>
  request(createApp())
    .post('/api/agenten/mahnwesen/test')
    .set('Authorization', token(wer, admin))
    .send(body);
const laeufe = () => coreAufrufe.filter((a) => /\/(dry-)?run$/.test(a.pfad));
const laufPfade = () => laeufe().map((a) => a.pfad);

describe('POST /api/agenten/:name/test — dry run', () => {
  it('starts it on the path of the dry run, and returns what was recorded', async () => {
    const res = await teste('root', true, { question: 'Mahnlauf', probe: true });
    expect(res.status).toBe(200);
    expect(laufPfade()).toEqual(['/agents/mahnwesen/dry-run']);
    // The switch is the path alone: a field in the body would be ignored by an older Core.
    expect(laeufe()[0]!.o['body']).toEqual({ question: 'Mahnlauf', variables: {}, mode: 'wait' });
    expect(res.body.data.dry_run).toBe(true);
    expect(res.body.data.dry_actions).toEqual([
      expect.objectContaining({ tool: 'email_send', needs_approval: true }),
    ]);
  });

  it('is an ordinary run without the request for a dry one', async () => {
    await teste('root', true, { question: 'Mahnlauf' });
    expect(laufPfade()).toEqual(['/agents/mahnwesen/run']);
    coreAufrufe.length = 0;
    // Only the literal `true` counts — a truthy string must not start a rehearsal by accident.
    await teste('root', true, { question: 'Mahnlauf', probe: 'ja' });
    expect(laufPfade()).toEqual(['/agents/mahnwesen/run']);
  });

  it('only for whoever may edit the agent — the manager of its app, not a stranger', async () => {
    expect((await teste('carla', false, { question: 'x', probe: true })).status).toBe(200);
    coreAufrufe.length = 0;
    const fremd = await teste('bernd', false, { question: 'x', probe: true });
    expect(fremd.status).toBe(404);
    expect(laeufe()).toHaveLength(0);
  });

  it('nothing but the test run of the workspace can start a dry run', () => {
    // A workflow step or a page element that ran "dry" would look like a run and do nothing.
    const src = resolve(import.meta.dirname, '..');
    const dateien = (dir: string): string[] =>
      readdirSync(dir).flatMap((n) => {
        const p = join(dir, n);
        if (statSync(p).isDirectory()) return n === '__tests__' ? [] : dateien(p);
        return n.endsWith('.ts') ? [p] : [];
      });
    const lies = (datei: string) => readFileSync(join(src, datei), 'utf8');
    // The path of a run is built in one place, and only two callers can ask it for a dry one.
    const nutzen = dateien(src)
      .filter((p) => /\blaufPfad\(/.test(readFileSync(p, 'utf8')))
      .map((p) => p.slice(src.length + 1))
      .sort();
    expect(nutzen).toEqual(['services/ai/agenten-strom.ts', 'services/ai/core-agenten.ts']);
    // …and those two are asked for one only by the test route. (`dryRun` alone says nothing:
    // actions and connectors have a rehearsal of their own that starts no agent.)
    const starter = /\b(starteAgent|streamWeiterreichen)\(/g;
    const mitProbe: string[] = [];
    for (const p of dateien(src)) {
      const text = readFileSync(p, 'utf8');
      for (const treffer of text.matchAll(starter)) {
        const aufruf = text.slice(treffer.index, treffer.index + 400);
        if (/^\w+\(\s*(name: string|\n\s*req: Request)/.test(aufruf)) continue; // the definition
        if (/\b(dryRun|probe)\b/.test(aufruf)) mitProbe.push(p.slice(src.length + 1));
      }
    }
    expect([...new Set(mitProbe)]).toEqual(['routes/agenten.ts']);
    // Never as a field: an older Core would ignore it and run for real.
    expect(lies('services/ai/core-agenten.ts')).not.toMatch(/dry_run: true/);
    expect(lies('services/ai/agenten-strom.ts')).not.toMatch(/dry_run/);
  });
});

describe('a Core that does not know dry runs', () => {
  it('builds the path in one place', async () => {
    const { laufPfad, keinProbelauf } = await import('../services/ai/core-agenten.js');
    expect(laufPfad('mahn wesen', false)).toBe('/agents/mahn%20wesen/run');
    expect(laufPfad('mahn wesen', true)).toBe('/agents/mahn%20wesen/dry-run');
    const fehler = keinProbelauf();
    expect([fehler.statusCode, fehler.code]).toEqual([409, 'CORE_OUTDATED']);
  });
});

describe('POST /api/agenten/:name/test — repeat a run (Core ADR-116, ADR 0596)', () => {
  it('books the first run as predecessor', async () => {
    const res = await teste('root', true, {
      question: 'Mahnlauf, freundlicher',
      wiederholt: LAUF_EIGEN,
    });
    expect(res.status).toBe(200);
    expect(laeufe()[0]!.o['body']).toMatchObject({ retry_of: LAUF_EIGEN });
  });

  it('whoever oversees the run may repeat it — without being allowed to edit the agent', async () => {
    // anna is responsible for the agent but no manager of its app: no test run …
    expect((await teste('anna', false, { question: 'x' })).status).toBe(403);
    // … but she may restate the task of a run she answers for.
    expect((await teste('anna', false, { question: 'x', wiederholt: LAUF_EIGEN })).status).toBe(
      200
    );
    // The starter of a run may repeat that one.
    expect((await teste('dora', false, { question: 'x', wiederholt: LAUF_GESTARTET })).status).toBe(
      200
    );
    expect((await teste('dora', false, { question: 'x', wiederholt: LAUF_EIGEN })).status).toBe(
      404
    );
  });

  it('a run of another agent does not exist here, for anyone', async () => {
    coreAufrufe.length = 0;
    const res = await teste('root', true, { question: 'x', wiederholt: LAUF_FREMD });
    expect(res.status).toBe(404);
    expect(laeufe()).toHaveLength(0);
  });
});

describe('GET /api/agenten/rezepte', () => {
  it('delivers the recipes to every signed-in person', async () => {
    const res = await request(createApp())
      .get('/api/agenten/rezepte')
      .set('Authorization', token('bernd'));
    expect(res.status).toBe(200);
    expect(res.body.data.map((r: { key: string }) => r.key)).toEqual([
      'mahnlauf',
      'bestellvorschlag',
      'wochenbericht',
    ]);
    expect((await request(createApp()).get('/api/agenten/rezepte')).status).toBe(401);
  });

  it('every recipe is complete and creatable', () => {
    for (const r of AGENTEN_REZEPTE) {
      // The name must pass the rule of the create route.
      expect(r.name, r.key).toMatch(/^[a-z0-9][a-z0-9-]{1,40}$/);
      expect(r.profile_md.length, r.key).toBeGreaterThan(40);
      expect(r.playbook_md.split('\n').length, r.key).toBeGreaterThanOrEqual(3);
      expect(r.cron.trim().split(/\s+/), r.key).toHaveLength(5);
    }
    expect(new Set(AGENTEN_REZEPTE.map((r) => r.key)).size).toBe(AGENTEN_REZEPTE.length);
    expect(new Set(AGENTEN_REZEPTE.map((r) => r.name)).size).toBe(AGENTEN_REZEPTE.length);
  });

  it('what a model reads is English (Core ADR-112)', () => {
    const deutsch = /[äöüÄÖÜß]|\b(der|die|das|und|nicht|eine[rnms]?|für|mit|Rechnung(en)?)\b/;
    for (const r of AGENTEN_REZEPTE) {
      expect(`${r.profile_md}\n${r.playbook_md}`, r.key).not.toMatch(deutsch);
    }
  });

  it('a recipe that writes into the app does so only as a proposal', () => {
    // Writing into Morfira's data goes through a proposal a human accepts (ADR 0422) — a recipe
    // must not teach an agent to run an action itself.
    for (const r of AGENTEN_REZEPTE) {
      expect(`${r.profile_md}\n${r.playbook_md}`, r.key).not.toMatch(/apps_run_action/);
    }
  });
});
