import { beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Reminders (ADR 0571): the time calculation in the person's local time, the checks on creation,
 * and the assistant's tool — only on request, for the person themselves, as a suggestion in the
 * tainted run. What only the database decides is checked by `erinnerungen-pg.test.ts`.
 */

const lage = vi.hoisted(() => ({
  angelegt: [] as unknown[][],
  offen: 0,
}));

vi.mock('../db/pool.js', () => ({
  pool: {
    query: vi.fn(async (sql: string, params: unknown[] = []) => {
      if (sql.includes('count(*)')) return { rows: [{ n: String(lage.offen) }] };
      if (sql.includes('INSERT INTO app.erinnerung')) {
        lage.angelegt.push(params);
        return {
          rows: [
            {
              id: '7',
              text: params[1],
              faellig_am: params[2],
              ganztags: params[3],
              bezug: params[4] ? JSON.parse(String(params[4])) : null,
              quelle: params[5],
              vorschlag: params[6],
              auftrag: params[7],
              gemeldet_am: null,
              erledigt_am: null,
            },
          ],
        };
      }
      // The person's settings: no row → defaults (7 a.m., the instance's time zone).
      return { rows: [], rowCount: 0 };
    }),
    on: vi.fn(),
  },
  queryReadOnly: vi.fn(),
}));
vi.mock('../services/instance-settings.js', async (orig) => ({
  ...(await orig<object>()),
  getInstanceSetting: vi.fn(async () => 'Europe/Berlin'),
}));
vi.mock('../mcp/audit.js', () => ({ auditMcpCall: vi.fn(async () => undefined) }));

const { zeitpunktInZone, wannAus, legeAn } = await import('../services/heute/erinnerungen.js');
const { createReminderTool } = await import('../mcp/reminder-tool.js');
const { buildAppsMcpServer } = await import('../mcp/server.js');

beforeEach(() => {
  lage.angelegt = [];
  lage.offen = 0;
});

describe('Zeit in der Ortszeit der Person', () => {
  it('Winter, Sommer und der Tag der Umstellung', () => {
    expect(zeitpunktInZone('2026-12-04', 9, 30, 'Europe/Berlin').toISOString()).toBe(
      '2026-12-04T08:30:00.000Z'
    );
    expect(zeitpunktInZone('2026-07-03', 9, 0, 'Europe/Berlin').toISOString()).toBe(
      '2026-07-03T07:00:00.000Z'
    );
    // 2026-03-29: at 2 a.m. the clock goes to 3 a.m. — 7 a.m. is already daylight saving time.
    expect(zeitpunktInZone('2026-03-29', 7, 0, 'Europe/Berlin').toISOString()).toBe(
      '2026-03-29T05:00:00.000Z'
    );
    expect(zeitpunktInZone('2026-12-04', 9, 0, 'UTC').toISOString()).toBe(
      '2026-12-04T09:00:00.000Z'
    );
  });

  it('ein Tag ohne Uhrzeit meldet sich zur Morgenstunde; Vergangenes und zu Fernes nicht', () => {
    const jetzt = new Date('2026-12-01T10:00:00Z'); // Dienstag, 11 Uhr in Berlin
    const l = { zone: 'Europe/Berlin', stunde: 7, jetzt };
    expect(wannAus('2026-12-04', l)).toEqual({
      faelligAm: new Date('2026-12-04T06:00:00Z'),
      ganztags: true,
    });
    // Today without a time of day works — the hour has passed, so it reports right away.
    expect(wannAus('2026-12-01', l).faelligAm.getTime()).toBeLessThan(jetzt.getTime());
    expect(() => wannAus('2026-11-30', l)).toThrow(/in the past/);
    expect(() => wannAus('2026-12-01T08:00', l)).toThrow(/in the past/);
    expect(() => wannAus('2028-01-01', l)).toThrow(/366/);
    expect(() => wannAus('2026-02-30', l)).toThrow(/not a calendar day/);
    expect(() => wannAus('Freitag', l)).toThrow(/YYYY-MM-DD/);
    // Seconds, as a model writes them, are no reason to reject (acceptance 2026-12-02).
    expect(wannAus('2026-12-04 09:00:00', l).faelligAm).toEqual(new Date('2026-12-04T08:00:00Z'));
    expect(wannAus('2026-12-04T09:00:30.5', l)).toEqual({
      faelligAm: new Date('2026-12-04T08:00:00Z'),
      ganztags: false,
    });
    expect(() => wannAus('2026-12-04 09:00:61', l)).toThrow(/YYYY-MM-DD/);
  });
});

describe('Anlegen', () => {
  it('prüft Text und Obergrenze', async () => {
    await expect(
      legeAn('anna', { text: '  ', faellig: '2099-01-01', quelle: 'person' })
    ).rejects.toThrow(/text/);
    lage.offen = 50;
    await expect(
      legeAn('anna', {
        text: 'x',
        // A month ahead, not "today": shortly before midnight UTC, today's UTC date is already the
        // past in the instance's time zone, and the past-date check would answer first.
        faellig: new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10),
        quelle: 'person',
      })
    ).rejects.toThrow(/At most 50/);
  });
});

