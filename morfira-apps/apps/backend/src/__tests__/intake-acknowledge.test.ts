/**
 * Intake never loses a source before its document is stored (README limitation “document intake
 * from folder or WebDAV deletes before saving”, fixed 2026-12).
 *
 * Two layers:
 * - pollIntake (database and storage mocked): every message is stored on its own, the provider
 *   learns the outcome via `acknowledge`, and the sync state follows that outcome;
 * - the folder provider on a real temporary directory: it deletes or moves only `stored` files.
 */
import { createHash } from 'node:crypto';
import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { queryMock, emitSpy, writeResourceMock } = vi.hoisted(() => ({
  queryMock: vi.fn(),
  emitSpy: vi.fn(),
  writeResourceMock: vi.fn(),
}));

vi.mock('../db/pool.js', () => ({ pool: { query: queryMock } }));
vi.mock('../services/resource-storage.js', () => ({
  writeResource: writeResourceMock,
  attachmentMimeFor: (m: string) => (['application/pdf', 'text/plain'].includes(m) ? m : undefined),
  safeAttachmentName: (m: string) => `stored_${m.replace('/', '_')}`,
  MAX_RESOURCE_BYTES: 1000,
  resourceSha256: (b: Buffer) => createHash('sha256').update(b).digest('hex'),
}));
vi.mock('../services/workflows/event-bus.js', () => ({ emitWorkflowEvent: emitSpy }));
vi.mock('../services/secrets/index.js', () => ({ resolveSecret: () => Promise.resolve('pw') }));

import { pollIntake, type IntakeRow } from '../services/intake/service.js';
import { getIntakeProvider, registerIntakeProvider } from '../services/intake/registry.js';
import '../services/intake/providers/filesystem.js';
import type {
  IntakeFetchResult,
  IntakeHandled,
  IntakeMessage,
  IntakeProvider,
} from '../services/intake/types.js';

const fileMessage = (id: string, bytes: Buffer): IntakeMessage => ({
  messageId: id,
  from: '',
  subject: id,
  date: '2026-12-16T08:00:00.000Z',
  text: '',
  attachments: [{ filename: id, mimeType: 'application/pdf', bytes }],
});

const persistedState = () => {
  const update = queryMock.mock.calls.find((c) =>
    String(c[0]).includes('UPDATE app.application_intake')
  );
  return update ? (JSON.parse((update[1] as string[])[0]!) as unknown) : undefined;
};

beforeEach(() => {
  queryMock.mockReset();
  emitSpy.mockReset();
  writeResourceMock.mockReset();
  writeResourceMock.mockResolvedValue(undefined);
  let id = 100;
  queryMock.mockImplementation((sql: string) =>
    Promise.resolve(sql.includes('INSERT INTO') ? { rows: [{ id: ++id }] } : { rows: [] })
  );
});

describe('pollIntake reports the outcome per message', () => {
  const row: IntakeRow = {
    id: 9,
    appId: 4,
    intakeType: 'webdav',
    config: { baseUrl: 'https://dav.example', username: 'u', path: '/scan' },
    secretRef: null,
    syncState: { seen: { old: '1' } },
  };

  it('stores the others when one fails, and acknowledges stored, kept and failed', async () => {
    const fetched: IntakeFetchResult = {
      messages: [
        fileMessage('a.pdf', Buffer.from('%PDF a')),
        fileMessage('b.pdf', Buffer.from('%PDF b')),
        fileMessage('big.pdf', Buffer.alloc(2000, 1)),
        fileMessage('c.pdf', Buffer.from('%PDF c')),
      ],
      nextState: { seen: { 'a.pdf': '1', 'b.pdf': '1', 'big.pdf': '1', 'c.pdf': '1' } },
    };
    writeResourceMock.mockImplementation((_app: number, _name: string, bytes: Buffer) =>
      bytes.toString().endsWith('b') ? Promise.reject(new Error('disk full')) : Promise.resolve()
    );
    const acknowledge = vi.fn<NonNullable<IntakeProvider['acknowledge']>>((_input, state) =>
      Promise.resolve({ nextState: { ...state, seen: { acknowledged: '1' } }, errors: [] })
    );
    registerIntakeProvider('webdav', { fetchNew: () => Promise.resolve(fetched), acknowledge });

    await expect(pollIntake(row)).rejects.toThrow('disk full');

    // c.pdf after the failing b.pdf was still stored.
    expect(writeResourceMock).toHaveBeenCalledTimes(3);
    const handled: IntakeHandled[] = acknowledge.mock.calls[0]![2];
    expect(handled).toEqual([
      { messageId: 'a.pdf', outcome: 'stored' },
      { messageId: 'b.pdf', outcome: 'failed' },
      { messageId: 'big.pdf', outcome: 'kept' },
      { messageId: 'c.pdf', outcome: 'stored' },
    ]);
    // The state the provider returned is what gets persisted.
    expect(persistedState()).toEqual({ seen: { acknowledged: '1' } });
  });

  it('keeps the old cursor of a provider without acknowledge when a message failed', async () => {
    writeResourceMock.mockRejectedValue(new Error('disk full'));
    registerIntakeProvider('imap', {
      fetchNew: () =>
        Promise.resolve({
          messages: [fileMessage('m1', Buffer.from('%PDF'))],
          nextState: { lastSeenUid: 12 },
        }),
    });
    await expect(
      pollIntake({
        ...row,
        intakeType: 'imap',
        config: { host: 'h', username: 'u' },
        syncState: { lastSeenUid: 11 },
      })
    ).rejects.toThrow('disk full');
    expect(persistedState()).toEqual({ lastSeenUid: 11 });
  });

  it('keeps the previous state when acknowledge itself throws', async () => {
    registerIntakeProvider('webdav', {
      fetchNew: () =>
        Promise.resolve({
          messages: [fileMessage('a.pdf', Buffer.from('%PDF'))],
          nextState: { seen: { 'a.pdf': '1' } },
        }),
      acknowledge: () => Promise.reject(new Error('share gone')),
    });
    await expect(pollIntake(row)).rejects.toThrow('share gone');
    expect(persistedState()).toEqual({ seen: { old: '1' } });
  });
});

