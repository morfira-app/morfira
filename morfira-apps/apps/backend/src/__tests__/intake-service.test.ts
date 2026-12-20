import { createHash } from 'node:crypto';
import { describe, it, expect, beforeEach, vi } from 'vitest';

const { queryMock, emitSpy, writeResourceMock, resolveSecretMock } = vi.hoisted(() => ({
  queryMock: vi.fn(),
  emitSpy: vi.fn(),
  writeResourceMock: vi.fn(),
  resolveSecretMock: vi.fn(),
}));

vi.mock('../db/pool.js', () => ({ pool: { query: queryMock } }));
vi.mock('../services/resource-storage.js', () => ({
  writeResource: writeResourceMock,
  attachmentMimeFor: (m: string) =>
    ['text/plain', 'application/pdf', 'image/png', 'application/xml'].includes(m) ? m : undefined,
  safeAttachmentName: (m: string) => `stored_${m.replace('/', '_')}`,
  MAX_RESOURCE_BYTES: 10_000_000,
  resourceSha256: (b: Buffer) => createHash('sha256').update(b).digest('hex'),
}));
vi.mock('../services/workflows/event-bus.js', () => ({ emitWorkflowEvent: emitSpy }));
vi.mock('../services/secrets/index.js', () => ({ resolveSecret: resolveSecretMock }));

import { pollIntake, type IntakeRow } from '../services/intake/service.js';
import { registerIntakeProvider } from '../services/intake/registry.js';
import type { IntakeFetchResult } from '../services/intake/types.js';

let fetchResult: IntakeFetchResult;

beforeEach(() => {
  queryMock.mockReset();
  emitSpy.mockReset();
  writeResourceMock.mockReset();
  resolveSecretMock.mockReset();
  writeResourceMock.mockResolvedValue(undefined);
  resolveSecretMock.mockResolvedValue('secret-pw');

  let id = 100;
  queryMock.mockImplementation((sql: string) => {
    if (sql.includes('INSERT INTO app.application_resource')) {
      return Promise.resolve({ rows: [{ id: ++id }] });
    }
    return Promise.resolve({ rows: [] });
  });

  // Fake provider registered under the shipped 'imap' key (real registry, no live IMAP).
  registerIntakeProvider('imap', { fetchNew: () => Promise.resolve(fetchResult) });
});

const row: IntakeRow = {
  id: 7,
  appId: 3,
  intakeType: 'imap',
  config: { host: 'mail.example', username: 'shared@example', mailbox: 'INBOX' },
  secretRef: 'db:mailbox_pass',
  syncState: {},
};

