import { describe, it, expect } from 'vitest';

import {
  connectorTemplateSchema,
  fillConnectorTemplate,
  secretRefFromInput,
  vergleicheOperationen,
  vorlageAusConnector,
  type ConnectorTemplateInput,
} from '../index.js';

/**
 * Connector template (ADR 0447): the file format, where placeholders may stand, how values are checked
 * (a value cannot change the origin), export without secrets.
 */

function vorlage(over: Partial<ConnectorTemplateInput> = {}): ConnectorTemplateInput {
  return {
    format: 'morfira-connector-template',
    formatVersion: 1,
    key: 'beispiel',
    title: 'Beispiel',
    summary: 'Ein Beispiel',
    stand: '2026-11-13',
    verification: { status: 'unverified' },
    placeholders: [
      { key: 'site', label: 'Site', kind: 'text', format: 'dns-label', example: 'firma' },
      { key: 'email', label: 'E-Mail', kind: 'text', format: 'email', example: 'a@firma.de' },
      { key: 'token', label: 'Token', kind: 'secret', example: 'API_TOKEN' },
    ],
    connector: {
      name: 'Beispiel',
      config: {
        baseUrl: 'https://{{site}}.example.net/api',
        auth: { kind: 'basic', userRef: '{{email}}', passwordRef: '{{token}}' },
        test: { path: '/me' },
        operations: [
          {
            key: 'lesen',
            label: 'Lesen',
            effect: 'read',
            method: 'GET',
            path: '/dinge',
            resultPath: 'items',
          },
        ],
      },
    },
    ...over,
  };
}

const codes = (t: unknown) => {
  const r = connectorTemplateSchema.safeParse(t);
  return r.success
    ? []
    : r.error.issues.map((i) => (i as { params?: { code?: string } }).params?.code ?? i.code);
};

describe('Format', () => {
  it('eine gültige Vorlage besteht — mit den Beispielen ausgefüllt besteht sie das Connector-Schema', () => {
    expect(codes(vorlage())).toEqual([]);
  });

  it('ein Geheimnis-Verweis der Quell-Instanz steht nie in einer Vorlage', () => {
    const t = vorlage();
    (t.connector.config['auth'] as Record<string, unknown>)['passwordRef'] = '${secret:db:X}';
    expect(codes(t)).toContain('secretLiteral');
  });

  it('ein Anmelde-Geheimnis ist genau ein Geheimnis-Platzhalter — kein Klartext', () => {
    const t = vorlage();
    (t.connector.config['auth'] as Record<string, unknown>)['passwordRef'] = 'hunter2';
    expect(codes(t)).toContain('secretFieldNeedsPlaceholder');
  });

  it('keine Lese-Bestätigung in einer Vorlage', () => {
    const t = vorlage();
    // A "reading" POST with confirmation passes the operations schema — only the template's rule stops it.
    (t.connector.config['operations'] as Array<Record<string, unknown>>).push({
      key: 'suche',
      label: 'Suche',
      effect: 'read',
      method: 'POST',
      path: '/suche',
      resultPath: 'items',
      readConfirmed: true,
    });
    expect(codes(t)).toEqual(['readConfirmed']);
  });

  it('Platzhalter nur in Adressen und Anmeldung — nie in einer Operation oder Kopfzeile', () => {
    const t = vorlage();
    (t.connector.config['operations'] as Array<Record<string, unknown>>)[0]!['path'] = '/{{site}}';
    expect(codes(t)).toContain('placeholderPlace');
    const k = vorlage();
    k.connector.config['defaultHeaders'] = { 'X-Site': '{{site}}' };
    expect(codes(k)).toContain('placeholderPlace');
  });

  it('nicht deklarierte und unbenutzte Platzhalter fallen auf', () => {
    const t = vorlage();
    t.connector.config['baseUrl'] = 'https://{{host}}.example.net';
    const c = codes(t);
    expect(c).toContain('placeholderUndeclared');
    expect(c).toContain('placeholderUnused');
  });

  it('ein Text-Platzhalter braucht eine Form, sein Beispiel muss passen', () => {
    const t = vorlage({
      placeholders: [
        { key: 'site', label: 'Site', kind: 'text', example: 'firma' },
        { key: 'email', label: 'E-Mail', kind: 'text', format: 'email', example: 'kein-mail' },
        { key: 'token', label: 'Token', kind: 'secret', example: 'API_TOKEN' },
      ],
    });
    const c = codes(t);
    expect(c).toContain('placeholderFormat');
  });

  it('eine ungültige Operation lässt die Vorlage scheitern (exampleInvalid)', () => {
    const t = vorlage();
    (t.connector.config['operations'] as Array<Record<string, unknown>>)[0]!['method'] = 'DELETE';
    expect(codes(t)).toContain('exampleInvalid');
  });

  it('mit Varianten trägt der Connector selbst keine Anmeldung', () => {
    const t = vorlage({
      authVariants: [{ key: 'a', label: 'A', auth: { kind: 'none' } }],
    });
    expect(codes(t)).toContain('authWithVariants');
  });

  it('Hinweise nur zu Operationen, die es gibt', () => {
    const t = vorlage({ operationNotes: { gibts_nicht: { source: 'https://x.example' } } });
    expect(codes(t)).toContain('noteUnknownOperation');
  });
});

