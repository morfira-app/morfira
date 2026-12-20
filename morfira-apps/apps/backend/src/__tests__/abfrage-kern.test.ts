import { describe, expect, it } from 'vitest';
import { workflowPollTriggerSchema } from '@morfira/zod-schemas';

import {
  AbfrageFehler,
  deklarationsAbdruck,
  fehlerArtVon,
  kennungenAuswerten,
  naechsterAbrufMs,
  RUECKZUG_MAX_MS,
  startVariablen,
  zeitpunktMs,
  zeitstempelAuswerten,
  zeitstempelLesen,
} from '../services/workflows/abfrage/kern.js';
import { pfadNormal, speicherbareFolge } from '../services/workflows/abfrage/abruf.js';
import { SchrittFehler } from '../services/schritt-fehler.js';

/**
 * The pure core of the polling trigger (ADR 0445): reading timestamps, what is new, how far the state
 * advances, when the next poll comes, which reason makes an error — and the follow-up address that may
 * be stored.
 */

describe('zeitpunktMs', () => {
  it('liest ISO, Jiras +0100, Datum, Sekunden und Millisekunden', () => {
    const ms = Date.parse('2026-11-12T09:00:00Z');
    expect(zeitpunktMs('2026-11-12T09:00:00Z')).toBe(ms);
    expect(zeitpunktMs('2026-11-12T10:00:00.000+0100')).toBe(ms);
    expect(zeitpunktMs('2026-11-12 09:00:00')).toBe(ms);
    expect(zeitpunktMs('2026-11-12')).toBe(Date.parse('2026-11-12T00:00:00Z'));
    expect(zeitpunktMs(ms)).toBe(ms);
    expect(zeitpunktMs(ms / 1000)).toBe(ms);
    expect(zeitpunktMs(String(ms))).toBe(ms);
    expect(zeitpunktMs('gestern')).toBeNull();
    expect(zeitpunktMs(null)).toBeNull();
  });
});

describe('Zurückweichen', () => {
  it('Takt × 2ⁿ, höchstens sechs Stunden — oder der Takt, wenn er länger ist', () => {
    expect(naechsterAbrufMs(0, 60, 0)).toBe(60_000);
    expect(naechsterAbrufMs(0, 60, 1)).toBe(120_000);
    expect(naechsterAbrufMs(0, 60, 3)).toBe(480_000);
    expect(naechsterAbrufMs(0, 60, 20)).toBe(RUECKZUG_MAX_MS);
    expect(naechsterAbrufMs(0, 86_400, 3)).toBe(86_400_000);
  });
});

describe('fehlerArtVon', () => {
  const status = (s: number) =>
    new SchrittFehler(502, 'CONNECTOR_ERROR', 'x', {
      art: 'connector_status',
      teile: { status: s },
    });
  it('ordnet Status, Token, Zeit und Netz zu', () => {
    expect(fehlerArtVon(status(401))).toBe('anmeldung');
    expect(fehlerArtVon(status(403))).toBe('anmeldung');
    expect(fehlerArtVon(status(429))).toBe('drosselung');
    expect(fehlerArtVon(status(503))).toBe('gegenstelle');
    expect(
      fehlerArtVon(
        new SchrittFehler(502, 'CONNECTOR_ERROR', 'x', { art: 'connector_token', teile: {} })
      )
    ).toBe('anmeldung');
    expect(fehlerArtVon(new Error('h:1 nicht erreichbar: Zeitlimit überschritten'))).toBe('zeit');
    expect(fehlerArtVon(new Error('h:1 nicht erreichbar: Verbindung abgelehnt'))).toBe('netz');
    expect(fehlerArtVon(new AbfrageFehler('stau', 'x'))).toBe('stau');
    expect(fehlerArtVon(new Error('irgendwas'))).toBe('fehler');
  });
});

describe('verbundenes Konto (ADR 0442) → „anmeldung“', () => {
  it('nicht verbunden, neu verbinden (auch config_changed), Token-Fehler', async () => {
    const { connectorFehler } = await import('../services/connector-call.js');
    const { OAuth2TokenError } = await import('../services/http-connectors/oauth2-error.js');
    const faelle: Array<[string, Record<string, unknown>]> = [
      ['connector_not_connected', { grund: 'not_connected', status: 0 }],
      ['connector_reconnect', { grund: 'reconnect_required', status: 0, detail: 'config_changed' }],
      ['connector_reconnect', { grund: 'reconnect_required', status: 400, error: 'invalid_grant' }],
      ['connector_token', { grund: 'rejected', status: 401 }],
    ];
    for (const [art, info] of faelle) {
      const fehler = connectorFehler(
        new OAuth2TokenError('x', info as never),
        { name: 'konto' },
        { key: 'alle' }
      );
      expect((fehler as { info?: { art?: string } }).info?.art).toBe(art);
      expect(fehlerArtVon(fehler)).toBe('anmeldung');
    }
  });
});