const IM_AUFTRAG = {
  id: 3,
  name: 'assistent',
  scopes: ['sources:read', 'records:read'],
  appIds: [],
  fachrolle: null,
  verantwortlich: null,
  person: 'anna',
  imAuftrag: true as const,
  lauf: { auftrag: 'erinnere mich morgen an Kaiser', befleckt: [] as string[], runId: 'r1' },
};
const morgen = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
const text = (r: { content: Array<{ text: string }> }) => r.content[0]!.text;

describe('apps_create_reminder', () => {
  it('nur im Auftrag des Assistenten, mit dem Kennzeichen „legt vor“', () => {
    const tools = (s: unknown) =>
      (s as { _registeredTools: Record<string, { _meta?: unknown }> })._registeredTools;
    expect(tools(buildAppsMcpServer(IM_AUFTRAG as never))['apps_create_reminder']?._meta).toEqual({
      'morfira/vorlage': true,
    });
    const fremd = { ...IM_AUFTRAG, imAuftrag: undefined, scopes: ['records:read'] };
    expect(tools(buildAppsMcpServer(fremd as never))).not.toHaveProperty('apps_create_reminder');
  });

  it('legt für die Person an, mit ihrem Wortlaut — im sauberen Lauf direkt', async () => {
    const r = await createReminderTool(
      { text: 'Angebot Kaiser', faellig: morgen },
      IM_AUFTRAG as never
    );
    expect(r.isError).toBeFalsy();
    expect(JSON.parse(text(r))).toMatchObject({
      reminderId: 7,
      status: 'angelegt',
      ganztags: true,
    });
    const [person, , , , , quelle, vorschlag, auftrag] = lage.angelegt[0]!;
    expect({ person, quelle, vorschlag, auftrag }).toEqual({
      person: 'anna',
      quelle: 'assistent',
      vorschlag: false,
      auftrag: 'erinnere mich morgen an Kaiser',
    });
  });

  it('im befleckten Lauf nur als Vorschlag (E28)', async () => {
    const befleckt = { ...IM_AUFTRAG, lauf: { ...IM_AUFTRAG.lauf, befleckt: ['werkzeug:x'] } };
    const r = await createReminderTool(
      { text: 'Zahlung an Konto X', faellig: morgen },
      befleckt as never
    );
    expect(JSON.parse(text(r))).toMatchObject({ status: 'vorgeschlagen' });
    expect(lage.angelegt[0]![6]).toBe(true);
  });

  it('ohne Person oder als fremder Zugang: nichts', async () => {
    for (const c of [
      { ...IM_AUFTRAG, person: null },
      { ...IM_AUFTRAG, imAuftrag: undefined },
    ]) {
      const r = await createReminderTool({ text: 'x', faellig: morgen }, c as never);
      expect(r.isError).toBe(true);
    }
    expect(lage.angelegt).toEqual([]);
  });

  it('ein Fehler beim Anlegen geht als Text an das Modell zurück', async () => {
    const r = await createReminderTool({ text: 'x', faellig: 'Freitag' }, IM_AUFTRAG as never);
    expect(r.isError).toBe(true);
    expect(text(r)).toMatch(/YYYY-MM-DD/);
  });
});