describe('Adressen und Laufzeit-Tokens (Korrekturrunde B3, K1, K3 — Fälle aus der Prüfung)', () => {
  const mitBasis = (baseUrl: string) => {
    const t = vorlage();
    t.connector.config['baseUrl'] = baseUrl;
    return t;
  };
  it.each([
    'https:{{site}}',
    ' https://{{site}}.example.net/api',
    'https://atlassian.net@{{site}}.example.org/rest/api/3',
    'https://{{site}}.example.net/api?x=1',
    'https://{{site}}.example.net/api#a',
    'ftp://{{site}}.example.net',
  ])('eine Adress-Vorlage ist streng: %s', (baseUrl) => {
    expect(codes(mitBasis(baseUrl))).toContain('urlTemplate');
  });

  it('kein ${…} in Adressen, Anmeldung und Standard-Kopfzeilen', () => {
    expect(codes(mitBasis('https://${app.ZIEL}/api'))).toContain('runtimeToken');
    const k = vorlage();
    k.connector.config['defaultHeaders'] = { 'X-Info': '${user.email}', 'X-App': '${app.API_KEY}' };
    expect(codes(k).filter((c) => c === 'runtimeToken')).toHaveLength(2);
    const t = vorlage({
      placeholders: [
        { key: 'site', label: 'Site', kind: 'text', format: 'dns-label', example: 'firma' },
        {
          key: 'cid',
          label: 'Client',
          kind: 'text',
          format: 'guid',
          example: '00000000-0000-0000-0000-000000000000',
        },
        { key: 'sec', label: 'Geheimnis', kind: 'secret', example: 'GEHEIM' },
      ],
      connector: {
        name: 'B',
        config: {
          baseUrl: 'https://{{site}}.example.net',
          auth: {
            kind: 'oauth2_client',
            tokenUrl: 'https://${app.T}/token',
            clientIdRef: '{{cid}}',
            clientSecretRef: '{{sec}}',
          },
        },
      },
    });
    expect(codes(t)).toContain('runtimeToken');
  });

  it('Operationen behalten ihre eigene Regel (${param.…})', () => {
    const t = vorlage();
    (t.connector.config['operations'] as Array<Record<string, unknown>>)[0]!['query'] = {
      q: 'x ${param.a}',
    };
    (t.connector.config['operations'] as Array<Record<string, unknown>>)[0]!['params'] = [
      { key: 'a', in: 'query', type: 'number', required: true },
    ];
    expect(codes(t)).toEqual([]);
  });

  it('Steuer- und Bidi-Zeichen in Texten der Vorlage werden abgelehnt', () => {
    expect(codes(vorlage({ title: 'Jira \u202etset\u202c' }))).toContain('controlChar');
    expect(codes(vorlage({ setup: ['Schritt\u200b'] }))).toContain('controlChar');
    expect(codes(vorlage({ description: 'Zeile 1\nZeile 2' }))).toEqual([]);
  });

  it('Anmelde-Zusatzfelder dürfen Platzhalter tragen und werden ausgefüllt', () => {
    const t = connectorTemplateSchema.parse(
      vorlage({
        placeholders: [
          { key: 'site', label: 'Site', kind: 'text', format: 'dns-label', example: 'firma' },
          {
            key: 'cid',
            label: 'Client',
            kind: 'text',
            format: 'guid',
            example: '00000000-0000-0000-0000-000000000000',
          },
          { key: 'sec', label: 'Geheimnis', kind: 'secret', example: 'GEHEIM' },
          { key: 'aud', label: 'Audience', kind: 'text', format: 'text', example: 'api-firma' },
        ],
        connector: {
          name: 'B',
          config: {
            baseUrl: 'https://{{site}}.example.net',
            auth: {
              kind: 'oauth2_client',
              tokenUrl: 'https://login.example.net/{{site}}/token',
              clientIdRef: '{{cid}}',
              clientSecretRef: '{{sec}}',
              tokenParams: { audience: '{{aud}}' },
            },
          },
        },
      })
    );
    const r = fillConnectorTemplate(t, {
      values: {
        site: 'firma',
        cid: '11111111-2222-3333-4444-555555555555',
        sec: 'S',
        aud: 'mein-api',
      },
    });
    expect(r.ok).toBe(true);
    expect((r.config!.auth as { tokenParams?: Record<string, string> }).tokenParams).toEqual({
      audience: 'mein-api',
    });
  });
});