describe('zeitstempelAuswerten', () => {
  const st = { field: 't', idField: 'id', overlapSeconds: 60 };
  const el = (id: string, t: number) => ({ id, t: new Date(t).toISOString() });

  it('stellt aufsteigend zu, merkt Kennung|Zeitpunkt, räumt die Merkliste unter der Überlappung', () => {
    const e = zeitstempelAuswerten(
      st,
      { marke: 100_000, gesehen: [{ k: 'alt|1000', t: 1000 }] },
      [el('b', 130_000), el('a', 120_000)],
      { abgeschnitten: false, maxItems: 10 }
    );
    expect(e.neu.map((x) => (x as { id: string }).id)).toEqual(['a', 'b']);
    expect(e.marke).toBe(130_000);
    expect(e.gesehen.map((g) => g.k)).toEqual(['a|120000', 'b|130000']);
  });

  it('Grenze: die Marke rückt nur bis zum letzten Zugestellten', () => {
    const e = zeitstempelAuswerten(
      st,
      { marke: null, gesehen: [] },
      [el('a', 1000), el('b', 2000), el('c', 3000)],
      { abgeschnitten: false, maxItems: 2 }
    );
    expect(e).toMatchObject({ marke: 2000, begrenzt: true });
  });

  it('Element ohne Kennung oder Zeitstempel hält an', () => {
    expect(() =>
      zeitstempelAuswerten(st, { marke: null, gesehen: [] }, [{ t: '2026-01-01' }], {
        abgeschnitten: false,
        maxItems: 5,
      })
    ).toThrow(AbfrageFehler);
  });
});

describe('kennungenAuswerten', () => {
  it('kürzt die Merkliste: erst, was die Antwort nicht mehr nennt', () => {
    const vorher = Array.from({ length: 5000 }, (_, i) => ({ k: `alt${i}` }));
    vorher[0] = { k: 'bleibt' };
    const e = kennungenAuswerten(
      { idField: 'id' },
      { gesehen: vorher },
      [{ id: 'bleibt' }, { id: 'neu' }],
      { maxItems: 5, einrichten: false }
    );
    expect(e.neu).toEqual([{ id: 'neu' }]);
    expect(e.gesehen).toHaveLength(5000);
    expect(e.gesehen.map((g) => g.k)).toContain('bleibt');
    expect(e.gesehen.map((g) => g.k)).not.toContain('alt1');
  });
});

describe('Deklaration und Start-Variablen', () => {
  const t = workflowPollTriggerSchema.parse({
    httpConnectorId: 1,
    operation: 'suche',
    state: { kind: 'seen_ids', idField: 'id' },
  });
  it('der Abdruck hängt an Connector, Operation, Werten, Stand-Art — nicht an Takt oder Grenzen', () => {
    const a = deklarationsAbdruck(t);
    expect(deklarationsAbdruck({ ...t, intervalSeconds: 900, maxItems: 3 })).toBe(a);
    expect(deklarationsAbdruck({ ...t, operation: 'andere' })).not.toBe(a);
    expect(deklarationsAbdruck({ ...t, params: { x: '1' } })).not.toBe(a);
  });
  it('je Element bzw. je Stapel', () => {
    const meta = { workflowId: 1, connector: 'c', operation: 'o', at: 'x' };
    expect(startVariablen(meta, 'item', [1, 2])).toHaveLength(2);
    expect(startVariablen(meta, 'batch', [1, 2])).toEqual([
      { items: [1, 2], poll: { ...meta, count: 2 } },
    ]);
    expect(startVariablen(meta, 'batch', [])).toEqual([]);
  });
  it('das Schema: Takt mindestens 60 s, der Marken-Parameter nicht zugleich unter params', () => {
    expect(workflowPollTriggerSchema.safeParse({ ...t, intervalSeconds: 59 }).success).toBe(false);
    expect(
      workflowPollTriggerSchema.safeParse({
        ...t,
        params: { seit: 'x' },
        state: { kind: 'timestamp', field: 'f', param: 'seit', idField: 'id' },
      }).success
    ).toBe(false);
    expect(workflowPollTriggerSchema.safeParse({ ...t, unbekannt: 1 }).success).toBe(false);
  });
});