describe('folder provider deletes and moves only stored files', () => {
  let dir: string;
  const provider = () => getIntakeProvider('filesystem')!;
  const pdf = (name: string) => writeFile(join(dir, name), '%PDF-1.4\n%%EOF\n');

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'intake-ack-'));
  });
  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  it('does not touch the folder while fetching', async () => {
    await pdf('a.pdf');
    const config = { path: dir, processedAction: 'delete' as const, readyDelaySeconds: 0 };
    const { messages } = await provider().fetchNew({ config, password: undefined, state: {} });
    expect(messages.map((m) => m.subject)).toEqual(['a.pdf']);
    expect(await readdir(dir)).toEqual(['a.pdf']);
  });

  it('deletes stored, keeps kept and failed — and delivers only the failed one again', async () => {
    for (const f of ['stored.pdf', 'kept.pdf', 'failed.pdf']) await pdf(f);
    const config = { path: dir, processedAction: 'delete' as const, readyDelaySeconds: 0 };
    const first = await provider().fetchNew({ config, password: undefined, state: {} });
    const outcome = (id: string) =>
      id.endsWith('stored.pdf') ? 'stored' : id.endsWith('kept.pdf') ? 'kept' : 'failed';
    const ack = await provider().acknowledge!(
      { config, password: undefined },
      first.nextState,
      first.messages.map((m) => ({ messageId: m.messageId, outcome: outcome(m.messageId) }))
    );
    expect(ack.errors).toEqual([]);
    expect((await readdir(dir)).sort()).toEqual(['failed.pdf', 'kept.pdf']);

    const second = await provider().fetchNew({ config, password: undefined, state: ack.nextState });
    expect(second.messages.map((m) => m.subject)).toEqual(['failed.pdf']);
  });

  it('moves stored files into .processed and does not deliver them again when recursive', async () => {
    await pdf('a.pdf');
    const config = {
      path: dir,
      processedAction: 'move' as const,
      recursive: true,
      readyDelaySeconds: 0,
    };
    const first = await provider().fetchNew({ config, password: undefined, state: {} });
    const ack = await provider().acknowledge!(
      { config, password: undefined },
      first.nextState,
      first.messages.map((m) => ({ messageId: m.messageId, outcome: 'stored' as const }))
    );
    expect(await readdir(join(dir, '.processed'))).toEqual(['a.pdf']);

    const second = await provider().fetchNew({ config, password: undefined, state: ack.nextState });
    expect(second.messages).toEqual([]);
  });

  it('reports a file it could not delete instead of failing the poll', async () => {
    const config = { path: dir, processedAction: 'delete' as const, readyDelaySeconds: 0 };
    const ack = await provider().acknowledge!({ config, password: undefined }, { seen: {} }, [
      { messageId: join(dir, 'missing.pdf'), outcome: 'stored' },
    ]);
    expect(ack.errors).toHaveLength(1);
    expect(ack.errors[0]).toContain('missing.pdf');
  });
});