describe('Schlussrunde: IP-Literale, Laufzeit-Tokens in Texten, Empfehlung und requireBody', () => {
  const ganzerHost = () =>
    connectorTemplateSchema.parse(
      vorlage({
        placeholders: [
          {
            key: 'h',
            label: 'Rechner',
            kind: 'text',
            format: 'hostname',
            example: 'api.example.com',
          },
          { key: 'email', label: 'E-Mail', kind: 'text', format: 'email', example: 'a@firma.de' },
          { key: 'token', label: 'Token', kind: 'secret', example: 'API_TOKEN' },
        ],
        connector: {
          name: 'B',
          config: {
            baseUrl: 'https://{{h}}/api',
            auth: { kind: 'basic', userRef: '{{email}}', passwordRef: '{{token}}' },
          },
        },
      })
    );
  it.each([
    '127.0.0.1',
    '169.254.169.254',
    'localhost',
    '0x7f000001',
    '2130706433',
    '::1',
    'evil.com.',
  ])('ein ganzer Host nimmt kein IP-Literal und keinen Namen ohne Domäne: %s', (h) => {
    expect(
      fillConnectorTemplate(ganzerHost(), { values: { h, email: 'a@b.de', token: 'T' } }).ok
    ).toBe(false);
  });
  it('ein Rechnername geht', () => {
    expect(
      fillConnectorTemplate(ganzerHost(), {
        values: { h: 'api.firma.de', email: 'a@b.de', token: 'T' },
      }).ok
    ).toBe(true);
  });

  it('kein ${…} in Bezeichnung, Beschreibung oder Vorbelegung einer Operation', () => {
    const t = vorlage();
    const op = (t.connector.config['operations'] as Array<Record<string, unknown>>)[0]!;
    op['params'] = [{ key: 'p', in: 'query', type: 'text', default: '${app.KUNDE}' }];
    expect(codes(t)).toContain('runtimeToken');
    const u = vorlage();
    (u.connector.config['operations'] as Array<Record<string, unknown>>)[0]!['label'] =
      'Für ${user.name}';
    expect(codes(u)).toContain('runtimeToken');
  });

  it('die Empfehlung für den Abruf passt zur Operation (Parameter da, offen, passender Typ)', () => {
    const mit = (
      pollHint: unknown,
      params: unknown[] = [{ key: 'seit', in: 'query', type: 'datetime' }]
    ) => {
      const t = vorlage();
      const op = (t.connector.config['operations'] as Array<Record<string, unknown>>)[0]!;
      op['params'] = params;
      op['pollHint'] = pollHint;
      return codes(t);
    };
    const ts = (param: string) => ({ kind: 'timestamp', field: 'u', param, idField: 'id' });
    expect(mit(ts('seit'))).toEqual([]);
    expect(mit(ts('nichtda'))).toContain('exampleInvalid');
    expect(mit(ts('seit'), [{ key: 'seit', in: 'query', type: 'boolean' }])).toContain(
      'exampleInvalid'
    );
    expect(
      mit(ts('seit'), [
        {
          key: 'seit',
          in: 'query',
          type: 'datetime',
          default: '2026-01-01T00:00:00Z',
          fixed: true,
        },
      ])
    ).toContain('exampleInvalid');
    expect(
      mit({ kind: 'delta', deltaPath: 'd', deltaParam: 'tok' }, [
        { key: 'tok', in: 'query', type: 'text', required: true },
      ])
    ).toContain('exampleInvalid');
    const t = vorlage();
    const op = (t.connector.config['operations'] as Array<Record<string, unknown>>)[0]!;
    op['pollHint'] = { kind: 'seen_ids', idField: 'id' };
    op['pollHintLautDatei'] = true;
    expect(codes(t)).toContain('readConfirmed');
  });

  it('requireBody lässt sich nicht durch eine Vorbelegung eines Body-Parameters aushebeln', () => {
    const t = vorlage();
    const op = (t.connector.config['operations'] as Array<Record<string, unknown>>)[0]!;
    Object.assign(op, {
      method: 'PATCH',
      effect: 'write',
      requireBody: true,
      params: [{ key: 'titel', in: 'body', type: 'text', default: 'immer' }],
    });
    expect(codes(t)).toContain('exampleInvalid');
  });
});

