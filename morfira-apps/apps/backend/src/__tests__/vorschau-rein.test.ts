import { describe, it, expect, vi } from 'vitest';

/**
 * The pure parts of the preview (ADR 0566): summarizing the effect per record (spike V8, P9),
 * changed fields, external effect from the test run (mail text, E24) and the fingerprint of the
 * situation (E22), which ignores new keys and timestamps.
 */
vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn(), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
vi.mock('../services/sse-manager.js', () => ({ sendToUser: vi.fn() }));

const { wirkungZusammenfassen } = await import('../services/actions/engine.js');
const { vorschauFelder, nachAussenAus, vorschauAbdruck } = await import('../services/vorlagen.js');
const { getStepHandler } = await import('../services/actions/registry.js');
const { MAILTEXT_VORSCHAU } = await import('../services/actions/steps-io.js');
const { buildSystemContextTree } = await import('../services/context.js');

describe('Wirkung je Datensatz (P9)', () => {
  it('fasst mehrere Änderungen eines Datensatzes zusammen: erstes vorher, letztes nachher', () => {
    const w = wirkungZusammenfassen([
      { collection: 'r', record_key: 'r1', action: 'update', vorher: { s: 'a' }, data: { s: 'b' } },
      { collection: 'r', record_key: 'r1', action: 'update', vorher: { s: 'b' }, data: { s: 'c' } },
      { collection: 'r', record_key: 'n1', action: 'create', vorher: null, data: { s: 'x' } },
      { collection: 'r', record_key: 'd1', action: 'delete', vorher: { s: 'y' }, data: null },
      { collection: 'r', record_key: 'z1', action: 'create', vorher: null, data: { s: 'z' } },
      { collection: 'r', record_key: 'z1', action: 'delete', vorher: { s: 'z' }, data: null },
    ]);
    expect(w).toEqual([
      {
        collection: 'r',
        recordKey: 'r1',
        art: 'geaendert',
        vorher: { s: 'a' },
        nachher: { s: 'c' },
      },
      { collection: 'r', recordKey: 'n1', art: 'neu', vorher: null, nachher: { s: 'x' } },
      { collection: 'r', recordKey: 'd1', art: 'geloescht', vorher: { s: 'y' }, nachher: null },
    ]);
  });
});

describe('Geänderte Felder', () => {
  it('nur, was sich ändert — ohne technische Felder', () => {
    expect(
      vorschauFelder({
        collection: 'r',
        recordKey: 'r1',
        art: 'geaendert',
        vorher: { status: 'Offen', kunde: 'L', updated_at: '1' },
        nachher: { status: 'Gemahnt', kunde: 'L', updated_at: '2' },
      })
    ).toEqual([{ feld: 'status', vorher: 'Offen', nachher: 'Gemahnt' }]);
  });
});

describe('Außenwirkung aus dem Probelauf', () => {
  it('Mail mit Empfänger, Betreff und Text; Meldung; HTTP; Dokument', () => {
    expect(
      nachAussenAus([
        {
          stepType: 'send_email',
          output: { would: 'send_email', to: 'a@b.test', subject: 'S', body: 'T' },
        },
        { stepType: 'notify', output: { would: 'notify', recipient: 'anna', title: 'Hi' } },
        {
          stepType: 'http_request',
          output: { would: 'http_request', method: 'POST', url: 'https://x.test' },
        },
        { stepType: 'render_report', output: { would: 'render_report' } },
        { stepType: 'write', output: 3 },
      ])
    ).toEqual([
      { art: 'mail', schritt: 'send_email', an: 'a@b.test', betreff: 'S', text: 'T' },
      { art: 'meldung', schritt: 'notify', an: 'anna', betreff: 'Hi' },
      { art: 'http', schritt: 'http_request', ziel: 'POST https://x.test' },
      { art: 'dokument', schritt: 'render_report' },
    ]);
  });

  it('ein Dokument zählt, auch wenn der Schritt im Probelauf wirklich läuft (H13)', () => {
    expect(
      nachAussenAus([
        { stepType: 'query', output: [{ re: 1 }] },
        {
          stepType: 'render_report',
          output: { resourceId: 7, filename: 'RE.pdf' },
          status: 'success',
        },
        { stepType: 'e_invoice', output: null, status: 'error' },
      ])
    ).toEqual([{ art: 'dokument', schritt: 'render_report' }]);
  });

  it('der Probelauf von send_email gibt den Text gekappt mit (E24)', async () => {
    await import('../services/actions/steps-io.js');
    const context = buildSystemContextTree({ appId: 1, username: 'tester' });
    const out = (
      await getStepHandler('send_email')!(
        {
          type: 'send_email',
          to: 'a@b.test',
          subject: 'S',
          body: 'x'.repeat(MAILTEXT_VORSCHAU + 50),
        } as never,
        {
          context,
          vars: {},
          isAdmin: false,
          dryRun: true,
          signal: new AbortController().signal,
          client: undefined as never,
          events: [],
          notifications: [],
          artifacts: [],
          invokeStack: [1],
        }
      )
    ).output as { body: string };
    expect(out.body).toHaveLength(MAILTEXT_VORSCHAU + 1);
  });
});

describe('Abdruck der Lage (E22)', () => {
  const basis = {
    stand: 'ok' as const,
    datensaetze: [
      {
        collection: 'r',
        recordKey: 'r1',
        art: 'geaendert' as const,
        felder: [{ feld: 's', vorher: 'a', nachher: 'b' }],
      },
      {
        collection: 'r',
        recordKey: 'uuid-1',
        art: 'neu' as const,
        felder: [{ feld: 'at', vorher: null, nachher: '12:00' }],
      },
    ],
    nachAussen: [{ art: 'mail' as const, schritt: 'send_email', an: 'a@b.test', betreff: 'S' }],
  };

  it('bleibt gleich bei neuen Schlüsseln und Werten neuer Datensätze', () => {
    const anders = {
      ...basis,
      datensaetze: [
        basis.datensaetze[0]!,
        {
          ...basis.datensaetze[1]!,
          recordKey: 'uuid-2',
          felder: [{ feld: 'at', vorher: null, nachher: '12:01' }],
        },
      ],
    };
    expect(vorschauAbdruck(anders)).toBe(vorschauAbdruck(basis));
  });

  it('ändert sich, wenn ein bestehender Datensatz inzwischen anders aussieht oder die Mail woanders hingeht', () => {
    const vorherAnders = {
      ...basis,
      datensaetze: [
        { ...basis.datensaetze[0]!, felder: [{ feld: 's', vorher: 'x', nachher: 'b' }] },
        basis.datensaetze[1]!,
      ],
    };
    expect(vorschauAbdruck(vorherAnders)).not.toBe(vorschauAbdruck(basis));
    expect(
      vorschauAbdruck({ ...basis, nachAussen: [{ ...basis.nachAussen[0]!, an: 'c@d.test' }] })
    ).not.toBe(vorschauAbdruck(basis));
  });
});
