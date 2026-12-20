// @vitest-environment node
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { execFile, execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import type { AddressInfo } from 'node:net';

/**
 * The check script for RMM agents (ADR 0514, spike V4) — actually executed, against a server that
 * answers like `/api/betreuung/status?format=plugin`. What is checked is what an RMM tool evaluates:
 * the exit code following the monitoring plugin convention, the first line as text, the Datto format and
 * that every fault (wrong token, switched off, unreachable) is UNKNOWN and never OK.
 *
 * Plus an HTTPS server with a self-issued certificate (generated at runtime by `openssl`, no
 * key in the repo): an untrusted certificate is not a network problem and gets a message of its
 * own — an instance on the internal network often has one from its own certificate authority.
 *
 * This test does not check the PowerShell counterpart (`check_morfira.ps1`) — there is no pwsh in CI.
 */

const SKRIPT = resolve(__dirname, '../../public/betreuung/check_morfira.sh');
const TOKEN = 'mfb_testtoken';
let antwort = { status: 200, text: '' };
let server: Server;
let url = '';

function antworte(req: IncomingMessage, res: ServerResponse) {
  if (req.url !== '/api/betreuung/status?format=plugin') {
    res.writeHead(404).end();
    return;
  }
  if (req.headers.authorization !== `Bearer ${TOKEN}`) {
    res.writeHead(401).end('{"code":"INVALID_TOKEN"}');
    return;
  }
  res.writeHead(antwort.status, { 'Content-Type': 'text/plain' }).end(antwort.text);
}

/** Self-issued for 127.0.0.1 — like Caddy's internal certificate authority: no client trusts it. */
const OPENSSL = (() => {
  try {
    execFileSync('openssl', ['version'], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
})();
const ordner = mkdtempSync(join(tmpdir(), 'check-skript-'));
const ZERTIFIKAT = join(ordner, 'ca.pem');
let tlsServer: Server | undefined;
let tlsUrl = '';

beforeAll(async () => {
  server = createServer(antworte);
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  if (!OPENSSL) return;
  const schluessel = join(ordner, 'key.pem');
  execFileSync(
    'openssl',
    [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-days',
      '1',
      '-subj',
      '/CN=127.0.0.1',
      '-addext',
      'subjectAltName=IP:127.0.0.1',
      '-keyout',
      schluessel,
      '-out',
      ZERTIFIKAT,
    ],
    { stdio: 'ignore' }
  );
  tlsServer = createHttpsServer(
    { key: readFileSync(schluessel), cert: readFileSync(ZERTIFIKAT) },
    antworte
  );
  await new Promise<void>((ok) => tlsServer!.listen(0, '127.0.0.1', ok));
  tlsUrl = `https://127.0.0.1:${(tlsServer.address() as AddressInfo).port}`;
});
afterAll(async () => {
  await new Promise<void>((ok) => server.close(() => ok()));
  if (tlsServer) await new Promise<void>((ok) => tlsServer!.close(() => ok()));
  rmSync(ordner, { recursive: true, force: true });
});

/** Asynchronous: a synchronous call blocked the event loop, and the test server never answered. */
function lauf(
  env: Record<string, string>,
  args: string[] = []
): Promise<{ code: number | null; text: string }> {
  return new Promise((ok) => {
    execFile(
      'bash',
      [SKRIPT, ...args],
      { env: { PATH: process.env['PATH'] ?? '', ...env }, encoding: 'utf8', timeout: 30_000 },
      (err, stdout) => {
        const code = err ? (typeof err.code === 'number' ? err.code : null) : 0;
        ok({ code, text: stdout.trim() });
      }
    );
  });
}

const zeile = (status: string) =>
  `MORFIRA ${status} - offen: sicherungExtern | 'offen_muss'=1;;;0\n`;

describe('check_morfira.sh', async () => {
  it.each([
    ['OK', 0],
    ['WARNING', 1],
    ['CRITICAL', 2],
    ['UNKNOWN', 3],
  ])('reports %s with exit code %i and the first line as text', async (status, code) => {
    antwort = { status: 200, text: zeile(status) };
    const r = await lauf({ MORFIRA_URL: url, MORFIRA_TOKEN: TOKEN });
    expect(r.code).toBe(code);
    expect(r.text).toBe(zeile(status).trim());
  });

  it('takes the address and token as arguments too, with or without trailing slash', async () => {
    antwort = { status: 200, text: zeile('OK') };
    expect((await lauf({}, ['-u', `${url}/`, '-t', TOKEN])).code).toBe(0);
  });

  it('is UNKNOWN, never OK, for a wrong token, a switched-off module or an unreachable instance', async () => {
    expect(await lauf({ MORFIRA_URL: url, MORFIRA_TOKEN: 'mfb_falsch' })).toEqual({
      code: 3,
      text: 'MORFIRA UNKNOWN - Token ungültig, abgelaufen oder widerrufen (HTTP 401)',
    });
    antwort = { status: 403, text: '{"code":"FEATURE_DISABLED"}' };
    expect((await lauf({ MORFIRA_URL: url, MORFIRA_TOKEN: TOKEN })).text).toContain('(HTTP 403)');
    expect(await lauf({ MORFIRA_URL: 'http://127.0.0.1:9', MORFIRA_TOKEN: TOKEN })).toMatchObject({
      code: 3,
    });
    antwort = { status: 200, text: 'irgendetwas anderes' };
    expect((await lauf({ MORFIRA_URL: url, MORFIRA_TOKEN: TOKEN })).text).toBe(
      'MORFIRA UNKNOWN - Antwort nicht lesbar'
    );
  });

  it('says what is missing without address or token', async () => {
    expect(await lauf({ MORFIRA_TOKEN: TOKEN })).toMatchObject({
      code: 3,
      text: expect.stringContaining('keine Adresse'),
    });
    expect(await lauf({ MORFIRA_URL: url })).toMatchObject({
      code: 3,
      text: expect.stringContaining('kein Token'),
    });
  });

  it('speaks the Datto component format: exit 0 when in order, 1 for every alarm', async () => {
    antwort = { status: 200, text: zeile('CRITICAL') };
    const alarm = await lauf({ MORFIRA_URL: url, MORFIRA_TOKEN: TOKEN }, ['--datto']);
    expect(alarm.code).toBe(1);
    expect(alarm.text.split('\n')).toEqual([
      '<-Start Result->',
      `STATUS=${zeile('CRITICAL').trim()}`,
      '<-End Result->',
    ]);
    antwort = { status: 200, text: zeile('OK') };
    expect((await lauf({ MORFIRA_URL: url, MORFIRA_TOKEN: TOKEN }, ['--datto'])).code).toBe(0);
  });

  it.skipIf(!OPENSSL)(
    'names an untrusted certificate as such, not as an unreachable instance',
    async () => {
      antwort = { status: 200, text: zeile('OK') };
      expect(await lauf({ MORFIRA_URL: tlsUrl, MORFIRA_TOKEN: TOKEN })).toEqual({
        code: 3,
        text: 'MORFIRA UNKNOWN - Zertifikat nicht vertraut (curl 60) - CA der Instanz mit --cacert angeben',
      });
    }
  );

  it.skipIf(!OPENSSL)('trusts the instance once its CA is given with --cacert', async () => {
    antwort = { status: 200, text: zeile('WARNING') };
    expect(
      await lauf({ MORFIRA_URL: tlsUrl, MORFIRA_TOKEN: TOKEN }, ['--cacert', ZERTIFIKAT])
    ).toEqual({ code: 1, text: zeile('WARNING').trim() });
    expect(
      await lauf({ MORFIRA_URL: tlsUrl, MORFIRA_TOKEN: TOKEN, MORFIRA_CACERT: ZERTIFIKAT })
    ).toMatchObject({ code: 1 });
  });

  it.skipIf(!OPENSSL)('says so when the CA file cannot be read', async () => {
    const r = await lauf({ MORFIRA_URL: tlsUrl, MORFIRA_TOKEN: TOKEN }, [
      '--cacert',
      join(ordner, 'gibt-es-nicht.pem'),
    ]);
    expect(r.code).toBe(3);
    expect(r.text).toMatch(/^MORFIRA UNKNOWN - CA-Datei nicht lesbar \(curl 77\)/);
  });

  it('prüft die CA-Datei selbst — auch wenn curl sie mit Code 2 statt 77 meldet', async () => {
    // Newer curl versions (so the CI runner since 2026-12-03) report a missing CA file as
    // “Init fehlgeschlagen” (init failed; 2). A curl that does exactly that must not distort the message.
    const bin = join(ordner, 'curl-2');
    mkdirSync(bin, { recursive: true });
    writeFileSync(join(bin, 'curl'), '#!/bin/sh\nexit 2\n');
    chmodSync(join(bin, 'curl'), 0o755);
    const r = await lauf(
      {
        MORFIRA_URL: 'https://127.0.0.1:1',
        MORFIRA_TOKEN: TOKEN,
        PATH: `${bin}:${process.env['PATH'] ?? ''}`,
      },
      ['--cacert', join(ordner, 'gibt-es-nicht.pem')]
    );
    expect(r.code).toBe(3);
    expect(r.text).toMatch(/^MORFIRA UNKNOWN - CA-Datei nicht lesbar \(curl 77\)/);
  });
});
