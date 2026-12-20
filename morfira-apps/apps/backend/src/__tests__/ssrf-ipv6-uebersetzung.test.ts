import { describe, it, expect, vi, beforeEach } from 'vitest';

// GUARD against IPv6 spellings that bypass the SSRF guard (ADR 0168).
//
// `new URL('http://[::ffff:127.0.0.1]/').hostname` yields `[::ffff:7f00:1]` — the hex form. The
// guard recognized an embedded IPv4 only in dotted form and thus considered loopback public.
// The same held for every translation range (NAT64, 6to4, IPv4-compatible …) that it did not
// know at all, and for `isLinkLocalIp`, the bolt of the plugin addresses. What is checked here is what
// actually arrives: the URL as a step carries it, and the address that DNS returns.

const dns = vi.hoisted(() => ({ addresses: [] as Array<{ address: string; family: number }> }));
vi.mock('node:dns/promises', () => ({
  lookup: vi.fn(async () => dns.addresses),
}));

import {
  assertPluginUrl,
  assertPublicHttpUrl,
  isLinkLocalIp,
  isPrivateIp,
} from '../services/actions/url-guard.js';

describe('SSRF-Guard: eingebettete IPv4 in IPv6', () => {
  beforeEach(() => {
    dns.addresses = [];
  });

  it.each([
    // **The finding:** mapped, as `URL` rewrites it (hex) — loopback and metadata endpoint
    'http://[::ffff:127.0.0.1]/',
    'http://[::ffff:7f00:1]/',
    'http://[::ffff:a9fe:a9fe]/latest/meta-data',
    'http://[::ffff:a00:5]:3001/api',
    // further translation ranges
    'http://[::ffff:0:7f00:1]/', // SIIT
    'http://[::127.0.0.1]/', // IPv4-kompatibel (URL macht daraus ::7f00:1)
    'http://[64:ff9b::7f00:1]/', // NAT64
    'http://[64:ff9b::a9fe:a9fe]/',
    'http://[64:ff9b:1::1]/', // NAT64 lokale Nutzung
    'http://[2002:7f00:1::]/', // 6to4
    'http://[2002:c0a8:1::1]/',
    'http://[2001:0:7f00:1::]/', // Teredo, Server-IPv4
    // remaining reserved IPv6 ranges
    'http://[fec0::1]/',
    'http://[ff02::1]/',
    'http://[fd00::1]/',
    'http://[fe80::1]/',
  ])('weist %s als privat ab', async (url) => {
    await expect(assertPublicHttpUrl(url, { resolveDns: false })).rejects.toThrow('private range');
  });

  it.each([
    'http://[::ffff:cb00:7105]/', // 203.0.113.5 gemappt
    'http://[64:ff9b::cb00:7105]/',
    'http://[2002:cb00:7105::1]/',
    'http://[2606:4700::1111]/',
  ])('lässt eine öffentliche Adresse %s durch', async (url) => {
    // A guard that also blocks public targets would be switched off.
    await expect(assertPublicHttpUrl(url, { resolveDns: false })).resolves.toBeUndefined();
  });

  it('prüft auch die Hex-Form, die DNS liefert', async () => {
    dns.addresses = [{ address: '::ffff:7f00:1', family: 6 }];
    await expect(assertPublicHttpUrl('https://intern.example/x')).rejects.toThrow('private range');
    dns.addresses = [{ address: '64:ff9b::a9fe:a9fe', family: 6 }];
    await expect(assertPluginUrl('http://plugin.example/run')).rejects.toThrow('link-local');
  });

  it('sperrt den Metadaten-Bereich für Plugins in jeder Schreibweise', async () => {
    for (const url of [
      'http://[::ffff:a9fe:a9fe]/',
      'http://[64:ff9b::a9fe:a9fe]/',
      'http://[2002:a9fe:a9fe::1]/',
    ]) {
      await expect(assertPluginUrl(url, { resolveDns: false })).rejects.toThrow('link-local');
    }
    // A private but not link-local plugin host stays allowed (operator network, AL6).
    await expect(
      assertPluginUrl('http://[::ffff:a00:5]:8080/', { resolveDns: false })
    ).resolves.toBeUndefined();
  });

  it('wertet Gleichbedeutendes gleich und Unlesbares als privat', () => {
    expect(isPrivateIp('::ffff:7f00:1')).toBe(isPrivateIp('::ffff:127.0.0.1'));
    expect(isLinkLocalIp('::ffff:a9fe:a9fe')).toBe(true);
    expect(isLinkLocalIp('::ffff:169.254.169.254')).toBe(true);
    expect(isLinkLocalIp('fe80::1%eth0')).toBe(true);
    expect(isPrivateIp('kein-ip')).toBe(true);
  });
});