describe('Ausfüllen', () => {
  const t = connectorTemplateSchema.parse(vorlage());

  it('setzt die Werte ein, Geheimnis als ${secret:db:…}', () => {
    const r = fillConnectorTemplate(t, {
      values: { site: 'meine-firma', email: 'x@firma.de', token: 'JIRA_TOKEN' },
    });
    expect(r.ok).toBe(true);
    expect(r.config?.baseUrl).toBe('https://meine-firma.example.net/api');
    expect(r.config?.auth).toEqual({
      kind: 'basic',
      userRef: 'x@firma.de',
      passwordRef: '${secret:db:JIRA_TOKEN}',
    });
  });

  it('fehlende Werte werden genannt, nichts wird angelegt', () => {
    const r = fillConnectorTemplate(t, { values: { site: 'a' } });
    expect(r.ok).toBe(false);
    expect(r.missing).toEqual(['email', 'token']);
    expect(r.config).toBeUndefined();
  });

  it.each(['boese.example/x?', 'a.b', 'x@y', 'x:1', '${app.X}', '{{token}}', 'a b'])(
    'ein Wert im Ursprung kann den Host nicht wechseln: %s',
    (site) => {
      const r = fillConnectorTemplate(t, { values: { site, email: 'x@firma.de', token: 'T' } });
      expect(r.ok).toBe(false);
    }
  );

  it('im Ursprung zählt die Stelle, nicht nur die Form: auch ein freier Text bleibt ein DNS-Abschnitt', () => {
    const frei = connectorTemplateSchema.parse(
      vorlage({
        placeholders: [
          { key: 'site', label: 'Site', kind: 'text', format: 'text', example: 'firma' },
          { key: 'email', label: 'E-Mail', kind: 'text', format: 'email', example: 'a@firma.de' },
          { key: 'token', label: 'Token', kind: 'secret', example: 'API_TOKEN' },
        ],
      })
    );
    for (const site of ['boese.example', 'x@y', 'a:1'])
      expect(
        fillConnectorTemplate(frei, { values: { site, email: 'x@firma.de', token: 'T' } }).ok
      ).toBe(false);
    expect(
      fillConnectorTemplate(frei, { values: { site: 'firma', email: 'x@firma.de', token: 'T' } }).ok
    ).toBe(true);
  });

  it('ein Wert im Pfad bleibt ein Abschnitt', () => {
    const p = connectorTemplateSchema.parse(
      vorlage({
        placeholders: [
          { key: 'site', label: 'Site', kind: 'text', format: 'text', example: 'firma' },
          { key: 'email', label: 'E-Mail', kind: 'text', format: 'email', example: 'a@firma.de' },
          { key: 'token', label: 'Token', kind: 'secret', example: 'API_TOKEN' },
        ],
        connector: {
          name: 'B',
          config: {
            baseUrl: 'https://example.net/{{site}}/api',
            auth: { kind: 'basic', userRef: '{{email}}', passwordRef: '{{token}}' },
          },
        },
      })
    );
    for (const site of ['../admin', '..', 'a/b', 'a?x=1', 'a#b', 'a%2Fb'])
      expect(
        fillConnectorTemplate(p, { values: { site, email: 'x@firma.de', token: 'T' } }).ok
      ).toBe(false);
    expect(
      fillConnectorTemplate(p, { values: { site: 'firma.de', email: 'x@firma.de', token: 'T' } }).ok
    ).toBe(true);
  });

  it('Geheimnis-Werte: ein Name oder ein Verweis, sonst nichts', () => {
    expect(secretRefFromInput('JIRA_TOKEN')).toBe('${secret:db:JIRA_TOKEN}');
    expect(secretRefFromInput('${secret:db:X}')).toBe('${secret:db:X}');
    // Only the db provider (K4): the instance's environment does not belong in a template.
    expect(secretRefFromInput('${secret:env:X}')).toBeNull();
    expect(secretRefFromInput('hunter 2')).toBeNull();
    expect(secretRefFromInput('${secret:db:a}x')).toBeNull();
    expect(secretRefFromInput('${vars.x}')).toBeNull();
  });

  it('eine unbekannte Variante wird abgelehnt', () => {
    const v = connectorTemplateSchema.parse(
      vorlage({
        authVariants: [
          {
            key: 'a',
            label: 'A',
            auth: { kind: 'basic', userRef: '{{email}}', passwordRef: '{{token}}' },
          },
        ],
        connector: { name: 'B', config: { baseUrl: 'https://{{site}}.example.net' } },
      })
    );
    expect(fillConnectorTemplate(v, { variant: 'x' }).befunde[0]?.code).toBe('variantUnknown');
    expect(
      fillConnectorTemplate(v, {
        variant: 'a',
        values: { site: 's', email: 'a@b.de', token: 'T' },
      }).ok
    ).toBe(true);
  });
});

