// @vitest-environment node
import { describe, it, expect } from 'vitest';
import type { TFunction } from 'i18next';
import de from '../locales/de.json';
import { mailFehlerSatz, tokenFehlerSatz } from '../features/admin/token-fehler.js';

/**
 * The test button reports a failed token retrieval as **one** sentence in the language of the
 * interface (ADR 0435) — from the parts that the server delivers structured. What the remote system
 * says stays verbatim.
 */
const t = ((key: string, vars: Record<string, unknown> = {}) => {
  const teile = key.split('.');
  let v: unknown = de;
  for (const k of teile)
    v = v && typeof v === 'object' ? (v as Record<string, unknown>)[k] : undefined;
  if (typeof v !== 'string') return key;
  return v.replace(/\{\{(\w+)\}\}/g, (_m, n: string) => String(vars[n] ?? ''));
}) as unknown as TFunction;

describe('tokenFehlerSatz', () => {
  it('abgelehnt: deutscher Satz, Code und Beschreibung der Gegenstelle wörtlich', () => {
    expect(
      tokenFehlerSatz(
        {
          grund: 'rejected',
          host: 'kc.example',
          status: 401,
          error: 'invalid_client',
          description: 'Invalid client credentials',
        },
        t
      )
    ).toBe(
      'kc.example hat den Token-Abruf abgelehnt (HTTP 401) — invalid_client: Invalid client credentials'
    );
  });

  it('leerer Verweis nennt den Verweis', () => {
    expect(
      tokenFehlerSatz({ grund: 'empty_reference', status: 0, ref: '${secret:db:x}' }, t)
    ).toContain('„${secret:db:x}“ ergab nichts');
  });

  it('jede Art des Servers hat einen Satz — eine unbekannte fällt auf den allgemeinen zurück', () => {
    for (const grund of [
      'rejected',
      'unreachable',
      'no_access_token',
      'unsupported_token_type',
      'unresolved_address',
      'empty_reference',
      'placeholder',
      'private_host',
      'missing_setting',
    ]) {
      expect(tokenFehlerSatz({ grund, status: 0 }, t)).not.toContain('httpConnectors.');
    }
    expect(tokenFehlerSatz({ grund: 'neu', status: 0 }, t)).toBe('Der Token-Abruf ist gescheitert');
  });

  it('internes Ziel: nennt das Feld der Freigabe — beim Eingang das des Kanals (ADR 0438)', () => {
    const f = { grund: 'private_host', status: 0, host: '10.0.0.7' };
    expect(tokenFehlerSatz(f, t)).toContain('„Erlaubte private Hosts');
    expect(
      tokenFehlerSatz(f, t, { freigabeFeld: 'Token-Adresse im Hausnetz erlauben (optional)' })
    ).toBe(
      'Die Token-Adresse 10.0.0.7 liegt im internen Netz und ist nicht freigegeben — es wurde nichts gesendet. Eintragen unter „Token-Adresse im Hausnetz erlauben (optional)“.'
    );
  });

  it('fehlende Einstellung: nennt die Variable und ihren Namen im Bündel, nicht „Geheimnis“', () => {
    const satz = tokenFehlerSatz(
      { grund: 'missing_setting', status: 0, ref: 'SMTP_OAUTH2_CLIENT_ID' },
      t
    );
    expect(satz).toContain('„SMTP_OAUTH2_CLIENT_ID“ ist nicht gesetzt');
    expect(satz).toContain('„APPS_SMTP_OAUTH2_CLIENT_ID“');
    expect(satz).not.toContain('Geheimnis');
  });

  it('der Name des Freigabefelds am Kanal steht ohne „(optional)“', () => {
    expect(
      tokenFehlerSatz({ grund: 'private_host', status: 0, host: 'h' }, t, {
        freigabeFeld: de.intake.oauth2AllowHostsName,
      })
    ).toContain('„Token-Adresse im Hausnetz erlauben“.');
  });
});

describe('mailFehlerSatz (ADR 0438, Schlussrunde)', () => {
  it('eigene Sätze aus Übersetzungen — der Server-Text wörtlich dahinter, nichts Englisches von uns', () => {
    const satz = mailFehlerSatz(
      {
        stage: 'protocol',
        art: 'no_tls',
        server: { text: '502 5.5.1 TLS support is not enabled.' },
      },
      t
    );
    expect(satz).toMatch(/^Keine verschlüsselte Verbindung/);
    expect(satz).toContain('— Server: 502 5.5.1 TLS support is not enabled.');
    expect(satz).not.toMatch(/TLS is required|nothing was sent/);
  });

  it('Zertifikat: eigener Satz, der Grund der Bibliothek dahinter', () => {
    expect(
      mailFehlerSatz(
        {
          stage: 'connection',
          art: 'certificate',
          detail: 'unable to verify the first certificate',
        },
        t
      )
    ).toBe(
      'Dem Zertifikat des Mail-Servers wird nicht vertraut — die Verbindung wurde vor jeder Anmeldung abgebrochen. (unable to verify the first certificate)'
    );
  });

  it('jede Art hat einen Satz; angebotene Verfahren werden genannt', () => {
    for (const art of [
      'no_tls',
      'no_oauth_mechanism',
      'server_reply',
      'certificate',
      'timeout',
      'unreachable',
    ]) {
      expect(mailFehlerSatz({ stage: 'protocol', art }, t)).not.toContain('mailFail.');
    }
    expect(
      mailFehlerSatz({ stage: 'protocol', art: 'no_oauth_mechanism', angeboten: 'PLAIN LOGIN' }, t)
    ).toContain('Angeboten: PLAIN LOGIN.');
    expect(mailFehlerSatz({ stage: 'connection', art: 'neu' }, t)).toBe(
      'Die Verbindung zum Mail-Server kam nicht zustande.'
    );
  });
});

describe('tokenFehlerSatz — verbundenes Konto (ADR 0442)', () => {
  it('nicht verbunden und „neu verbinden“ je Grund als eigener Satz', () => {
    expect(tokenFehlerSatz({ grund: 'not_connected', status: 0 }, t)).toMatch(
      /^Mit diesem Connector ist noch kein Konto verbunden/
    );
    for (const grund of ['invalid_grant', 'no_refresh_token', 'config_changed', 'reconnected']) {
      const satz = tokenFehlerSatz({ grund: 'reconnect_required', status: 0, detail: grund }, t);
      expect(satz).not.toMatch(/tokenFail|Token-Abruf ist gescheitert/);
    }
    expect(
      tokenFehlerSatz(
        {
          grund: 'reconnect_required',
          status: 400,
          detail: 'invalid_grant',
          error: 'invalid_grant',
          description: 'Token has been expired or revoked.',
        },
        t
      )
    ).toMatch(/neu verbinden\. Es wurde nichts gesendet\. — invalid_grant: Token has been expired/);
  });
});
