// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  redact,
  describeUserAgent,
  buildUserBundle,
  buildAdminBundle,
  formatBundle,
  type SessionFacts,
} from '../diagnostics.js';

const REQUEST_ID = 'a1b2c3d4-5566-4788-99aa-bbccddeeff00';
const JWT = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.abcDEF123_-xyz';

function facts(over: Partial<SessionFacts> = {}): SessionFacts {
  return {
    clientTime: '2026-07-03T10:00:00.000Z',
    version: '1.4.0',
    requestId: REQUEST_ID,
    locale: 'de',
    theme: 'dark',
    online: true,
    ...over,
  };
}

const id = (k: string) => k;

describe('redact (heuristic PII masking)', () => {
  it('masks email, IBAN, IPv4, long numbers, tokens and spaced phone numbers', () => {
    const out = redact('mail max@firma.de iban DE89 3704 0044 0532 0130 00 ip 10.0.0.4 tel +49 170 1234567');
    expect(out).not.toContain('max@firma.de');
    expect(out).not.toContain('DE89');
    expect(out).not.toContain('10.0.0.4');
    expect(out).not.toContain('1234567');
    expect(out).toContain('[email]');
    expect(out).toContain('[iban]');
  });

  it('masks a bearer/JWT token', () => {
    expect(redact(`auth Bearer ${JWT}`)).not.toContain('eyJ');
  });

  it('leaves a UUID untouched (the requestId must survive)', () => {
    expect(redact(`ref ${REQUEST_ID}`)).toContain(REQUEST_ID);
  });
});

describe('describeUserAgent', () => {
  it('derives coarse browser + OS', () => {
    expect(describeUserAgent('Mozilla/5.0 (Windows NT 10.0) Chrome/120 Safari/537')).toBe('Chrome · Windows');
    expect(describeUserAgent('Mozilla/5.0 (Macintosh; Mac OS X) Firefox/121')).toBe('Firefox · macOS');
    expect(describeUserAgent(undefined)).toBe('unknown');
  });
});

describe('buildUserBundle — allowlist + redaction (support-safe by construction)', () => {
  it('keeps the requestId intact and redacts free-text error messages', () => {
    const bundle = buildUserBundle(
      facts({
        recentErrors: [
          { at: '10:01', code: 'INTERNAL_ERROR', message: `boom for max@firma.de token ${JWT}`, requestId: REQUEST_ID },
        ],
      })
    );
    const text = formatBundle(bundle, id);
    expect(text).toContain(REQUEST_ID); // structural + error requestId survive
    expect(text).not.toContain('max@firma.de');
    expect(text).not.toContain('eyJ'); // token never survives
  });

  it('NEVER emits admin-only extras even when present in the facts', () => {
    const bundle = buildUserBundle(
      facts({
        runtime: { uptimeSec: 4242, sseUsers: 7, sseConnections: 9 },
        contextScopes: ['params', 'page', 'user'],
        events: [{ at: '10:02', name: 'order:approved', source: 'server' }],
      })
    );
    const text = formatBundle(bundle, id);
    expect(text).not.toContain('4242');
    expect(text).not.toContain('order:approved');
    expect(text).not.toContain('sseConnections');
    // But the ordinary user sections are there.
    expect(text).toContain('session.section.reference');
  });
});

describe('buildAdminBundle', () => {
  it('adds runtime, state scopes and the event timeline on top of the user sections', () => {
    const bundle = buildAdminBundle(
      facts({
        runtime: { uptimeSec: 4242, sseUsers: 7, sseConnections: 9 },
        contextScopes: ['params', 'page', 'user'],
        events: [{ at: '10:02', name: 'order:approved', source: 'server' }],
      })
    );
    const text = formatBundle(bundle, id);
    expect(text).toContain('4242');
    expect(text).toContain('order:approved');
    expect(text).toContain('params, page, user');
  });
});