describe('speicherbareFolge', () => {
  const config = {
    baseUrl: 'https://api.example/v1',
    auth: { kind: 'query', name: 'api_key', valueRef: 'x' },
  } as const;
  const ziel = { ursprung: 'https://api.example', pfad: '/v1/delta' };
  it('bleibt auf Ursprung und Pfad, ohne Anmeldung und Fragment', () => {
    expect(
      speicherbareFolge(
        'https://api.example/v1/delta?$deltatoken=7&api_key=GEHEIM#x',
        'https://api.example/v1/delta',
        ziel,
        config as never
      )
    ).toBe('https://api.example/v1/delta?$deltatoken=7');
  });
  it('lehnt einen fremden Ursprung ab', () => {
    expect(() =>
      speicherbareFolge(
        'https://evil.example/v1/delta',
        'https://api.example/v1/delta',
        ziel,
        config as never
      )
    ).toThrow(/connector sends to/);
  });
  it('lehnt einen anderen Pfad desselben Ursprungs ab (M6) — die Meldung nennt ihn nicht', () => {
    let meldung = '';
    try {
      speicherbareFolge(
        'https://api.example/danger/delete-all?x=1',
        'https://api.example/v1/delta',
        ziel,
        config as never
      );
    } catch (err) {
      meldung = (err as Error).message;
    }
    expect(meldung).toMatch(/another path/);
    expect(meldung).not.toContain('danger');
  });
  it("trägt Graphs Schreibweisen: mailfolders('id') und Groß/klein (delta-query-messages, Beispiel 1)", () => {
    const g = {
      ursprung: 'https://graph.microsoft.com',
      pfad: '/v1.0/me/mailFolders/AQMkADNkNAAAgEMAAAA/messages/delta',
    };
    const graph = { baseUrl: 'https://graph.microsoft.com/v1.0', auth: { kind: 'none' } } as const;
    for (const link of [
      "https://graph.microsoft.com/v1.0/me/mailfolders('AQMkADNkNAAAgEMAAAA')/messages/delta?$skiptoken=GwcBoTmPuoTQWfcsAbkYM",
      "https://graph.microsoft.com/v1.0/me/mailfolders('AQMkADNkNAAAgEMAAAA')/messages/delta?$deltatoken=GwcBoTmPuoGNlgXgF1nyUNMXY",
    ]) {
      expect(speicherbareFolge(link, link, g, graph as never)).toBe(link);
    }
    expect(pfadNormal('/v1.0/me/calendarView/delta')).toBe(
      pfadNormal('/v1.0/me/calendarview/delta/')
    );
  });
});

