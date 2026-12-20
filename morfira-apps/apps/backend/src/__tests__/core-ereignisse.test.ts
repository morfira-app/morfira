import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it, expect, vi } from 'vitest';

/**
 * Notifications from one hand (ADR 0465, Core ADR-073): the **one** list event → handling,
 * the alarms and messages for it, the recipient list and its evaluation.
 *
 * The promises:
 * - **Every event that Core sends has a handling** — read from the constants in
 *   `morfira-core/backend/app/autonomy/events.py`, not copied. A new event in Core
 *   without a line here turns this test red.
 * - Every event with handling `alarm` has an alarm, every one with `meldung` a message — and
 *   nothing beyond that.
 * - Core's budgets and Morfira's AI quota never have the same name (`core-budget:` against
 *   `ai-budget:`), and every alarm key of the Apps has a kind in `APPS_ALARMARTEN`.
 * - The recipient list reads the old and the new form; an alarm goes to each address individually.
 */

vi.mock('../db/pool.js', () => ({ pool: { query: vi.fn() } }));

const {
  APPS_ALARMARTEN,
  CORE_EREIGNIS_BEHANDLUNG,
  CORE_EREIGNISSE,
  appsAlarmArt,
  coreEreignisBehandlung,
} = await import('@morfira/zod-schemas');
const { CORE_ALARME, CORE_MELDUNGEN, parseCoreEreignis, behandle, freigabeBeleg } =
  await import('../services/ops/core-ereignisse.js');
const { parseAlarmEmpfaenger, pruefeAlarmEmpfaenger, leseAlarmEmpfaenger } =
  await import('../services/ops/alarm-empfaenger.js');
const { createOpsAlerter, raiseOpsAlert } = await import('../services/ops/alerts.js');
const { bewerteAlarmEmpfaengerListe, parseAlarmTests } =
  await import('../services/betriebs-check/bewertungen.js');

const SRC = resolve(import.meta.dirname, '..');
const EVENTS_PY = resolve(SRC, '../../../../morfira-core/backend/app/autonomy/events.py');

/** Core's events — every constant `EVENT_* = "…"` except the test. */
function coreEreignisseAusDemQuelltext(): string[] {
  const text = readFileSync(EVENTS_PY, 'utf8');
  return [...text.matchAll(/^(EVENT_[A-Z_]+)\s*=\s*"([^"]+)"/gm)]
    .filter((m) => m[1] !== 'EVENT_TEST')
    .map((m) => m[2]!);
}

