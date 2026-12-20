import { describe, it, expect, vi } from 'vitest';
import { fillConnectorTemplate, vorlageAusConnector } from '@morfira/zod-schemas';

/**
 * Export list “please review” (ADR 0449, remainders K3/K4 from the acceptance of ADR 0447) on the real
 * factory templates: an **unchanged** factory connector names nothing (the defaults the schema
 * applies on saving — `pollHint.timeZone` — are not a deviation); one **repointed** to a test server
 * names only the repointed addresses, not 248 technical places; with no template at all,
 * the technical details per operation are in **one** entry, free-text places individually.
 */

vi.mock('../db/pool.js', () => ({
  pool: { query: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
const { werksVorlagen } = await import('../services/http-connectors/vorlagen/index.js');
const { ohneLeseBestaetigung } = await import('../services/app-transfer.js');

const werk = werksVorlagen();
/** Saved like `connectorAusVorlage`: filled in with the examples, without read confirmation. */
const gespeichert = (key: string) => {
  const t = werk.find((x) => x.key === key)!;
  const r = fillConnectorTemplate(t, {
    values: Object.fromEntries(t.placeholders.map((p) => [p.key, p.example])),
    ...(t.authVariants ? { variant: t.authVariants[0]!.key } : {}),
  });
  return { titel: t.title, config: ohneLeseBestaetigung(r.config) as Record<string, unknown> };
};
const umgebogen = (config: Record<string, unknown>) => {
  const c = JSON.parse(JSON.stringify(config)) as Record<string, unknown>;
  c['baseUrl'] = `http://127.0.0.1:4567${new URL(String(c['baseUrl'])).pathname}`;
  c['allowPrivateHosts'] = ['127.0.0.1'];
  const auth = c['auth'] as Record<string, unknown>;
  if (typeof auth['tokenUrl'] === 'string') auth['tokenUrl'] = 'http://127.0.0.1:4567/token';
  return c;
};
const pruefen = (
  config: Record<string, unknown>,
  opts: { werk?: typeof werk; herkunftVorlage?: string } = { werk }
) =>
  vorlageAusConnector({ name: 'X', config }, { stand: '2026-11-14', ...opts }).hinweise.filter(
    (h) => h.art === 'pruefen'
  );

describe.each(['jira-cloud', 'microsoft-graph'])('Export von %s', (key) => {
  it('unverändert: „bitte prüfen“ ist leer — keine Schema-Vorgabe gilt als Abweichung (K4)', () => {
    expect(pruefen(gespeichert(key).config)).toEqual([]);
  });

  it('umgebogen: nur die umgebogenen Adressen, keine technischen Stellen (K3)', () => {
    const p = pruefen(umgebogen(gespeichert(key).config));
    expect(p.map((h) => h.feld).sort()).toEqual(
      key === 'microsoft-graph' ? ['auth.tokenUrl', 'baseUrl'] : ['baseUrl']
    );
    expect(p.every((h) => h.grund === 'abweichung')).toBe(true);
  });

  it('ohne jede Vorlage: technische Angaben je Operation zusammengefasst, Freitext einzeln', () => {
    const p = pruefen(umgebogen(gespeichert(key).config), { werk: [] });
    // No single place in fields, errorPaths, paginate, resultPath …
    expect(
      p.filter((h) =>
        /^operations\[[^\]]+\]\.(fields|errorPaths|paginate|resultPath|pollHint)\b|\.params\[[^\]]+\]\.(key|in|type|name)$/.test(
          h.feld
        )
      )
    ).toEqual([]);
    const ops = (gespeichert(key).config['operations'] as Array<{ key: string }>).map((o) => o.key);
    const technisch = p.filter((h) => h.grund === 'technisch').map((h) => h.feld);
    expect(technisch.sort()).toEqual(ops.map((k) => `operations[${k}]`).sort());
    // Free text stands on its own: path and label of each operation.
    for (const k of ops) {
      expect(p.some((h) => h.feld === `operations[${k}].path`)).toBe(true);
      expect(p.some((h) => h.feld === `operations[${k}].label`)).toBe(true);
    }
  });
});

describe('Herkunft am Connector entscheidet den Vergleich, wo Adresse und Namen nicht reichen (K3)', () => {
  it('nur drei von zwölf Operationen behalten und umgebogen: ohne Herkunft alles, mit Herkunft nur die Adresse', () => {
    const c = umgebogen(gespeichert('jira-cloud').config);
    c['operations'] = (c['operations'] as unknown[]).slice(0, 3);
    // Too few operations of the same name for the guess — without origin, everything counts as entered.
    const ohne = pruefen(c);
    expect(ohne.filter((h) => h.grund === 'technisch')).toHaveLength(3);
    // According to the origin from the factory template: only what deviates.
    const mit = pruefen(c, { werk, herkunftVorlage: 'jira-cloud' });
    expect(mit.map((h) => h.feld)).toEqual(['baseUrl']);
  });
});

describe('„technische Angaben“ verschweigen keinen Wert (Korrekturrunde K3, Probe des Prüfers)', () => {
  it('jede Kundenangabe an technischer Stelle und in einer Listen-Vorlage steht wörtlich in „bitte prüfen“', () => {
    const jira = werk.find((t) => t.key === 'jira-cloud')!;
    const ops = (jira.connector.config['operations'] as Array<Record<string, unknown>>).map(
      (o) => ({
        ...o,
      })
    );
    const erste = ops[0]!;
    ops[0] = {
      ...erste,
      path: '/users/geschaeftsfuehrer@kunde.de/messages',
      label: 'Akten der Müller GmbH',
      description: 'Nur für max@kunde.de',
      params: [
        ...(erste['params'] as Array<Record<string, unknown>>).map((p) =>
          p['key'] === 'jql'
            ? { ...p, default: 'project = GEHEIM AND reporter = "max@kunde.de"' }
            : p
        ),
        {
          key: 'teilnehmer',
          label: 'T',
          in: 'query',
          type: 'list',
          itemTemplate: { emailAddress: { address: '${item}' }, kunde: 'Müller GmbH Vertrag 4711' },
        },
      ],
      fields: [...(erste['fields'] as string[]), 'fields.customfield_kunde_mueller'],
      resultPath: 'issues',
      errorPaths: ['errorMessages', 'errors', 'kunde_mueller_fehler'],
    };
    ops.push({
      key: 'kunde_lesen',
      label: 'Kd 4711',
      effect: 'read',
      method: 'GET',
      path: '/kunden/4711',
      params: [
        {
          key: 'k',
          label: 'k',
          in: 'query',
          type: 'text',
          default: 'chef@kunde.de',
          name: 'kunde-4711-param',
        },
      ],
      headers: { 'X-Mandant': 'acme' },
    });
    const config = {
      baseUrl: 'https://api.kunde.de/tenants/acme-gmbh/rest/api/3',
      defaultHeaders: { Accept: 'application/json', Prefer: 'tenant=acme' },
      forwardEndUser: true,
      auth: { kind: 'basic', userRef: 'max@kunde.de', passwordRef: '${secret:db:KUNDE}' },
      operations: ops,
    };
    const { template, hinweise } = vorlageAusConnector(
      { name: 'Eigene API Acme', config },
      { stand: '2026-11-14', werk }
    );
    const datei = JSON.stringify(template);
    const pruef = hinweise.filter((h) => h.art === 'pruefen');
    for (const wert of [
      'geschaeftsfuehrer@kunde.de',
      'Müller GmbH',
      'max@kunde.de',
      'GEHEIM',
      'Müller GmbH Vertrag 4711',
      'fields.customfield_kunde_mueller',
      'kunde_mueller_fehler',
      'chef@kunde.de',
      'kunde-4711-param',
      '/kunden/4711',
      'acme',
    ])
      if (datei.includes(wert))
        expect(
          pruef.some((h) => (h.wert ?? '').includes(wert)),
          `„${wert}“ steht in der Datei, aber nicht in „bitte prüfen“`
        ).toBe(true);
    // The list template is body content — individually, not in the summary.
    expect(pruef.find((h) => h.feld.includes('itemTemplate.kunde'))?.wert).toBe(
      'Müller GmbH Vertrag 4711'
    );
    // Summarized, one entry per operation remains — with values and count.
    const technik = pruef.filter((h) => h.grund.startsWith('technisch'));
    expect(new Set(technik.map((h) => h.feld)).size).toBe(technik.length);
    expect(technik.every((h) => (h.anzahl ?? 0) > 0 && (h.wert ?? '').length > 0)).toBe(true);
  });
});