describe('Zeitstempel: Zukunft, zonenlos, Tagesdatum (M1)', () => {
  const T = (iso: string) => Date.parse(iso);
  const st = { field: 'u', idField: 'id', overlapSeconds: 120, timeZone: 'America/New_York' };
  const jetzt = T('2026-11-12T15:00:00Z');

  it('ein Element aus der Zukunft zählt nicht für die Marke — Spätere kommen an (N1)', () => {
    const a = zeitstempelAuswerten(
      st,
      { marke: T('2026-11-12T14:58:00Z'), gesehen: [] },
      [
        { id: 'a', u: '2026-11-12T14:59:00Z' },
        { id: 'kaputt', u: '2099-01-01T00:00:00Z' },
      ],
      { abgeschnitten: false, maxItems: 100, jetzt }
    );
    expect(a.neu).toHaveLength(2);
    // The watermark follows the newest item that is not in the future.
    expect(a.marke).toBe(T('2026-11-12T14:59:00Z'));
    expect(a.hinweis).toBe('zukunft:1');
    // Next poll: the remote system returns the future-dated item again — remembered, not delivered again.
    const b = zeitstempelAuswerten(
      st,
      { marke: a.marke, gesehen: a.gesehen },
      [
        { id: 'kaputt', u: '2099-01-01T00:00:00Z' },
        { id: 'neu', u: '2026-11-12T15:04:00Z' },
      ],
      { abgeschnitten: false, maxItems: 100, jetzt: jetzt + 300_000 }
    );
    expect(b.neu.map((x) => (x as { id: string }).id)).toEqual(['neu']);
  });

  it('ein Zukunfts-Element hebelt die Überlappung nicht aus: ein spät sichtbares Element knapp vor dem Abruf kommt an (N1)', () => {
    // The case from the review: watermark 09:58, poll 1 at 10:00 returns only an item from 2099. An
    // item with timestamp 09:59:50 that the remote system only makes visible after poll 1 (late
    // transaction) must arrive at the poll at 10:01.
    const zone = { ...st, timeZone: 'Europe/Berlin' };
    const j1 = T('2026-11-13T10:00:00Z');
    const a = zeitstempelAuswerten(
      zone,
      { marke: T('2026-11-13T09:58:00Z'), gesehen: [] },
      [{ id: 'z', u: '2099-01-01T00:00:00Z' }],
      { abgeschnitten: false, maxItems: 10, jetzt: j1 }
    );
    expect(a.neu).toHaveLength(1);
    expect(a.hinweis).toBe('zukunft:1');
    expect(a.marke).toBe(T('2026-11-13T09:58:00Z'));
    const b = zeitstempelAuswerten(
      zone,
      { marke: a.marke, gesehen: a.gesehen },
      [
        { id: 'spaet', u: new Date(j1 - 10_000).toISOString() },
        { id: 'z', u: '2099-01-01T00:00:00Z' },
      ],
      { abgeschnitten: false, maxItems: 10, jetzt: j1 + 60_000 }
    );
    // The future-dated item stays remembered and does not arrive twice.
    expect(b.neu.map((x) => (x as { id: string }).id)).toEqual(['spaet']);
    expect(b.gesehen.some((e) => e.k.startsWith('z|'))).toBe(true);
    expect(b.marke).toBeLessThanOrEqual(j1 + 60_000);
  });

  it('die Marke liegt nie nach der eigenen Uhr (N1)', () => {
    const a = zeitstempelAuswerten(
      st,
      { marke: jetzt + 3_600_000, gesehen: [] },
      [{ id: 'a', u: '2026-11-12T14:59:00Z' }],
      { abgeschnitten: false, maxItems: 10, jetzt }
    );
    expect(a.marke).toBe(jetzt);
  });

  it('zonenlos in der Zone der Deklaration gelesen — ab jetzt geht nichts verloren', () => {
    // 10:01 in New York = 15:01 UTC, after the watermark 15:00 — read as UTC it would be 10:01 UTC (lost).
    const a = zeitstempelAuswerten(
      st,
      { marke: jetzt, gesehen: [] },
      [{ id: 'x', u: '2026-11-12 10:01:00' }],
      { abgeschnitten: false, maxItems: 100, jetzt: jetzt + 60_000 }
    );
    expect(a.neu).toHaveLength(1);
  });

  it('ein Tagesdatum gilt den ganzen Tag — heute geänderte kommen bei „ab jetzt“, gestern nicht', () => {
    const a = zeitstempelAuswerten(
      st,
      { marke: jetzt, gesehen: [] },
      [
        { id: 'heute', u: '2026-11-12' },
        { id: 'gestern', u: '2026-11-11' },
      ],
      { abgeschnitten: false, maxItems: 100, jetzt: jetzt + 60_000 }
    );
    expect(a.neu.map((x) => (x as { id: string }).id)).toEqual(['heute']);
    // The seen list keeps it until the end of the day — the next poll does not deliver it again.
    const b = zeitstempelAuswerten(
      st,
      { marke: a.marke, gesehen: a.gesehen },
      [{ id: 'heute', u: '2026-11-12' }],
      { abgeschnitten: false, maxItems: 100, jetzt: jetzt + 360_000 }
    );
    expect(b.neu).toHaveLength(0);
  });

  it('zeitstempelLesen: Zone, Tagesgrenzen über die Zeitumstellung', () => {
    expect(zeitstempelLesen('2026-11-12 10:00', 'Europe/Berlin')?.t).toBe(
      T('2026-11-12T09:00:00Z')
    );
    expect(zeitstempelLesen('2026-07-12 10:00', 'Europe/Berlin')?.t).toBe(
      T('2026-07-12T08:00:00Z')
    );
    const tag = zeitstempelLesen('2026-10-25', 'Europe/Berlin')!; // Umstellung: 25 Stunden
    expect(tag.bis - tag.t).toBe(25 * 3_600_000);
    expect(zeitstempelLesen('2026-11-12T10:00:00+0100', 'America/New_York')?.t).toBe(
      T('2026-11-12T09:00:00Z')
    );
  });
});

describe('Abdruck (M2): nur, was den Stand entwertet', () => {
  const t = workflowPollTriggerSchema.parse({
    httpConnectorId: 1,
    operation: 'suche',
    state: { kind: 'timestamp', field: 'f', param: 'seit', idField: 'id' },
  });
  it('Überlappung und Zeitzone ändern ihn nicht, Feld und Kennung schon', () => {
    const a = deklarationsAbdruck(t);
    const st = t.state as Extract<typeof t.state, { kind: 'timestamp' }>;
    expect(deklarationsAbdruck({ ...t, state: { ...st, overlapSeconds: 90 } })).toBe(a);
    expect(deklarationsAbdruck({ ...t, state: { ...st, timeZone: 'UTC' } })).toBe(a);
    expect(deklarationsAbdruck({ ...t, firstRun: 'all', delivery: 'batch' })).toBe(a);
    expect(deklarationsAbdruck({ ...t, state: { ...st, field: 'g' } })).not.toBe(a);
    expect(deklarationsAbdruck({ ...t, state: { ...st, idField: 'key' } })).not.toBe(a);
  });
});
