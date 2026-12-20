// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { createHash, randomBytes } from 'node:crypto';

import {
  abdruecke,
  alsAbdruck,
  bewerteVertrauen,
  derAusPem,
  istFirefox,
  systemAus,
} from '../geraet.js';

/**
 * "Dieses Gerät einrichten" (Set up this device) (ADR 0585), the pure building blocks. The main
 * promise: **only a running service worker means "trusted"**, only a `SecurityError` means "not
 * trusted". Everything else is "unknown", never green.
 */

const UA = {
  androidChrome:
    'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36',
  androidFirefox: 'Mozilla/5.0 (Android 14; Mobile; rv:133.0) Gecko/133.0 Firefox/133.0',
  iphone:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
  iphoneFirefox:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/133.0 Mobile/15E148 Safari/605.1.15',
  ipadOs:
    'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
  windows:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
  linuxFirefox: 'Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0',
};

describe('systemAus / istFirefox', () => {
  it('recognises the systems that need different steps', () => {
    expect(systemAus(UA.androidChrome)).toBe('android');
    expect(systemAus(UA.androidFirefox)).toBe('android');
    expect(systemAus(UA.iphone)).toBe('ios');
    expect(systemAus(UA.windows)).toBe('windows');
    expect(systemAus(UA.linuxFirefox)).toBe('linux');
    expect(systemAus(UA.ipadOs)).toBe('macos');
    expect(systemAus('curl/8')).toBe('unbekannt');
  });

  it('takes an iPad that claims to be a Mac for iOS (touch gives it away)', () => {
    expect(systemAus(UA.ipadOs, 5)).toBe('ios');
  });

  it('counts Firefox with its own store, but not Firefox on iOS (WebKit, system store)', () => {
    expect(istFirefox(UA.androidFirefox)).toBe(true);
    expect(istFirefox(UA.linuxFirefox)).toBe(true);
    expect(istFirefox(UA.iphoneFirefox)).toBe(false);
    expect(istFirefox(UA.androidChrome)).toBe(false);
  });
});

describe('bewerteVertrauen', () => {
  const basis = {
    sichererKontext: true,
    eigeneCa: true as boolean | null,
    firefox: false,
    probe: 'ohne' as 'ohne' | 'bestanden' | 'gescheitert',
  };
  it('calls only a running service worker trusted', () => {
    expect(bewerteVertrauen({ ...basis, sw: { art: 'laeuft' } })).toBe('vertraut');
  });
  it('never calls Firefox trusted: it runs the service worker after a clicked-away warning too', () => {
    expect(bewerteVertrauen({ ...basis, firefox: true, sw: { art: 'laeuft' } })).toBe(
      'firefoxUngewiss'
    );
    const sw = { art: 'fehler' as const, name: 'SecurityError', meldung: 'x' };
    expect(bewerteVertrauen({ ...basis, firefox: true, sw })).toBe('nichtVertraut');
  });
  it('reads a SecurityError as a clicked-away warning', () => {
    const sw = { art: 'fehler' as const, name: 'SecurityError', meldung: 'SSL certificate error' };
    expect(bewerteVertrauen({ ...basis, sw })).toBe('nichtVertraut');
  });
  it('trusts the check port in Firefox, where exceptions hold per port (ADR 0587)', () => {
    const laeuft = { art: 'laeuft' as const };
    expect(bewerteVertrauen({ ...basis, firefox: true, probe: 'bestanden', sw: laeuft })).toBe(
      'vertraut'
    );
    expect(bewerteVertrauen({ ...basis, firefox: true, probe: 'gescheitert', sw: laeuft })).toBe(
      'nichtBestaetigt'
    );
  });
  it('needs the service worker besides the check port elsewhere (Chrome: exceptions per name)', () => {
    expect(bewerteVertrauen({ ...basis, probe: 'bestanden', sw: { art: 'laeuft' } })).toBe(
      'vertraut'
    );
    expect(bewerteVertrauen({ ...basis, probe: 'bestanden', sw: { art: 'haengt' } })).toBe(
      'unbekannt'
    );
    expect(bewerteVertrauen({ ...basis, probe: 'gescheitert', sw: { art: 'laeuft' } })).toBe(
      'nichtBestaetigt'
    );
  });
  it('lets a SecurityError win over a passed check port', () => {
    const sw = { art: 'fehler' as const, name: 'SecurityError', meldung: 'x' };
    expect(bewerteVertrauen({ ...basis, probe: 'bestanden', sw })).toBe('nichtVertraut');
  });

  it('is „unbekannt“ for anything else — never green (Gegenprobe)', () => {
    const anders = { art: 'fehler' as const, name: 'TypeError', meldung: 'x' };
    expect(bewerteVertrauen({ ...basis, sw: anders })).toBe('unbekannt');
    expect(bewerteVertrauen({ ...basis, sw: { art: 'haengt' } })).toBe('unbekannt');
    expect(bewerteVertrauen({ ...basis, sw: { art: 'ohne' } })).toBe('unbekannt');
    expect(bewerteVertrauen({ ...basis, eigeneCa: null, sw: { art: 'laeuft' } })).toBe(
      'unbekannt'
    );
  });
  it('needs nothing with a public certificate, and names a page without https', () => {
    expect(bewerteVertrauen({ ...basis, eigeneCa: false, sw: { art: 'laeuft' } })).toBe(
      'oeffentlich'
    );
    expect(
      bewerteVertrauen({ ...basis, sichererKontext: false, sw: { art: 'ohne' } })
    ).toBe('ohneHttps');
  });
});

describe('Fingerabdruck', () => {
  const der = randomBytes(300);
  const pem = `-----BEGIN CERTIFICATE-----\n${der.toString('base64').replace(/.{1,64}/g, '$&\n')}-----END CERTIFICATE-----\n`;
  const erwartet = (algo: string) =>
    createHash(algo).update(der).digest('hex').toUpperCase().match(/../g)!.join(':');

  it('hashes exactly the DER bytes inside the PEM, like devices and openssl do', async () => {
    expect(derAusPem(pem)).toEqual(new Uint8Array(der));
    expect(await abdruecke(pem)).toEqual({ sha256: erwartet('sha256'), sha1: erwartet('sha1') });
  });

  it('refuses something that is not base64', async () => {
    expect(derAusPem('<!doctype html>')).toBeNull();
    expect(await abdruecke('<!doctype html>')).toBeNull();
  });

  it('writes bytes as upper-case hex with colons', () => {
    expect(alsAbdruck(new Uint8Array([0, 15, 255]).buffer)).toBe('00:0F:FF');
  });
});