describe('pollIntake', () => {
  it('stores body + attachments, emits resource:uploaded per file and email:received per mail, persists sync_state', async () => {
    fetchResult = {
      messages: [
        {
          uid: 5,
          messageId: 'm1',
          from: 'kunde@example',
          subject: 'Rechnung',
          date: '2026-07-01T08:00:00.000Z',
          text: 'Anbei die Rechnung.',
          attachments: [
            { filename: 'r.pdf', mimeType: 'application/pdf', bytes: Buffer.from('%PDF') },
          ],
        },
        {
          uid: 6,
          messageId: 'm2',
          from: 'spam@example',
          subject: 'Leer',
          date: '2026-07-01T09:00:00.000Z',
          text: '',
          attachments: [],
        },
      ],
      nextState: { lastSeenUid: 6, uidValidity: '42' },
    };

    const result = await pollIntake(row);

    // Message 1 → body + pdf = 2 resources; message 2 → nothing.
    expect(result).toEqual({ messages: 2, resources: 2 });
    expect(writeResourceMock).toHaveBeenCalledTimes(2);
    // Every file from the inbox carries the checksum of its bytes (ADR 0319, mig. 210).
    const inserts = queryMock.mock.calls.filter(([sql]) =>
      String(sql).includes('INSERT INTO app.application_resource')
    );
    for (const [, params] of inserts) {
      const bytes = writeResourceMock.mock.calls.find(
        (c) => c[1] === (params as unknown[])[2]
      )![2] as Buffer;
      expect((params as unknown[])[6]).toBe(createHash('sha256').update(bytes).digest('hex'));
    }

    const resourceEvents = emitSpy.mock.calls.filter((c) => c[0] === 'resource:uploaded');
    const mailEvents = emitSpy.mock.calls.filter((c) => c[0] === 'email:received');
    expect(resourceEvents).toHaveLength(2);
    expect(mailEvents).toHaveLength(2); // aggregated per mail, including those without resources

    // resource:uploaded payload matches the upload-route shape (existing triggers keep working).
    expect(resourceEvents[0]![1]).toMatchObject({
      appId: 3,
      filename: 'Rechnung.txt',
      mimeType: 'text/plain',
    });
    expect(mailEvents[0]![1]).toMatchObject({
      appId: 3,
      intakeId: 7,
      messageId: 'm1',
      from: 'kunde@example',
      subject: 'Rechnung',
      resourceIds: expect.arrayContaining([expect.any(Number)]),
    });

    // sync_state persisted with the provider's nextState.
    const update = queryMock.mock.calls.find((c) =>
      String(c[0]).includes('UPDATE app.application_intake')
    );
    expect(update).toBeDefined();
    expect(update![1]).toEqual([JSON.stringify({ lastSeenUid: 6, uidValidity: '42' }), 7]);
  });

  it('resolves the mailbox password through the secrets seam', async () => {
    fetchResult = { messages: [], nextState: { lastSeenUid: 0 } };
    await pollIntake(row);
    expect(resolveSecretMock).toHaveBeenCalledWith('db:mailbox_pass', { appId: 3 });
  });

  it('defaults the aggregated event to email:received but honours a configured targetEvent', async () => {
    fetchResult = {
      messages: [
        {
          uid: 1,
          messageId: 'm',
          from: 'a',
          subject: 's',
          date: '2026-07-01T00:00:00.000Z',
          text: 'hi',
          attachments: [],
        },
      ],
      nextState: { lastSeenUid: 1 },
    };
    await pollIntake({ ...row, config: { ...row.config, targetEvent: 'post:eingang' } });
    expect(emitSpy.mock.calls.some((c) => c[0] === 'post:eingang')).toBe(true);
    expect(emitSpy.mock.calls.some((c) => c[0] === 'email:received')).toBe(false);
  });

  // ADR 0312: what is not taken over is stated in the event — a workflow can react to it.
  it('legt XML ab und nennt übergangene Anhänge samt Grund am Mail-Ereignis', async () => {
    fetchResult = {
      messages: [
        {
          uid: 9,
          messageId: 'm9',
          from: 'lieferant@example',
          subject: 'Rechnung 4711',
          date: '2026-10-23T08:00:00.000Z',
          text: '',
          attachments: [
            { filename: 'xrechnung.xml', mimeType: 'application/xml', bytes: Buffer.from('<x/>') },
            {
              filename: 'tool.exe',
              mimeType: 'application/x-msdownload',
              bytes: Buffer.from('MZ'),
            },
            { filename: 'leer.pdf', mimeType: 'application/pdf', bytes: Buffer.alloc(0) },
          ],
        },
      ],
      nextState: { lastSeenUid: 9 },
    };
    const result = await pollIntake(row);

    expect(result).toEqual({ messages: 1, resources: 1 });
    const stored = emitSpy.mock.calls.filter((c) => c[0] === 'resource:uploaded');
    expect(stored.map((c) => (c[1] as { mimeType: string }).mimeType)).toEqual(['application/xml']);

    const mail = emitSpy.mock.calls.find((c) => c[0] === 'email:received');
    expect((mail![1] as { skipped: unknown }).skipped).toEqual([
      { filename: 'tool.exe', mimeType: 'application/x-msdownload', reason: 'type' },
      { filename: 'leer.pdf', mimeType: 'application/pdf', reason: 'size' },
    ]);
  });

  it('trägt kein skipped ins Ereignis, wenn alles übernommen wurde', async () => {
    fetchResult = {
      messages: [
        {
          uid: 10,
          messageId: 'm10',
          from: 'a',
          subject: 's',
          date: '2026-10-23T08:00:00.000Z',
          text: '',
          attachments: [
            { filename: 'r.pdf', mimeType: 'application/pdf', bytes: Buffer.from('%PDF') },
          ],
        },
      ],
      nextState: { lastSeenUid: 10 },
    };
    await pollIntake(row);
    const mail = emitSpy.mock.calls.find((c) => c[0] === 'email:received');
    expect(mail![1]).not.toHaveProperty('skipped');
  });
});
