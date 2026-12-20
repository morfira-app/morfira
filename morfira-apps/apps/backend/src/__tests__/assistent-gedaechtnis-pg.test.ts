import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * **Memory and conversation threads against a real database** (ADR 0551). For an
 * entry Core knows only the run; which conversation it belongs to, Morfira reads from the threads' evidence
 * (`messages[].lauf.runId`) — a JSONB query that only Postgres can check. What is demonstrated:
 *
 * - the origin names the thread of the person's **own** conversations with the assistant, never a foreign one
 *   and never a thread of another kind;
 * - “vergiss dieses Gespräch” (forget this conversation) names exactly its runs — and for a foreign thread none;
 * - account deletion takes along the conversations with the assistant and the state of “Today”, and
 *   nothing else.
 *
 * Core is stubbed. Runs only with `TEST_PG_URL` (throwaway DB, name with `test`/`wegwerf`).
 */

const URL = process.env['TEST_PG_URL'];

const halter: { db?: pg.Pool } = {};
vi.mock('../db/pool.js', () => {
  const p = {
    query: (sql: string, params?: unknown[]) => halter.db!.query(sql, params),
    connect: () => halter.db!.connect(),
    on: () => undefined,
  };
  return { pool: p, ddlPool: p, queryReadOnly: vi.fn() };
});

const core = vi.hoisted(() => ({
  aufrufe: [] as Array<{ pfad: string; person: string | null; body: unknown }>,
  antwort: (() => ({})) as (pfad: string) => unknown,
}));
vi.mock('../services/ai/core-agenten.js', async (orig) => ({
  ...(await orig<object>()),
  coreAgenten: vi.fn(async (pfad: string, o: { person?: string | null; body?: unknown } = {}) => {
    core.aufrufe.push({ pfad, person: o.person ?? null, body: o.body });
    return core.antwort(pfad);
  }),
}));

const { gedaechtnis, vergessen } = await import('../services/assistent-gedaechtnis.js');
const { raeumePersonAuf } = await import('../services/assistent-aufraeumen.js');
const { auskunft, allesLoeschen, TABELLEN_DER_PERSON } =
  await import('../services/assistent-auskunft.js');