describe('Export und Vergleich', () => {
  // The values from the review (correction round B2): a real export carried mailbox, tenant, home network,
  // a key in a standard header line, an email in the authorization parameters, a
  // query in the base address and the confirmation "liest per POST" (reads via POST).
  const VORHER = {
    name: 'Graph (Büro)',
    config: {
      baseUrl: 'https://graph.firma-intern.de/v1.0?tenant=firma',
      allowPrivateHosts: ['graph.firma-intern.de'],
      defaultHeaders: { 'X-Api-Key': 'sk_live_4711abcd', Accept: 'application/json' },
      test: { path: '/users/info@firma.de/mailFolders/inbox' },
      auth: {
        kind: 'oauth2_user',
        authorizeUrl:
          'https://login.microsoftonline.com/firma.onmicrosoft.com/oauth2/v2.0/authorize',
        tokenUrl: 'https://login.microsoftonline.com/firma.onmicrosoft.com/oauth2/v2.0/token',
        clientIdRef: '11111111-2222-3333-4444-555555555555',
        clientSecretRef: '${secret:db:GRAPH_SECRET}',
        authorizeParams: { login_hint: 'max@firma.de' },
      },
      operations: [
        {
          key: 'suche',
          label: 'Suche',
          effect: 'read',
          method: 'POST',
          path: '/s',
          readConfirmed: true,
          headers: { 'X-Mandant': 'firma' },
        },
      ],
    },
  };

  it('ein Connector als Vorlage: nichts Persönliches und nichts der Instanz bleibt unbemerkt in der Datei', () => {
    const { template, hinweise } = vorlageAusConnector(VORHER, { stand: '2026-11-13' });
    const text = JSON.stringify(template);
    for (const verboten of [
      '${secret:',
      'GRAPH_SECRET',
      'info@firma.de',
      'graph.firma-intern.de',
      'sk_live_4711abcd',
      'max@firma.de',
      'tenant=firma',
      '11111111-2222-3333-4444-555555555555',
      'readConfirmed',
      'allowPrivateHosts',
    ])
      expect(text, verboten).not.toContain(verboten);
    // What remains: the harmless header line; the path and the fixed header line of the operation are listed under "prüfen" (check).
    expect((template.connector.config['defaultHeaders'] as Record<string, string>)['Accept']).toBe(
      'application/json'
    );
    const pruefen = hinweise.filter((h) => h.art === 'pruefen').map((h) => `${h.feld}=${h.wert}`);
    expect(pruefen).toEqual(
      expect.arrayContaining([
        'baseUrl=https://{{rechner}}/v1.0',
        // Without a factory template the path remains — and is explicitly listed under "prüfen" (check) (the tenant!).
        'auth.tokenUrl=https://{{rechner_2}}/firma.onmicrosoft.com/oauth2/v2.0/token',
        'operations[suche].headers.X-Mandant=firma',
      ])
    );
    expect(
      hinweise
        .filter((h) => h.art === 'gestrichen')
        .map((h) => h.grund)
        .sort()
    ).toEqual(['header', 'privateHosts', 'query', 'testPath']);
    // The file can be read in again — and filled out with own values it is a connector again.
    expect(codes(template)).toEqual([]);
    const t = connectorTemplateSchema.parse(template);
    const r = fillConnectorTemplate(t, {
      values: {
        rechner: 'graph.microsoft.com',
        rechner_2: 'login.microsoftonline.com',
        client_id: '00000000-0000-0000-0000-000000000000',
        secret_client_secret: 'MEIN_GEHEIMNIS',
        autorisierung_login_hint: 'jemand',
      },
    });
    expect(r.befunde).toEqual([]);
    expect(r.config?.baseUrl).toBe('https://graph.microsoft.com/v1.0');
  });

  // The connector from the review (final round N2, review-5/probes/leck.json): customer data at every
  // place the export knows — path and prefill of an operation, label, description,
  // constants in the body, scope, value of a retained header line.
  const LECK = {
    name: 'Eigene API Acme',
    config: {
      baseUrl: 'https://api.example.com/tenants/acme-gmbh/v1?apikey=abc',
      defaultHeaders: {
        'X-Api-Key': 'sk_live_abcdef123',
        Accept: 'application/json',
        Prefer: 'tenant=acme-gmbh',
      },
      forwardEndUser: true,
      auth: {
        kind: 'oauth2_user',
        authorizeUrl: 'https://login.example.com/acme-gmbh/authorize',
        tokenUrl: 'https://login.example.com/acme-gmbh/token',
        clientIdRef: 'f1e2d3c4-0000-4000-8000-000000000001',
        clientSecretRef: '${secret:db:GRAPH_CLIENT_SECRET}',
        authorizeParams: {
          login_hint: 'max@firma.de',
        },
        tokenParams: {
          resource: 'https://intern.firma.local',
        },
        scope: 'api://acme-gmbh-intern/.default',
      },
      allowPrivateHosts: ['10.1.2.3'],
      test: {
        path: '/users/info@firma.de/x',
      },
      operations: [
        {
          key: 'kunde_lesen',
          label: 'Akten der Müller GmbH (Kd-Nr 4711)',
          description: 'Nur für Herrn Max Mustermann, max@kunde.de',
          effect: 'read',
          method: 'GET',
          path: '/users/geschaeftsfuehrer@kunde.de/messages',
          params: [
            {
              key: 'postfach',
              label: 'Postfach',
              in: 'query',
              type: 'text',
              default: 'chef@kunde.de',
            },
            {
              key: 'kd',
              label: 'Kd',
              in: 'query',
              type: 'text',
              default: 'KD-4711',
              fixed: true,
            },
          ],
          query: {
            $filter: "from/emailAddress/address eq 'vertraulich@kunde.de'",
          },
          headers: {
            'X-Mandant': 'acme-gmbh-intern',
          },
        },
        {
          key: 'anlegen',
          label: 'Anlegen',
          effect: 'write',
          method: 'POST',
          path: '/issue',
          params: [
            {
              key: 't',
              label: 't',
              in: 'body',
              type: 'text',
              required: true,
            },
          ],
          body: {
            fields: {
              project: {
                key: 'GEHEIMPROJEKT',
              },
              summary: '${param.t}',
              labels: ['kunde-mueller'],
            },
          },
        },
      ],
    },
  };
  const KUNDENANGABEN = [
    'acme-gmbh',
    'apikey=abc',
    'sk_live_abcdef123',
    'f1e2d3c4-0000-4000-8000-000000000001',
    'GRAPH_CLIENT_SECRET',
    'max@firma.de',
    'intern.firma.local',
    'acme-gmbh-intern',
    '10.1.2.3',
    'info@firma.de',
    'Müller GmbH',
    'Kd-Nr 4711',
    'Max Mustermann',
    'max@kunde.de',
    'geschaeftsfuehrer@kunde.de',
    'chef@kunde.de',
    'KD-4711',
    'vertraulich@kunde.de',
    'GEHEIMPROJEKT',
    'kunde-mueller',
    'tenant=acme-gmbh',
  ];

  it('leck.json: jede Kundenangabe ist ersetzt, gestrichen oder steht in „bitte prüfen“', () => {
    const { template, hinweise } = vorlageAusConnector(LECK, { stand: '2026-11-14' });
    const text = JSON.stringify(template);
    const pruefen = hinweise.filter((h) => h.art === 'pruefen').map((h) => h.wert ?? '');
    const offen = KUNDENANGABEN.filter(
      (k) => text.includes(k) && !pruefen.some((w) => w.includes(k))
    );
    expect(offen).toEqual([]);
    // The scope is an application of its own — it becomes a placeholder.
    expect(text).not.toContain('api://acme-gmbh-intern');
    expect(codes(template)).toEqual([]);
  });

  it('ein ganzer Rechner nimmt nur einen Rechnernamen', () => {
    const t = connectorTemplateSchema.parse(
      vorlageAusConnector(VORHER, { stand: '2026-11-13' }).template
    );
    for (const rechner of ['boese.example/x?', 'a@b.de', 'x.de:8080', 'http://x.de'])
      expect(
        fillConnectorTemplate(t, {
          values: {
            rechner,
            rechner_2: 'login.microsoftonline.com',
            client_id: '00000000-0000-0000-0000-000000000000',
            secret_client_secret: 'S',
            autorisierung_login_hint: 'x',
          },
        }).ok,
        rechner
      ).toBe(false);
  });

  it('vergleicht Operationen nach Schlüssel', () => {
    const v = vergleicheOperationen(
      [
        { key: 'a', label: 'A', readConfirmed: true } as { key: string },
        { key: 'b', label: 'B' } as { key: string },
        { key: 'c' },
      ],
      [
        { key: 'a', label: 'A' } as { key: string },
        { key: 'b', label: 'B2' } as { key: string },
        { key: 'd' },
      ]
    );
    expect(v).toEqual({ neu: ['d'], geaendert: ['b'], entfallen: ['c'], gleich: ['a'] });
  });
});
