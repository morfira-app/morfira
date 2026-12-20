import { describe, it, expect, afterEach, vi } from 'vitest';

import {
  isPrivateIp,
  isLinkLocalIp,
  assertPublicHttpUrl,
  assertPluginUrl,
  hostAllowed,
} from '../services/actions/url-guard.js';

describe('isPrivateIp', () => {
  it.each([
    '127.0.0.1',
    '10.1.2.3',
    '172.16.0.1',
    '172.31.255.255',
    '192.168.0.1',
    '169.254.169.254', // cloud metadata
    '100.64.0.1', // CGNAT
    '0.0.0.0',
    '224.0.0.1', // multicast
    '255.255.255.255',
    '::1',
    '::',
    'fc00::1',
    'fd12:3456::1',
    'fe80::1',
    '::ffff:127.0.0.1', // IPv4-mapped loopback
    '::ffff:10.0.0.1',
  ])('treats %s as private', (ip) => {
    expect(isPrivateIp(ip)).toBe(true);
  });

  it.each(['8.8.8.8', '93.184.216.34', '172.32.0.1', '2606:4700::1111', '::ffff:8.8.8.8'])(
    'treats %s as public',
    (ip) => {
      expect(isPrivateIp(ip)).toBe(false);
    }
  );

  it('fails closed on unparseable input', () => {
    expect(isPrivateIp('not-an-ip')).toBe(true);
  });
});

describe('assertPublicHttpUrl', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it('rejects non-http(s) protocols', async () => {
    await expect(assertPublicHttpUrl('ftp://example.com')).rejects.toThrow('only http(s)');
    await expect(assertPublicHttpUrl('file:///etc/passwd')).rejects.toThrow('only http(s)');
  });

  it.each([
    'http://127.0.0.1/admin',
    'http://10.0.0.5:3001/api',
    'http://169.254.169.254/latest/meta-data',
    'http://[::1]:8080/',
    'http://localhost:3001/api',
    'http://foo.localhost/',
  ])('rejects private target %s without DNS', async (url) => {
    await expect(assertPublicHttpUrl(url, { resolveDns: false })).rejects.toThrow('private range');
  });

  it('accepts a public IP literal', async () => {
    await expect(
      assertPublicHttpUrl('https://93.184.216.34/x', { resolveDns: false })
    ).resolves.toBeUndefined();
  });

  it('skips the DNS lookup for hostnames when resolveDns is false (dry run)', async () => {
    await expect(
      assertPublicHttpUrl('https://surely-not-resolvable.invalid/x', { resolveDns: false })
    ).resolves.toBeUndefined();
  });

  it('rejects hostnames that do not resolve', async () => {
    await expect(assertPublicHttpUrl('https://surely-not-resolvable.invalid/x')).rejects.toThrow(
      'cannot resolve'
    );
  });

  it('allows private targets with HTTP_STEP_ALLOW_PRIVATE=true', async () => {
    vi.stubEnv('HTTP_STEP_ALLOW_PRIVATE', 'true');
    await expect(assertPublicHttpUrl('http://10.0.0.5/api')).resolves.toBeUndefined();
    // Protocol check still applies even with the opt-in.
    await expect(assertPublicHttpUrl('ftp://example.com')).rejects.toThrow('only http(s)');
  });

  it('allows a private host on the per-connector allowlist, but not others (F2)', async () => {
    // An internal hostname is blocked without the allowlist (does not resolve publicly); with it,
    // the allowlist short-circuits *before* the DNS lookup so the internal host is reachable.
    await expect(assertPublicHttpUrl('http://core-backend:8000/api')).rejects.toThrow(
      'cannot resolve'
    );
    await expect(
      assertPublicHttpUrl('http://core-backend:8000/api', { allowHosts: ['core-backend'] })
    ).resolves.toBeUndefined();
    // localhost + a literal private IP are allowlistable too (host-exact, before their own checks).
    await expect(
      assertPublicHttpUrl('http://localhost:8000/x', { allowHosts: ['localhost'] })
    ).resolves.toBeUndefined();
    await expect(
      assertPublicHttpUrl('http://10.0.0.5/x', { resolveDns: false, allowHosts: ['10.0.0.5'] })
    ).resolves.toBeUndefined();
    // A different host on the allowlist does not help the private IP through.
    await expect(
      assertPublicHttpUrl('http://10.0.0.5/x', { resolveDns: false, allowHosts: ['core-backend'] })
    ).rejects.toThrow('private range');
    // The allowlist never lifts the protocol check.
    await expect(
      assertPublicHttpUrl('ftp://core-backend/x', { allowHosts: ['core-backend'] })
    ).rejects.toThrow('only http(s)');
  });
});

describe('hostAllowed (F2)', () => {
  it('matches case-insensitively and ignores IPv6 brackets/whitespace', () => {
    expect(hostAllowed('core-backend', ['CORE-Backend'])).toBe(true);
    expect(hostAllowed('core-backend', [' core-backend '])).toBe(true);
    expect(hostAllowed('other', ['core-backend'])).toBe(false);
  });
  it('is never true for an empty or missing allowlist', () => {
    expect(hostAllowed('core-backend', [])).toBe(false);
    expect(hostAllowed('core-backend', undefined)).toBe(false);
  });
});

describe('isLinkLocalIp (AL6)', () => {
  it('flags only the link-local/metadata range', () => {
    expect(isLinkLocalIp('169.254.169.254')).toBe(true); // cloud metadata
    expect(isLinkLocalIp('fe80::1')).toBe(true);
    expect(isLinkLocalIp('10.0.0.5')).toBe(false); // private but a legit plugin host
    expect(isLinkLocalIp('127.0.0.1')).toBe(false);
    expect(isLinkLocalIp('203.0.113.5')).toBe(false);
  });
});

describe('assertPluginUrl (AL6)', () => {
  it('allows internal/private plugin hosts (capability is the allowlist)', async () => {
    await expect(assertPluginUrl('http://10.0.0.5:8080/')).resolves.toBeUndefined();
    await expect(assertPluginUrl('http://127.0.0.1:8080/')).resolves.toBeUndefined();
  });

  it('always blocks the link-local/metadata range and non-http(s) schemes', async () => {
    await expect(assertPluginUrl('http://169.254.169.254/latest/meta-data')).rejects.toThrow(
      /link-local|metadata/
    );
    await expect(assertPluginUrl('file:///etc/passwd')).rejects.toThrow(/only http\(s\)/);
  });
});