describe.skipIf(!URL)('Mein Gedächtnis und die Fäden (Postgres)', () => {
  const marke = Date.now();
  const anna = `anna-${marke}`;
  const bernd = `bernd-${marke}`;
  const sql = (text: string, params: unknown[] = []) => halter.db!.query(text, params);
  let annasFaden = 0;
  let annasZweiter = 0;
  let berndsFaden = 0;
  let annasAnwenderFaden = 0;

  const faden = async (wer: string, art: string, titel: string, laeufe: Array<string | null>) =>
    (
      await sql(
        `INSERT INTO app.ai_conversation (username, kind, title, messages)
         VALUES ($1, $2, $3, $4) RETURNING id`,
        [
          wer,
          art,
          titel,
          JSON.stringify(
            laeufe.flatMap((runId) => [
              { role: 'user', content: 'Frage' },
              // A contribution without a run (aborted) carries `lauf: { runId: null }` or none at all.
              { role: 'assistant', content: 'Antwort', lauf: { runId, ausgang: 'stop' } },
            ])
          ),
        ]
      )
    ).rows[0].id as number;
  const eintrag = (id: string, lauf: string | null) => ({
    id,
    content: `Eintrag ${id}`,
    kind: 'user_pref',
    source_kind: lauf ? 'run' : 'person',
    source_ref: lauf,
    source_label: null,
    evidence: null,
    created_at: null,
    updated_at: null,
  });
  const faeden = async (wer: string) =>
    (
      await sql('SELECT id, kind FROM app.ai_conversation WHERE username = $1 ORDER BY id', [wer])
    ).rows.map((r) => `${r.kind}:${r.id}`);

  beforeAll(async () => {
    if (!/test|wegwerf/.test(URL ?? ''))
      throw new Error('TEST_PG_URL muss auf eine Wegwerf-DB zeigen');
    halter.db = new pg.Pool({ connectionString: URL, max: 4 });
    const da = await halter.db.query("SELECT to_regclass('app.application') AS t");
    if (!da.rows[0].t) {
      execFileSync('pnpm', ['-s', 'db:migrate'], {
        cwd: resolve(import.meta.dirname, '../../../..'),
        env: { ...process.env, DATABASE_URL: URL },
        stdio: 'ignore',
      });
    }
  }, 600_000);

  beforeEach(async () => {
    core.aufrufe = [];
    core.antwort = () => ({});
    await sql('DELETE FROM app.ai_conversation WHERE username IN ($1, $2)', [anna, bernd]);
    annasFaden = await faden(anna, 'persoenlich', 'Wie mahne ich?', ['lauf-a1', null, 'lauf-a2']);
    annasZweiter = await faden(anna, 'persoenlich', 'Angebote', ['lauf-a3']);
    berndsFaden = await faden(bernd, 'persoenlich', 'Bernds Gespräch', ['lauf-b1']);
    // A thread of an app's user assistant — a different kind, does not belong.
    annasAnwenderFaden = await faden(anna, 'assistant', 'In der App', ['lauf-x1']);
  });

  afterAll(async () => {
    await halter.db?.query('DELETE FROM app.ai_conversation WHERE username IN ($1, $2)', [
      anna,
      bernd,
    ]);
    await halter.db?.query('DELETE FROM app.heute_stand WHERE person IN ($1, $2)', [anna, bernd]);
    await halter.db?.end();
  });

  it('die Herkunft nennt den eigenen Faden — keinen fremden und keinen einer anderen Art', async () => {
    core.antwort = () => ({
      own: [
        eintrag('e1', 'lauf-a2'),
        eintrag('e2', 'lauf-a3'),
        eintrag('e3', 'lauf-b1'), // a run from Bernd's conversation
        eintrag('e4', 'lauf-x1'), // a run of the user assistant
        eintrag('e5', null),
      ],
      agents: [],
    });

    const { eigene } = await gedaechtnis(anna);

    expect(eigene.map((e) => [e.id, e.faden])).toEqual([
      ['e1', { id: annasFaden, titel: 'Wie mahne ich?' }],
      ['e2', { id: annasZweiter, titel: 'Angebote' }],
      ['e3', null],
      ['e4', null],
      ['e5', null],
    ]);
  });

  it('„vergiss dieses Gespräch“ nennt genau dessen Läufe', async () => {
    core.antwort = () => ({ own: 2, agents: 0 });

    expect(await vergessen(anna, 'faden', annasFaden)).toEqual({ eigene: 2, agenten: 0 });

    // The contribution without a run does not count.
    expect(core.aufrufe).toEqual([
      {
        pfad: '/memory/forget',
        person: anna,
        body: { scope: 'runs', run_ids: ['lauf-a1', 'lauf-a2'] },
      },
    ]);
  });

  it('für einen fremden Faden oder einen einer anderen Art wird der Core gar nicht gefragt', async () => {
    expect(await vergessen(anna, 'faden', berndsFaden)).toEqual({ eigene: 0, agenten: 0 });
    expect(await vergessen(anna, 'faden', annasAnwenderFaden)).toEqual({ eigene: 0, agenten: 0 });
    expect(core.aufrufe).toEqual([]);
  });

  it('die Auskunft nennt alles der Person und nichts Fremdes; „alles löschen“ leert genau das (ADR 0578)', async () => {
    core.antwort = () => ({ own: [], agents: [], limit: 50 });
    const endpunkt = `https://fcm.googleapis.com/fcm/send/geheim-${marke}`;
    await sql(
      `INSERT INTO app.erinnerung (person, text, faellig_am, quelle) VALUES
         ($1, 'Kaiser anrufen', now() + interval '1 day', 'person'),
         ($2, 'Bernds Sache', now() + interval '1 day', 'person')`,
      [anna, bernd]
    );
    await sql(
      `INSERT INTO app.routine (person, titel, wortlaut, takt, quelle)
       VALUES ($1, 'Überfällige', 'Zeig mir die Überfälligen', 'taeglich', 'person')`,
      [anna]
    );
    await sql(
      `INSERT INTO app.heute_spaeter (person, schluessel, bis) VALUES ($1, 'rechnung:7', current_date + 2)
       ON CONFLICT DO NOTHING`,
      [anna]
    );
    await sql(
      `INSERT INTO app.push_abo (person, endpoint, p256dh, auth, geraet) VALUES ($1, $2, $3, $4, 'Chrome auf Android')`,
      [anna, endpunkt, 'B'.repeat(87), 'a'.repeat(22)]
    );

    const d = await auskunft(anna);
    expect(d.person).toBe(anna);
    expect(d.erinnerungen).toEqual([expect.objectContaining({ text: 'Kaiser anrufen' })]);
    expect(d.erinnerungen[0]).not.toHaveProperty('person');
    expect(d.routinen).toEqual([expect.objectContaining({ titel: 'Überfällige' })]);
    expect(d.heuteZurueckgestellt).toEqual([
      expect.objectContaining({ angelegenheit: 'rechnung:7' }),
    ]);
    // Only her conversations with the assistant — not Bernd's, not an app's user assistant.
    expect((d.gespraeche as Array<{ id: number }>).map((g) => g.id).sort()).toEqual(
      [annasFaden, annasZweiter].sort()
    );
    // Push devices as device and service — never an endpoint or key in a file.
    expect(d.pushGeraete).toEqual([
      expect.objectContaining({ geraet: 'Chrome auf Android', dienst: 'fcm.googleapis.com' }),
    ]);
    const text = JSON.stringify(d);
    expect(text).not.toContain('geheim-');
    expect(text).not.toContain('B'.repeat(87));
    expect(text).not.toContain('Bernds');

    const weg = await allesLoeschen(anna);
    expect(weg).toMatchObject({ assistent: false, gespraeche: 2 });
    for (const tabelle of TABELLEN_DER_PERSON) {
      const { rows } = await sql(
        `SELECT count(*)::int AS n FROM app.${tabelle} WHERE person = $1`,
        [anna]
      );
      expect({ tabelle, n: rows[0].n }).toEqual({ tabelle, n: 0 });
    }
    // Bernd's reminder and Anna's thread of another kind stay.
    expect(
      (await sql('SELECT count(*)::int AS n FROM app.erinnerung WHERE person = $1', [bernd]))
        .rows[0].n
    ).toBe(1);
    expect(await faeden(anna)).toEqual([`assistant:${annasAnwenderFaden}`]);
    // The memory was deleted in Core — for her, as her.
    expect(core.aufrufe.some((x) => x.person === anna && /memory/.test(x.pfad))).toBe(true);
    await sql('DELETE FROM app.erinnerung WHERE person = $1', [bernd]);
  });

  it('die Kontolöschung nimmt die Gespräche mit dem Assistenten und den Stand von „Heute“ mit — sonst nichts', async () => {
    await sql(
      `INSERT INTO app.heute_stand (person, regler) VALUES ($1, 'zusammenfassung'), ($2, 'aus')
       ON CONFLICT (person) DO NOTHING`,
      [anna, bernd]
    );
    await sql(
      `INSERT INTO app.heute_meldung (person, schluessel, abdruck) VALUES ($1, 'lauf:x', 'lief')`,
      [anna]
    );
    // Proposals of her assistant (ADR 0568): waiting ones lapse, the wording goes along.
    const app = (
      await sql(
        "INSERT INTO app.application (slug, name, meta, db_schema) VALUES ($1, 'Aufraeumen', '{}', $2) RETURNING id",
        [`aufraeumen-${Date.now()}`, `aufraeumen_${Date.now()}`]
      )
    ).rows[0].id as number;
    const aktion = (
      await sql(
        "INSERT INTO app.application_action (app_id, name, config) VALUES ($1, 'Mahnen', '{}') RETURNING id",
        [app]
      )
    ).rows[0].id as number;
    for (const [person, stand] of [
      [anna, 'wartet'],
      [anna, 'freigegeben'],
      [bernd, 'wartet'],
    ] as const) {
      await sql(
        `INSERT INTO app.aktion_vorlage (app_id, action_id, aktion_name, params, vorgelegt_von,
                                         stand, fuer_person, auftrag)
         VALUES ($1, $2, 'Mahnen', '{}', $3, $4, $5, 'Bitte mahnen')`,
        [app, aktion, `assistent:${person}`, stand, person]
      );
    }
    // Personal MCP accesses (ADR 0570): Anna's open one goes, her already revoked one stays as
    // it is, Bernd's stays open.
    const zugang = async (wer: string, entzogen: boolean) =>
      (
        await sql(
          `INSERT INTO app.mcp_client (name, token_hash, scopes, app_ids, expires_at,
                                       verantwortlich, besitzer, revoked_at)
           VALUES ($1, $2, '[]', '[]', now() + interval '30 days', $3, $3,
                   CASE WHEN $4 THEN now() - interval '1 day' END)
           RETURNING id`,
          [`Zugang ${wer}`, `hash-${wer}-${entzogen}-${marke}`, wer, entzogen]
        )
      ).rows[0].id as number;
    const annasOffen = await zugang(anna, false);
    const annasAlt = await zugang(anna, true);
    const berndsOffen = await zugang(bernd, false);
    core.antwort = (pfad) => (pfad.startsWith('/agents?') ? { agents: [] } : { own: 1, agents: 0 });

    const rest = await raeumePersonAuf(anna);

    expect(rest).toEqual({
      assistent: false,
      gedaechtnis: 'geloescht',
      gespraeche: 2,
      vorlagen: 2,
      agenten: 0,
      zugaenge: 1,
    });
    const zugaenge = await sql(
      `SELECT id, revoked_at IS NOT NULL AS entzogen, is_active, token_hash LIKE 'revoked:%' AS hash_weg
         FROM app.mcp_client WHERE id = ANY($1) ORDER BY id`,
      [[annasOffen, annasAlt, berndsOffen]]
    );
    expect(zugaenge.rows).toEqual([
      { id: annasOffen, entzogen: true, is_active: false, hash_weg: true },
      { id: annasAlt, entzogen: true, is_active: true, hash_weg: false },
      { id: berndsOffen, entzogen: false, is_active: true, hash_weg: false },
    ]);
    await sql('DELETE FROM app.mcp_client WHERE id = ANY($1)', [
      [annasOffen, annasAlt, berndsOffen],
    ]);
    const vorlagen = await sql(
      'SELECT fuer_person, stand, auftrag FROM app.aktion_vorlage WHERE app_id = $1 ORDER BY id',
      [app]
    );
    expect(vorlagen.rows).toEqual([
      { fuer_person: anna, stand: 'verfallen', auftrag: null },
      { fuer_person: anna, stand: 'freigegeben', auftrag: null },
      { fuer_person: bernd, stand: 'wartet', auftrag: 'Bitte mahnen' },
    ]);
    await sql('DELETE FROM app.application WHERE id = $1', [app]);
    expect(await faeden(anna)).toEqual([`assistant:${annasAnwenderFaden}`]);
    expect(await faeden(bernd)).toEqual([`persoenlich:${berndsFaden}`]);
    const stand = await sql('SELECT person FROM app.heute_stand WHERE person IN ($1, $2)', [
      anna,
      bernd,
    ]);
    expect(stand.rows.map((r) => r.person)).toEqual([bernd]);
    const meldung = await sql('SELECT 1 FROM app.heute_meldung WHERE person = $1', [anna]);
    expect(meldung.rowCount).toBe(0);
  });
});
