import { describe, it, expect } from 'vitest';

import { AppError } from '../middleware/error-handler.js';
import {
  alsAnbieterFehler,
  anbieterFehler,
  bereinigteMeldung,
} from '../services/ai/anbieter-fehler.js';

/**
 * ADR 0248 — errors of an AI provider go outward only sanitized. Occasion: OpenRouter reported the
 * monthly limit with the key's administration link including its identifier, and the driver passed the body
 * through to every caller — all the way into chat elements of end users.
 */
describe('bereinigteMeldung', () => {
  it('nimmt die Meldung aus dem Rumpf und entfernt Links, Schlüssel, Kennungen, Adressen', () => {
    expect(
      bereinigteMeldung(
        '{"error":{"message":"Key limit exceeded. Manage it using https://openrouter.ai/keys/abc","code":403}}'
      )
    ).toBe('Key limit exceeded. Manage it using [link removed]');
    expect(bereinigteMeldung('invalid key sk-or-v1-0123456789abcdef for ops@firma.de')).toBe(
      'invalid key [key removed] for [address removed]'
    );
    expect(bereinigteMeldung('request 3a40f7cd97478c899b5643f7c2916b83 failed')).toBe(
      'request [identifier removed] failed'
    );
  });

  it('liest SDK-Meldungen mit vorangestelltem Status und kürzt lange Texte', () => {
    expect(
      bereinigteMeldung('400 {"type":"error","error":{"type":"x","message":"prompt is too long"}}')
    ).toBe('prompt is too long');
    expect(bereinigteMeldung('x '.repeat(200)).length).toBeLessThanOrEqual(162);
  });
});

describe('anbieterFehler', () => {
  it('ordnet nach Status ein und trägt den Code AI_PROVIDER_ERROR', () => {
    const e = anbieterFehler(402, '{"error":{"message":"Insufficient credits"}}', 'test');
    expect(e).toMatchObject({ statusCode: 502, code: 'AI_PROVIDER_ERROR' });
    expect(e.message).toBe(
      'The AI provider has run out of credit (HTTP 402). Provider: "Insufficient credits"'
    );
    expect(e.messageKey).toBe('serverErrors.anbieterFehlerKlassen.noCreditDetail');
    expect(e.messageParams).toEqual({ status: 402, detail: 'Insufficient credits' });
    const gedrosselt = anbieterFehler(429, '', 'test');
    expect(gedrosselt.message).toBe('The AI provider is currently throttling requests (HTTP 429).');
    expect(gedrosselt.messageKey).toBe('serverErrors.anbieterFehlerKlassen.throttled');
    expect(gedrosselt.messageParams).toEqual({ status: 429 });
  });
});

describe('alsAnbieterFehler', () => {
  it('lässt eigene Fehler der Plattform, wie sie sind', () => {
    const eigen = new AppError(504, 'AI_TIMEOUT', 'zu langsam');
    expect(alsAnbieterFehler(eigen, 'x')).toBe(eigen);
    const sonst = new Error('Programmfehler');
    expect(alsAnbieterFehler(sonst, 'x')).toBe(sonst);
  });

  it('bereinigt SDK-Fehler mit Status und Netzwerkfehler', () => {
    const sdk = Object.assign(new Error('401 {"error":{"message":"invalid x-api-key"}}'), {
      status: 401,
    });
    expect(alsAnbieterFehler(sdk, 'x')).toMatchObject({
      code: 'AI_PROVIDER_ERROR',
      message: 'The AI provider rejected the key (HTTP 401). Provider: "invalid x-api-key"',
      messageKey: 'serverErrors.anbieterFehlerKlassen.keyRejectedDetail',
      messageParams: { status: 401, detail: 'invalid x-api-key' },
    });
    expect(alsAnbieterFehler(new TypeError('fetch failed'), 'x')).toMatchObject({
      code: 'AI_PROVIDER_ERROR',
      message: 'The AI provider is not reachable. Provider: "fetch failed"',
      messageKey: 'serverErrors.anbieterFehlerKlassen.unreachableDetail',
      messageParams: { detail: 'fetch failed' },
    });
  });
});
