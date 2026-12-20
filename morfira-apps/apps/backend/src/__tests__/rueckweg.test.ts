import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { auftragsErgebnis, legeAuftragAb, rueckwegLage } from '../services/betreuung/rueckweg.js';

/**
 * Guard for ADR 0519: the backend files a job only if the return path has reported in during the
 * last 10 minutes, and only one per job at a time; the file contains identifier, job, time and
 * requester — no command. Counterpart: scripts/__tests__/rueckweg.test.sh.
 */

let dir: string;
const jetzt = new Date('2026-11-24T12:00:00Z');
const lebenszeichen = (at: string) =>
  writeFile(
    path.join(dir, 'meldungen', 'rueckweg.json'),
    JSON.stringify({ job: 'rueckweg', ok: true, at })
  );

beforeEach(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'rueckweg-'));
  await mkdir(path.join(dir, 'meldungen'));
});
afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('Rückweg zum Host', () => {
  it('refuses without a return path, without BACKUP_DIR and with a stale sign of life', async () => {
    expect(await legeAuftragAb('neustart', 'betreuer:x', jetzt, dir)).toEqual({
      ok: false,
      grund: 'rueckweg_fehlt',
    });
    expect(await legeAuftragAb('neustart', 'betreuer:x', jetzt, undefined)).toEqual({
      ok: false,
      grund: 'rueckweg_fehlt',
    });
    await lebenszeichen('2026-11-24T11:49:00Z'); // 11 Minuten alt
    expect((await rueckwegLage(jetzt, dir)).lage).toBe('gestoert');
    expect(await legeAuftragAb('neustart', 'betreuer:x', jetzt, dir)).toEqual({
      ok: false,
      grund: 'rueckweg_fehlt',
    });
    expect(await readdir(dir)).toEqual(['meldungen']);
  });

  it('writes one order with id, job, time and requester — and no second one while it waits', async () => {
    await lebenszeichen('2026-11-24T11:59:00Z');
    const a = await legeAuftragAb('neustart', 'betreuer:Systemhaus', jetzt, dir);
    expect(a.ok).toBe(true);
    const datei = JSON.parse(await readFile(path.join(dir, 'auftraege', 'neustart.json'), 'utf8'));
    expect(datei).toEqual({
      format: 'morfiraAuftrag:1',
      kennung: a.ok ? a.kennung : '',
      job: 'neustart',
      am: jetzt.toISOString(),
      auftraggeber: 'betreuer:Systemhaus',
    });
    expect(await readdir(path.join(dir, 'auftraege'))).toEqual(['neustart.json']); // no .tmp leftover
    expect(await legeAuftragAb('neustart', 'betreuer:Systemhaus', jetzt, dir)).toEqual({
      ok: false,
      grund: 'laeuft_schon',
    });
  });

  it('reads the host result of the last order', async () => {
    await writeFile(
      path.join(dir, 'meldungen', 'auftrag-neustart.json'),
      JSON.stringify({
        job: 'auftrag-neustart',
        ok: false,
        at: '2026-11-24T12:01:00Z',
        detail: 'nach 300 s nicht gesund',
      })
    );
    expect(await auftragsErgebnis('neustart', dir)).toMatchObject({
      kind: 'da',
      ok: false,
      detail: 'nach 300 s nicht gesund',
    });
  });
});
