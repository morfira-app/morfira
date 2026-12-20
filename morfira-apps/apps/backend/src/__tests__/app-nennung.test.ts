import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Guard for ADR 0563 (H10): an assistant that the person does not ask from within an app knows
 * no abbreviation. It may name the app by display name if that is unambiguous; if it does not find it,
 * the error names the person's apps — instead of “nicht freigegeben” (not released), which is not true.
 */

let apps: Array<{ id: number; slug: string; name: string }> = [];
let rollen: Record<number, string> = {};
const queryMock = vi.fn(async (sql: string, params: unknown[] = []) => {
  if (sql.includes('FROM app.application WHERE slug'))
    return { rows: apps.filter((a) => a.slug === params[0]) };
  if (sql.includes('application_rename')) return { rows: [] };
  if (sql.includes('lower(name) = lower($1)'))
    return {
      rows: apps.filter((a) => a.name.toLowerCase() === String(params[0]).toLowerCase()),
    };
  if (sql.includes('JOIN app.application_user_role'))
    return { rows: apps.filter((a) => a.id in rollen) };
  if (sql.includes('FROM app.application_user_role'))
    return { rows: rollen[params[0] as number] ? [{ role: rollen[params[0] as number] }] : [] };
  if (sql.includes("key = 'AGENT_TOOLS_ENABLED'")) return { rows: [{ value: 'true' }] };
  return { rows: [] };
});
vi.mock('../db/pool.js', () => ({
  pool: { query: queryMock, on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { resolveOptInApp, optInError } = await import('../mcp/opt-in.js');

const ANNA = {
  id: 7,
  name: 'core-im-auftrag',
  scopes: ['records:read'],
  appIds: [],
  fachrolle: null,
  verantwortlich: 'anna',
  person: 'anna',
  imAuftrag: true as const,
};
const text = (r: { content: Array<{ text: string }> }) => r.content[0]!.text;

beforeEach(() => {
  apps = [
    { id: 1, slug: 'dach', name: 'Dachdeckerei Lindner (Demo)' },
    { id: 2, slug: 'elektro', name: 'Elektro Schmidt' },
    { id: 3, slug: 'geheim', name: 'Geheimprojekt' },
  ];
  rollen = { 1: 'editor', 2: 'viewer' };
});

describe('Die App beim Namen nennen (H10)', () => {
  it('der eindeutige Anzeigename führt zur App — gleich in welcher Schreibweise', async () => {
    expect(await resolveOptInApp('Dachdeckerei Lindner (Demo)', ANNA as never)).toEqual({
      ok: true,
      id: 1,
    });
    expect(await resolveOptInApp('dachdeckerei lindner (demo)', ANNA as never)).toEqual({
      ok: true,
      id: 1,
    });
  });

  it('ein mehrdeutiger Name zählt nicht', async () => {
    apps.push({ id: 4, slug: 'dach2', name: 'Dachdeckerei Lindner (Demo)' });
    const r = await resolveOptInApp('Dachdeckerei Lindner (Demo)', ANNA as never);
    expect(r.ok).toBe(false);
  });

  it('eine App ohne Rolle bleibt verschlossen — auch beim Namen', async () => {
    const r = await resolveOptInApp('Geheimprojekt', ANNA as never);
    expect(r).toMatchObject({ ok: false, reason: 'forbidden' });
  });
});

describe('Der Fehler nennt die Apps der Person', () => {
  it('mit Kürzel und Namen, ohne fremde Apps zu verraten', async () => {
    const r = await resolveOptInApp('Dachdeckerei', ANNA as never);
    expect(r.ok).toBe(false);
    if (r.ok) return;
    const meldung = text(optInError('Dachdeckerei', r.reason, r.apps));
    expect(meldung).toContain('dach ("Dachdeckerei Lindner (Demo)")');
    expect(meldung).toContain('elektro ("Elektro Schmidt")');
    expect(meldung).not.toContain('geheim');
    expect(meldung).not.toContain('not released');
  });

  it('ein Zugang ohne Person bekommt keine Liste', async () => {
    const fremd = { ...ANNA, person: null, imAuftrag: undefined, appIds: [2] };
    const r = await resolveOptInApp('dach', fremd as never);
    expect(r).toEqual({ ok: false, reason: 'forbidden' });
    if (r.ok) return;
    expect(text(optInError('dach', r.reason, r.apps))).toContain('not released');
  });
});