describe('Die Liste Ereignis → Behandlung (ADR 0465 § 2)', () => {
  it('liest die Ereignisse des Core aus seinem Quelltext (ohne sie bliebe der Wächter grundlos grün)', () => {
    const namen = coreEreignisseAusDemQuelltext();
    expect(namen.length).toBeGreaterThanOrEqual(10);
    expect(namen).toContain('approval.requested');
    expect(namen).not.toContain('test');
  });

  it('jedes Ereignis des Core hat genau eine Zeile — keines fehlt, keine ist erfunden', () => {
    const core = coreEreignisseAusDemQuelltext().sort();
    expect([...CORE_EREIGNISSE].sort()).toEqual(core);
  });

  it('jeder Alarm hat einen Satz, jede Meldung eine Meldung — und nichts darüber hinaus', () => {
    const mit = (b: string) =>
      Object.entries(CORE_EREIGNIS_BEHANDLUNG)
        .filter(([, z]) => z.behandlung === b)
        .map(([e]) => e)
        .sort();
    expect(Object.keys(CORE_ALARME).sort()).toEqual(mit('alarm'));
    expect(Object.keys(CORE_MELDUNGEN).sort()).toEqual(mit('meldung'));
  });

  it('eine Genehmigungsanfrage erreicht einen Menschen; eine gelungene Ausführung weckt niemanden', () => {
    expect(coreEreignisBehandlung('approval.requested')).toBe('meldung');
    expect(coreEreignisBehandlung('approval.executed', { status: 'executed' })).toBe('protokoll');
    expect(coreEreignisBehandlung('approval.executed', { status: 'failed' })).toBe('meldung');
    expect(coreEreignisBehandlung('gibts.nicht')).toBeNull();
    // A name from an object's prototype is not an event.
    expect(coreEreignisBehandlung('toString')).toBeNull();
  });

  it('Budgets im Core heißen core-budget, nie ai-budget (das ist das KI-Kontingent von Morfira)', () => {
    for (const e of ['budget.warning', 'budget.exhausted']) {
      const p = { scope_type: 'agent', scope_ref: 'buchhalter', ratio: 0.8 };
      const a = CORE_ALARME[e]!(p, 'de');
      expect(a.key).toMatch(/^core-budget:agent:buchhalter:/);
      expect(a.message).toContain('Budgets im Core');
      expect(a.message).toContain('nicht das KI-Kontingent von Morfira');
      expect(CORE_ALARME[e]!(p, 'en').message).toContain('Budgets in Core');
      expect(appsAlarmArt(a.key)).toBeNull();
    }
    expect(appsAlarmArt('ai-budget:5')).toBe('ai-budget');
  });

  it('jeder Alarm-Schlüssel, den die Apps bilden, hat eine Art in APPS_ALARMARTEN', () => {
    const quellen = ['services/ops/alerts.ts', 'services/ai/ai-budget.ts'].map((p) =>
      readFileSync(resolve(SRC, p), 'utf8')
    );
    const praefixe = new Set(
      quellen.flatMap((q) => [...q.matchAll(/key:\s*[`']([a-z][a-z-]*)/g)].map((m) => m[1]!))
    );
    // `abfrage:…` and `retention:…` build their key from parts — the head counts.
    expect(praefixe.size).toBeGreaterThanOrEqual(8);
    for (const p of praefixe) expect(appsAlarmArt(`${p}:x`), p).not.toBeNull();
    for (const art of APPS_ALARMARTEN) expect(praefixe.has(art), art).toBe(true);
  });

  it('liest ein Ereignis nur, wenn es wie eines aussieht', () => {
    expect(
      parseCoreEreignis({
        id: 3,
        event: 'run.failed',
        payload: { a: 1 },
        created_at: '2026-11-15T10:00:00+00:00',
      })
    ).toEqual({
      id: 3,
      event: 'run.failed',
      payload: { a: 1 },
      created_at: '2026-11-15T10:00:00+00:00',
    });
    expect(parseCoreEreignis({ id: '3', event: 'x', created_at: '2026-11-15' })).toBeNull();
    expect(parseCoreEreignis({ id: 0, event: 'x', created_at: '2026-11-15' })).toBeNull();
    expect(parseCoreEreignis({ id: 4, event: 'x', created_at: 'gestern' })).toBeNull();
    expect(
      parseCoreEreignis({ id: 5, event: 'x', created_at: '2026-11-15', payload: [1] })
    ).toMatchObject({
      payload: {},
    });
  });

  it('behandelt nach der Liste, ohne Zuordnung unbekannt, über der Frist verspätet', async () => {
    const deps = {
      raise: vi.fn(),
      melde: vi.fn(async () => 1),
      now: () => new Date('2026-11-15T12:00:00Z'),
    };
    const zeile = (
      event: string,
      payload: Record<string, unknown> = {},
      at = '2026-11-15T11:59:00Z'
    ) => ({
      id: 1,
      event,
      payload,
      core_at: new Date(at),
    });
    expect(await behandle(zeile('sync.completed'), deps)).toEqual({
      zustellung: 'protokoll',
      alarmKey: null,
    });
    expect(await behandle(zeile('neu.ereignis'), deps)).toEqual({
      zustellung: 'unbekannt',
      alarmKey: null,
    });
    expect(await behandle(zeile('approval.requested', {}, '2026-11-13T12:00:00Z'), deps)).toEqual({
      zustellung: 'verspaetet',
      alarmKey: null,
    });
    expect(
      await behandle(zeile('approval.requested', { action_type: 'email_send' }), deps)
    ).toEqual({
      zustellung: 'meldung',
      alarmKey: null,
    });
    expect(deps.melde).toHaveBeenCalledWith(
      expect.objectContaining({
        title: 'Genehmigung angefragt: email_send',
        url: '/admin-global/ai-operations?tab=autonomie',
      })
    );
    expect(deps.raise).not.toHaveBeenCalled();
  });
});

describe('Die Empfängerliste (ADR 0465 § 3)', () => {
  it('liest die neue Liste, sonst die alte Adresse; eine kaputte Liste fällt auf die alte zurück', () => {
    expect(parseAlarmEmpfaenger('["a@x.de","B@x.de","a@X.de"]', 'alt@x.de')).toEqual([
      'a@x.de',
      'B@x.de',
    ]);
    expect(parseAlarmEmpfaenger(null, ' alt@x.de ')).toEqual(['alt@x.de']);
    expect(parseAlarmEmpfaenger('kaputt', 'alt@x.de')).toEqual(['alt@x.de']);
    expect(parseAlarmEmpfaenger('[]', 'alt@x.de')).toEqual([]);
    expect(parseAlarmEmpfaenger(null, null)).toEqual([]);
    expect(parseAlarmEmpfaenger('["kein-at", "ok@x.de"]', null)).toEqual(['ok@x.de']);
  });

  it('prüft die Eingabe der Verwaltung: Liste oder eine Adresse, jede gültig, höchstens 20', () => {
    expect(pruefeAlarmEmpfaenger(['a@x.de', ' b@x.de ', 'A@x.de'])).toEqual(['a@x.de', 'b@x.de']);
    expect(pruefeAlarmEmpfaenger('a@x.de')).toEqual(['a@x.de']);
    expect(pruefeAlarmEmpfaenger(null)).toEqual([]);
    expect(() => pruefeAlarmEmpfaenger(['a@x.de', 'kaputt'])).toThrow(/kaputt/);
    expect(() => pruefeAlarmEmpfaenger(['a@x.de, b@x.de'])).toThrow(/not a valid/);
    expect(() => pruefeAlarmEmpfaenger([1])).toThrow(/list/);
    expect(() => pruefeAlarmEmpfaenger(Array.from({ length: 21 }, (_, i) => `p${i}@x.de`))).toThrow(
      /20/
    );
  });

  it('ein Alarm geht an jede Adresse einzeln — eine abgelehnte hält die übrigen nicht auf', async () => {
    const send = vi.fn(async (to: string) => {
      if (to === 'kaputt@x.de') throw new Error('550');
    });
    const check = createOpsAlerter({
      getStatus: async () =>
        ({
          disks: [{ key: 'backups', path: '/b', totalBytes: 100, freeBytes: 5, usedPercent: 95 }],
          dbSizeBytes: 1,
          backup: {
            configured: false,
            dir: null,
            running: false,
            keep: 14,
            lastSuccessAt: null,
            lastRun: null,
          },
          migrations: { appliedCount: 1, latestApplied: null, pendingCount: 0 },
          runs24h: { actions: { total: 0, errors: 0 }, workflows: { total: 0, errors: 0 } },
          intake: { activeCount: 0, stalled: [] },
          retention: { failing: [] },
          auditWriteFailures: 0,
          nachweisLuecken: 0,
          offsite: { kind: 'fehlt' },
        }) as never,
      getCoreStatus: async () => ({ kind: 'no-core' }),
      getSetting: async (key) =>
        key === 'ops.alertEmails'
          ? '["kaputt@x.de","b@x.de"]'
          : key === 'ops.alertEmail'
            ? 'kaputt@x.de'
            : null,
      send,
      emit: vi.fn(),
    });
    await check(new Date());
    expect(send.mock.calls.map((c) => c[0])).toEqual(['kaputt@x.de', 'b@x.de']);
  });

  it('raiseOpsAlert (KI-Kontingent, Core-Ereignisse) erreicht ebenfalls jede Adresse', async () => {
    const send = vi.fn(async () => undefined);
    raiseOpsAlert(
      { key: 'core-lauf:a', message: 'm' },
      {
        getSetting: async (key) => (key === 'ops.alertEmails' ? '["a@x.de","b@x.de"]' : null),
        send,
        emit: vi.fn(),
      }
    );
    await vi.waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  });

  it('die alte Form allein (vor Mig. 273) ist eine Liste mit einem Eintrag', async () => {
    expect(
      await leseAlarmEmpfaenger(async (k) => (k === 'ops.alertEmail' ? 'ops@firma.de' : null))
    ).toEqual(['ops@firma.de']);
  });

  it('Test-Mails je Adresse: alte Form (ein Objekt) und neue (Liste), je Adresse die jüngste', () => {
    expect(parseAlarmTests('{"email":"a@x.de","at":"2026-11-01T00:00:00Z"}')).toEqual([
      { email: 'a@x.de', at: '2026-11-01T00:00:00Z' },
    ]);
    expect(
      parseAlarmTests(
        '[{"email":"a@x.de","at":"2026-11-01T00:00:00Z"},{"email":"A@x.de","at":"2026-11-02T00:00:00Z"},{"email":"b@x.de"}]'
      )
    ).toEqual([{ email: 'A@x.de', at: '2026-11-02T00:00:00Z' }]);
    expect(parseAlarmTests('kaputt')).toEqual([]);
  });

  it('bewertet die Liste: grün erst, wenn jede Adresse ihre Test-Mail hatte; nennt die ungetesteten', () => {
    const tests = [{ email: 'a@x.de', at: '2026-11-01T00:00:00Z' }];
    expect(bewerteAlarmEmpfaengerListe({ emails: [], smtp: true, tests })).toMatchObject({
      status: 'todo',
      grund: 'keineAdresse',
    });
    expect(bewerteAlarmEmpfaengerListe({ emails: ['a@x.de'], smtp: true, tests })).toMatchObject({
      status: 'ok',
      grund: 'getestet',
    });
    expect(
      bewerteAlarmEmpfaengerListe({ emails: ['a@x.de', 'b@x.de'], smtp: true, tests })
    ).toEqual({
      status: 'warn',
      grund: 'ungetestet',
      ungetestet: ['b@x.de'],
    });
    expect(
      bewerteAlarmEmpfaengerListe({ emails: ['a@x.de', 'b@x.de'], smtp: false, tests })
    ).toMatchObject({
      status: 'todo',
      grund: 'keinVersand',
    });
  });
});

/**
 * ADR 0617 — a decided approval of the Core becomes a permanent audit entry in Apps (README
 * limitation “evidence in the Core is time-limited”): the Core deletes decided approvals after 90
 * days and its event log after 30; the audit log of Apps stays.
 */
describe('entschiedene Freigaben werden dauerhaft belegt (ADR 0617)', () => {
  const ENTSCHEIDUNG = {
    id: '7c1f',
    requester: 'agent:mahnwesen',
    action_type: 'email_send',
    status: 'approved',
    decided_by: 'admin:chefin',
    decided_at: '2026-12-17T09:30:00Z',
  };
  const zeile = (payload: Record<string, unknown>, at = '2026-12-17T09:31:00Z') => ({
    id: 9,
    event: 'approval.decided',
    payload,
    core_at: new Date(at),
  });
  const deps = () => ({
    raise: vi.fn(),
    melde: vi.fn(async () => 1),
    now: () => new Date('2026-12-17T09:32:00Z'),
    belege: vi.fn(async () => undefined),
  });

  it('hält fest, wer was wann entschieden hat', async () => {
    const d = deps();
    expect(await behandle(zeile(ENTSCHEIDUNG), d)).toEqual({
      zustellung: 'protokoll',
      alarmKey: null,
    });
    expect(d.belege).toHaveBeenCalledWith({
      id: '7c1f',
      entschiedenVon: 'admin:chefin',
      status: 'approved',
      aktion: 'email_send',
      angefordertVon: 'agent:mahnwesen',
      entschiedenAm: '2026-12-17T09:30:00Z',
    });
  });

  it('auch Entscheidungen ohne Menschen: Regel und Abbruch', () => {
    expect(freigabeBeleg({ ...ENTSCHEIDUNG, decided_by: 'regel:kleine-betraege' })).toMatchObject({
      entschiedenVon: 'regel:kleine-betraege',
    });
    expect(
      freigabeBeleg({ ...ENTSCHEIDUNG, status: 'withdrawn', decided_by: 'system:abbruch:lauf-3' })
    ).toMatchObject({ status: 'withdrawn', entschiedenVon: 'system:abbruch:lauf-3' });
  });

  it('eine Entscheidung aus der Aufsicht in Morfira steht nicht doppelt da', async () => {
    // That way writes its own entry with the signed-in person (object `core_approval`).
    const d = deps();
    await behandle(zeile({ ...ENTSCHEIDUNG, decided_by: 'morfira:chefin' }), d);
    expect(d.belege).not.toHaveBeenCalled();
  });

  it('eine verspätet abgeholte Entscheidung wird trotzdem belegt', async () => {
    const d = deps();
    await behandle(zeile(ENTSCHEIDUNG, '2026-12-01T09:31:00Z'), d);
    expect(d.belege).toHaveBeenCalledTimes(1);
  });

  it('ohne Kennung, Entscheider oder Status gibt es keinen Beleg — und keinen Absturz', async () => {
    for (const fehlt of ['id', 'decided_by', 'status']) {
      expect(freigabeBeleg({ ...ENTSCHEIDUNG, [fehlt]: undefined })).toBeNull();
    }
    const d = deps();
    expect(await behandle(zeile({}), d)).toEqual({ zustellung: 'protokoll', alarmKey: null });
    expect(d.belege).not.toHaveBeenCalled();
  });

  it('andere Ereignisse werden nicht belegt', async () => {
    const d = deps();
    await behandle({ ...zeile(ENTSCHEIDUNG), event: 'sync.completed' }, d);
    expect(d.belege).not.toHaveBeenCalled();
  });
});
