import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * Core agents in Morfira (ADR 0510): the permission rules (E2), the oversight's view of
 * approvals and runs (responsible person, starter, admin) and who may decide.
 */

const coreAgentenMock = vi.fn();
vi.mock('../services/ai/core-agenten.js', async (orig) => {
  const echt = await orig<typeof import('../services/ai/core-agenten.js')>();
  return { ...echt, coreAgenten: coreAgentenMock };
});
vi.mock('../db/pool.js', () => ({ pool: { query: vi.fn(), on: vi.fn() } }));

const { darfAgentBearbeiten, beaufsichtigt } = await import('../services/ai/core-agenten.js');
const { agentenAufsicht, agentenFreigabeEntscheiden, agentenLaufAbbrechen, agentenNotAus } =
  await import('../services/aufsicht-agenten.js');

const anna = { username: 'anna', isAdmin: false };
const bernd = { username: 'bernd', isAdmin: false };
const admin = { username: 'root', isAdmin: true };

function freigabe(id: string, payload: Record<string, unknown>) {
  return {
    id,
    requester: 'mahnwesen',
    action_type: 'email_send',
    payload,
    status: 'pending',
    decided_by: null,
    expires_at: null,
    created_at: null,
    result: null,
  };
}

describe('Rechte am Agenten (E2 gestaffelt)', () => {
  const rolle = (r: Record<string, 'admin' | 'editor' | 'viewer'>) => async (slug: string) =>
    r[slug] ?? null;

  it('der Admin bearbeitet jeden Agenten', async () => {
    expect(await darfAgentBearbeiten({ app_slug: null, owner: null }, admin, rolle({}))).toBe(true);
  });

  it('der App-Verwalter nur die Agenten seiner App, nie einen der Instanz', async () => {
    const r = rolle({ dach: 'admin', laden: 'editor' });
    expect(await darfAgentBearbeiten({ app_slug: 'dach', owner: null }, anna, r)).toBe(true);
    expect(await darfAgentBearbeiten({ app_slug: 'laden', owner: null }, anna, r)).toBe(false);
    expect(await darfAgentBearbeiten({ app_slug: null, owner: null }, anna, r)).toBe(false);
  });

  it('einen persönlichen Agenten nur seine Besitzerin — auch nicht der App-Verwalter', async () => {
    const r = rolle({ dach: 'admin' });
    expect(await darfAgentBearbeiten({ app_slug: 'dach', owner: 'anna' }, anna, r)).toBe(true);
    expect(await darfAgentBearbeiten({ app_slug: 'dach', owner: 'bernd' }, anna, r)).toBe(false);
  });

  it('beaufsichtigen: Verantwortlicher, Starter, Admin', () => {
    expect(beaufsichtigt({ responsible: 'anna', started_by: null }, anna)).toBe(true);
    expect(beaufsichtigt({ responsible: null, started_by: 'anna' }, anna)).toBe(true);
    expect(beaufsichtigt({ responsible: 'bernd', started_by: 'bernd' }, anna)).toBe(false);
    expect(beaufsichtigt({ responsible: null, started_by: null }, admin)).toBe(true);
  });
});

describe('Agenten in der Aufsicht (Phase 3)', () => {
  beforeEach(() => {
    // A block instead of an expression: if `beforeEach` returned the mock function, Vitest would call it
    // as a cleanup hook.
    coreAgentenMock.mockReset();
  });

  function core(
    freigaben: unknown[],
    laeufe: unknown[] = [],
    an = true,
    ungewiss: unknown[] = [],
    fragen: unknown[] = []
  ) {
    coreAgentenMock.mockImplementation(async (pfad: string) => {
      if (pfad === '/agent-questions?status=open') return fragen;
      if (pfad === '/approvals?status=uncertain') return ungewiss;
      if (pfad.startsWith('/approvals?')) return freigaben;
      if (pfad === '/agent-runs') return { agents_enabled: an, runs: laeufe };
      return { status: 'executed', id: 'x', action_type: 'email_send' };
    });
  }

  it('zeigt nur, was die Person verantwortet oder gestartet hat — entscheiden darf nur der Verantwortliche', async () => {
    core([
      freigabe('1', { responsible: 'anna' }),
      freigabe('2', { responsible: 'bernd', started_by: 'anna' }),
      freigabe('3', { responsible: 'bernd' }),
    ]);
    const sicht = await agentenAufsicht(anna);
    expect(sicht.verfuegbar).toBe(true);
    expect(sicht.freigaben.map((f) => [f.id, f.darfEntscheiden])).toEqual([
      ['1', true],
      ['2', false],
    ]);
  });

  it('der Admin sieht alles und darf alles entscheiden', async () => {
    core([freigabe('3', { responsible: 'bernd' })]);
    const sicht = await agentenAufsicht(admin);
    expect(sicht.freigaben.map((f) => f.darfEntscheiden)).toEqual([true]);
  });

  it('ohne Core ist die Sicht leer — kein Fehler', async () => {
    const { AppError } = await import('../middleware/error-handler.js');
    coreAgentenMock.mockRejectedValue(new AppError(409, 'CORE_NOT_CONNECTED', 'kein Core'));
    expect(await agentenAufsicht(anna)).toEqual({
      verfuegbar: false,
      agentsEnabled: true,
      freigaben: [],
      ungewiss: [],
      rueckfragen: [],
      laufen: [],
    });
  });

  it('ungewisse Freigaben (Core ADR-106) sieht nur, wer sie erteilt hat — sie zählen als offen', async () => {
    core([], [], true, [
      {
        ...freigabe('7', { responsible: 'anna' }),
        status: 'uncertain',
        decided_by: 'morfira:anna',
      },
      {
        ...freigabe('8', { responsible: 'anna' }),
        status: 'uncertain',
        decided_by: 'morfira:bernd',
      },
    ]);
    const sicht = await agentenAufsicht(anna);
    expect(sicht.ungewiss.map((f) => f.id)).toEqual(['7']);
    const { offeneAgentenFreigaben, agentenFreigabeKlaeren } =
      await import('../services/aufsicht-agenten.js');
    expect(await offeneAgentenFreigaben(anna)).toBe(1);
    await agentenFreigabeKlaeren('7', false, anna);
    expect(coreAgentenMock).toHaveBeenLastCalledWith('/approvals/7/resolve', {
      method: 'POST',
      body: { happened: false },
      person: 'anna',
    });
  });

  it('entscheiden: fremd → 404 (kein Orakel), nur gestartet → 403, verantwortet → an den Core', async () => {
    core([
      freigabe('2', { responsible: 'bernd', started_by: 'anna' }),
      freigabe('3', { responsible: 'bernd' }),
    ]);
    await expect(agentenFreigabeEntscheiden('3', true, anna)).rejects.toMatchObject({
      statusCode: 404,
    });
    await expect(agentenFreigabeEntscheiden('2', true, anna)).rejects.toMatchObject({
      statusCode: 403,
    });
    await agentenFreigabeEntscheiden('3', true, bernd);
    expect(coreAgentenMock).toHaveBeenLastCalledWith('/approvals/3/decide', {
      method: 'POST',
      body: { approve: true },
      person: 'bernd',
    });
  });

  it('mit Korrektur (Core ADR-116): die Argumente reisen mit, nur wer entscheiden darf', async () => {
    core([
      freigabe('2', { responsible: 'bernd', started_by: 'anna' }),
      freigabe('3', { responsible: 'bernd' }),
    ]);
    await expect(
      agentenFreigabeEntscheiden('2', true, anna, { text: 'anders' })
    ).rejects.toMatchObject({ statusCode: 403 });
    await agentenFreigabeEntscheiden('3', true, bernd, { text: 'Mahnung an Meier GmbH' });
    expect(coreAgentenMock).toHaveBeenLastCalledWith('/approvals/3/decide', {
      method: 'POST',
      body: { approve: true, arguments: { text: 'Mahnung an Meier GmbH' } },
      person: 'bernd',
    });
  });

  function frage(id: string, responsible: string, started_by: string | null = null) {
    return {
      id,
      agent: 'mahnwesen',
      run_id: `r-${id}`,
      question: 'Stufe 1 oder 2?',
      choices: ['Stufe 1', 'Stufe 2'],
      responsible,
      started_by,
      status: 'open',
      answer: null,
      answered_by: null,
      answered_at: null,
      followup_run_id: null,
      expires_at: null,
      created_at: null,
    };
  }

  it('Rückfragen (Core ADR-117): sehen wie Freigaben, antworten nur der Verantwortliche — sie zählen als offen', async () => {
    core(
      [],
      [],
      true,
      [],
      [frage('q1', 'anna'), frage('q2', 'bernd', 'anna'), frage('q3', 'bernd')]
    );
    const sicht = await agentenAufsicht(anna);
    expect(sicht.rueckfragen.map((q) => [q.id, q.darfAntworten])).toEqual([
      ['q1', true],
      ['q2', false],
    ]);
    const { offeneAgentenFreigaben, agentenRueckfrageBeantworten } =
      await import('../services/aufsicht-agenten.js');
    expect(await offeneAgentenFreigaben(anna)).toBe(1);
    expect((await agentenAufsicht(admin)).rueckfragen.map((q) => q.darfAntworten)).toEqual([
      true,
      true,
      true,
    ]);
    await expect(agentenRueckfrageBeantworten('q3', 'Stufe 1', anna)).rejects.toMatchObject({
      statusCode: 404,
    });
    await expect(agentenRueckfrageBeantworten('q2', 'Stufe 1', anna)).rejects.toMatchObject({
      statusCode: 403,
    });
    await agentenRueckfrageBeantworten('q1', 'Stufe 2', anna);
    expect(coreAgentenMock).toHaveBeenLastCalledWith('/agent-questions/q1/answer', {
      method: 'POST',
      body: { answer: 'Stufe 2' },
      person: 'anna',
    });
  });

  it('ein Core ohne Rückfragen (vor ADR-117) lässt die Aufsicht stehen', async () => {
    const { AppError } = await import('../middleware/error-handler.js');
    coreAgentenMock.mockImplementation(async (pfad: string) => {
      if (pfad === '/agent-questions?status=open') {
        throw new AppError(409, 'CORE_OUTDATED', 'alt');
      }
      if (pfad.startsWith('/approvals?')) return [freigabe('1', { responsible: 'anna' })];
      return { agents_enabled: true, runs: [] };
    });
    const sicht = await agentenAufsicht(anna);
    expect(sicht.verfuegbar).toBe(true);
    expect(sicht.freigaben).toHaveLength(1);
    expect(sicht.rueckfragen).toEqual([]);
  });

  it('abbrechen nur, was man beaufsichtigt', async () => {
    core([], [{ run_id: 'r1', agent: 'a', responsible: 'bernd', started_by: 'bernd' }]);
    await expect(agentenLaufAbbrechen('r1', anna)).rejects.toMatchObject({ statusCode: 404 });
    await agentenLaufAbbrechen('r1', bernd);
    expect(coreAgentenMock).toHaveBeenLastCalledWith('/agent-runs/r1/cancel', {
      method: 'POST',
      person: 'bernd',
    });
  });

  it('den Not-Aus nur Administratoren', async () => {
    core([]);
    await expect(agentenNotAus(false, anna)).rejects.toMatchObject({ statusCode: 403 });
    coreAgentenMock.mockResolvedValue({ agents_enabled: false, cancelled: 2 });
    expect(await agentenNotAus(false, admin)).toEqual({ agentsEnabled: false, cancelled: 2 });
  });
});
