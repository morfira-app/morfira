import { describe, it, expect } from 'vitest';
import {
  createActionStepTypeSchema,
  connectorOperationSchema,
  connectorOperationsSchema,
  entfallendeVorlagen,
  httpConnectorConfigSchema,
  type ConnectorOperationInput,
} from '@morfira/zod-schemas';

import {
  G5_ANHANG_ALS_TEXT,
  G5_ANHANG_UNGETRAGEN,
  J1_VORGAENGE_SUCHEN,
  J3_VORGANG_ANLEGEN,
  J4B_STATUS_WECHSELN,
  J5_DATEI_ANHAENGEN_UNGETRAGEN,
  SPIKE_OPERATIONEN,
} from './helpers/spike-operationen.js';

/**
 * The operations descriptor (ADR 0439) carries the ten operations from spike V1 — and rejects what
 * an operation must never contain: a secret, a foreign address, a placeholder other than
 * `${param.<key>}`. Every rule has its counter case here.
 */

function fehler(op: unknown): string {
  const r = connectorOperationSchema.safeParse(op);
  if (r.success) return '';
  return r.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join(' | ');
}

const mit = (patch: Partial<ConnectorOperationInput>): ConnectorOperationInput => ({
  ...J1_VORGAENGE_SUCHEN,
  ...patch,
});

describe('Die zehn Operationen aus Spike V1', () => {
  for (const [dienst, ops] of Object.entries(SPIKE_OPERATIONEN)) {
    for (const op of ops) {
      it(`${dienst}: ${op.key} ist gültig`, () => {
        expect(fehler(op)).toBe('');
      });
    }
  }

  it('sind zusammen zehn — sechs Deskriptoren für Jira, vier für Graph', () => {
    expect(SPIKE_OPERATIONEN.jira).toHaveLength(6);
    expect(SPIKE_OPERATIONEN.graph).toHaveLength(4);
  });

  it('stehen als Liste am Connector, Schlüssel eindeutig', () => {
    const cfg = httpConnectorConfigSchema.parse({
      baseUrl: 'https://jira.example',
      operations: SPIKE_OPERATIONEN.jira,
    });
    expect(cfg.operations?.map((o) => o.key)).toContain('vorgang_anlegen');
    const doppelt = connectorOperationsSchema.safeParse([J1_VORGAENGE_SUCHEN, J1_VORGAENGE_SUCHEN]);
    expect(doppelt.success).toBe(false);
  });

  it('ein Connector ohne Operationen bleibt, was er war', () => {
    expect(httpConnectorConfigSchema.safeParse({ baseUrl: 'https://x.example' }).success).toBe(
      true
    );
  });

  it('nicht in diesem Schnitt: Datei-Parameter und multipart (J5, G5)', () => {
    expect(fehler(J5_DATEI_ANHAENGEN_UNGETRAGEN)).toMatch(/type/);
    expect(fehler(G5_ANHANG_UNGETRAGEN)).toMatch(/type/);
  });
});

describe('Was eine Operation nie enthält', () => {
  it('keine Adresse: Pfad mit Ursprung, Query, Leerraum, Punkt-Abschnitten oder ohne /', () => {
    expect(fehler(mit({ path: 'https://fremd.example/x' }))).toMatch(/path/);
    expect(fehler(mit({ path: '//fremd.example/x' }))).toMatch(/path/);
    expect(fehler(mit({ path: '/x?jql=1' }))).toMatch(/query/);
    expect(fehler(mit({ path: '/a/../admin' }))).toMatch(/dot segments/);
    expect(fehler(mit({ path: 'rest/api' }))).toMatch(/start with/);
  });

  it('kein Platzhalter im Pfad außer {key} — auch kein ${secret:…}', () => {
    expect(fehler(mit({ path: '/x/${secret:db:K}' }))).toMatch(/\$\{/);
    expect(fehler(mit({ path: '/x/{fehlt}' }))).toMatch(/no path parameter/);
  });

  it('konstante Kopfzeilen: kein Platzhalter, keine Anmeldung, keine Rahmen-Kopfzeile', () => {
    expect(fehler(mit({ headers: { 'X-Key': '${secret:env:APP_SECRET_K}' } }))).toMatch(/constant/);
    expect(fehler(mit({ headers: { Authorization: 'Bearer abc' } }))).toMatch(/connector/);
    expect(fehler(mit({ headers: { 'Content-Length': '3' } }))).toMatch(/transport/);
    expect(fehler(mit({ headers: { 'X-A': 'a\r\nX-B: b' } }))).toMatch(/line break/);
  });

  it('Body- und Query-Vorlagen kennen nur ${param.<key>}', () => {
    const body = { ...J3_VORGANG_ANLEGEN, body: { summary: '${vars.titel}', x: '${param.titel}' } };
    expect(fehler(body)).toMatch(/only \$\{param/);
    const geheim = { ...J3_VORGANG_ANLEGEN, body: { a: '${secret:db:K}' } };
    expect(fehler(geheim)).toMatch(/only \$\{param/);
    expect(fehler(mit({ query: { jql: 'project = ${params.x}' } }))).toMatch(/only \$\{param/);
    const schluessel = { ...J3_VORGANG_ANLEGEN, body: { '${param.titel}': 'x' } };
    expect(fehler(schluessel)).toMatch(/keys are constant/);
  });

  it('Parameter passen zu Ort und Vorlage', () => {
    // A body parameter that the template does not use would be a silent nothing.
    const ungenutzt = {
      ...J3_VORGANG_ANLEGEN,
      params: [...(J3_VORGANG_ANLEGEN.params ?? []), { key: 'extra', in: 'body' as const }],
    };
    expect(fehler(ungenutzt)).toMatch(/not used in the body/);
    // Template for a query parameter in the body.
    expect(fehler(mit({ method: 'POST', body: { p: '${param.projekt}' } }))).toMatch(
      /not a body parameter/
    );
    // GET has no body.
    expect(fehler(mit({ body: { a: 1 } }))).toMatch(/GET operation has no body/);
    // A path parameter must be required or preset.
    expect(
      fehler({
        ...J1_VORGAENGE_SUCHEN,
        path: '/issue/{k}',
        params: [...(J1_VORGAENGE_SUCHEN.params ?? []), { key: 'k', in: 'path' }],
      })
    ).toMatch(/required or have a default/);
    // Duplicate parameter keys.
    expect(
      fehler(
        mit({
          params: [
            { key: 'a', in: 'query' },
            { key: 'a', in: 'header' },
          ],
        })
      )
    ).toMatch(/duplicate parameter/);
    // A header as a parameter must not be a sign-in.
    expect(
      fehler(mit({ params: [{ key: 'a', in: 'header', name: 'Authorization' }], query: {} }))
    ).toMatch(/connector or the transport/);
  });

  it('Parameter-Regeln: fixed braucht Vorgabe, select Optionen, format nur für Datum', () => {
    const p = (x: object) => fehler(mit({ params: [{ key: 'a', in: 'query', ...x }], query: {} }));
    expect(p({ fixed: true })).toMatch(/fixed parameter needs a default/);
    expect(p({ type: 'select' })).toMatch(/needs options/);
    expect(p({ type: 'text', format: 'utc' })).toMatch(/only for date/);
    expect(p({ type: 'json', encode: 'jql-string' })).toMatch(/encode/);
    expect(p({ type: 'list', itemTemplate: { a: '${param.x}' } })).toMatch(/only \$\{item\}/);
    expect(p({ type: 'text', itemTemplate: { a: '${item}' } })).toMatch(/only for list/);
  });

  it('Blättern: `itemsPath` heißt hier `resultPath` (Ä2), jede Art nennt ihre Felder', () => {
    expect(
      fehler(mit({ paginate: { mode: 'nextUrl', nextPath: 'n', itemsPath: 'value' } as never }))
    ).toMatch(/itemsPath|Unrecognized/);
    expect(fehler(mit({ paginate: { mode: 'cursor', nextPath: 'n' } }))).toMatch(/cursorParam/);
    expect(fehler(mit({ paginate: { mode: 'page' } }))).toMatch(/pageParam/);
  });
});

/** The code of a finding — the interface translates the sentence at the field from it. */
function codes(op: unknown): string[] {
  const r = connectorOperationSchema.safeParse(op);
  if (r.success) return [];
  return r.error.issues.map((i) =>
    i.code === 'custom' ? String((i.params as { code?: string })?.code) : i.code
  );
}

describe('Korrekturrunde (Review 2)', () => {
  it('M1: Wirkung passt zur Methode — DELETE löscht, PUT/PATCH lesen nie, GET löscht nie, POST frei', () => {
    const op = (method: string, effect: string) =>
      codes({ ...mit({}), method, effect, path: '/x', params: [], query: undefined });
    expect(op('DELETE', 'read')).toContain('effectMethod');
    expect(op('DELETE', 'write')).toContain('effectMethod');
    expect(op('DELETE', 'delete')).toEqual([]);
    expect(op('PUT', 'read')).toContain('effectMethod');
    expect(op('PATCH', 'read')).toContain('effectMethod');
    expect(op('GET', 'delete')).toContain('effectMethod');
    for (const e of ['read', 'write', 'delete']) expect(op('POST', e)).toEqual([]);
  });

  it('M2: mehrere Parameter in einer Vorlage müssen belegt sein; genau ein optionaler bleibt erlaubt', () => {
    const vorlage = (params: object[], q: string) =>
      codes({ ...mit({}), params, query: { jql: q } });
    const projekt = { key: 'projekt', in: 'query', required: true, encode: 'jql-string' };
    const label = { key: 'label', in: 'query', encode: 'jql-string' };
    expect(
      vorlage([projekt, label], 'project = ${param.projekt} AND labels = ${param.label}')
    ).toContain('templateOptionalMix');
    expect(
      vorlage(
        [projekt, { ...label, default: 'x' }],
        'project = ${param.projekt} AND labels = ${param.label}'
      )
    ).toEqual([]);
    expect(vorlage([label], 'labels = ${param.label}')).toEqual([]);
    // The same in the body: "Ort (Raum)" would otherwise lose the place.
    expect(
      codes({
        ...J3_VORGANG_ANLEGEN,
        params: [
          { key: 'ort', in: 'body', encode: 'raw' },
          { key: 'raum', in: 'body', encode: 'raw' },
        ],
        body: { location: { displayName: '${param.ort} (${param.raum})' } },
      })
    ).toContain('templateOptionalMix');
  });

  it('M3: text/list mit Text daneben braucht einen Kodierer — auch ausdrücklich raw; Zahl und Datum nicht', () => {
    const q = (param: object, tpl: string) =>
      codes({ ...mit({}), params: [param], query: { jql: tpl } });
    expect(q({ key: 'q', in: 'query', required: true }, 'summary ~ ${param.q}')).toContain(
      'templateNeedsEncode'
    );
    expect(
      q({ key: 'q', in: 'query', required: true, type: 'list' }, 'labels in (${param.q})')
    ).toContain('templateNeedsEncode');
    expect(
      q({ key: 'q', in: 'query', required: true, encode: 'raw' }, 'summary ~ ${param.q}')
    ).toEqual([]);
    expect(q({ key: 'q', in: 'query', required: true, type: 'number' }, 'id > ${param.q}')).toEqual(
      []
    );
    expect(q({ key: 'q', in: 'query', required: true }, '${param.q}')).toEqual([]);
    // A list may carry an encoder (per element), JSON not.
    expect(
      q(
        { key: 'q', in: 'query', required: true, type: 'list', encode: 'jql-string' },
        'labels in (${param.q})'
      )
    ).toEqual([]);
  });

  it('M6: strikt — Tippfehler und unbekannte Felder fallen auf, statt still zu verschwinden', () => {
    expect(codes({ ...mit({}), bodyType: 'multipart' })).toContain('unrecognized_keys');
    expect(codes({ ...mit({}), resultpath: 'issues' })).toContain('unrecognized_keys');
    expect(
      codes({ ...mit({}), params: [{ key: 'a', in: 'query', requried: true }], query: {} })
    ).toContain('unrecognized_keys');
  });

  it('M6: die Vorbelegung passt zu Typ und Optionen', () => {
    const p = (x: object) =>
      codes({ ...mit({}), params: [{ key: 'a', in: 'query', ...x }], query: {} });
    expect(p({ type: 'select', options: ['hoch'], default: 'mittel' })).toContain('defaultOption');
    expect(p({ type: 'date', default: 'kein datum' })).toContain('defaultType');
    expect(p({ type: 'number', default: 'zehn' })).toContain('defaultType');
    expect(p({ type: 'number', default: '0x10' })).toContain('defaultType');
    expect(p({ type: 'boolean', default: 'ja' })).toContain('defaultType');
    expect(p({ type: 'datetime', default: '2026-11-12T10:00' })).toEqual([]);
    expect(p({ type: 'number', default: '10' })).toEqual([]);
    expect(p({ type: 'json', default: '{ kaputt' })).toContain('defaultType');
  });

  it('M6: Typ `file` nennt den Grund statt einer Fremdmeldung', () => {
    const r = connectorOperationSchema.safeParse(J5_DATEI_ANHAENGEN_UNGETRAGEN);
    expect(r.success).toBe(false);
    if (r.success) return;
    expect(r.error.issues.map((i) => i.message).join(' | ')).toMatch(
      /files go through http_request/
    );
  });

  it('K3: ein Ziel nur einmal — Kopfzeile (auch Groß/klein), Query-Name, flaches Body-Feld', () => {
    expect(
      codes({
        ...mit({}),
        headers: { Prefer: 'a' },
        params: [{ key: 'p', in: 'header', name: 'prefer' }],
        query: {},
      })
    ).toContain('headerTwice');
    expect(
      codes({
        ...mit({}),
        params: [
          { key: 'a', in: 'query', name: 'x' },
          { key: 'b', in: 'query', name: 'x' },
        ],
        query: {},
      })
    ).toContain('queryTwice');
    expect(
      codes({
        ...J3_VORGANG_ANLEGEN,
        body: undefined,
        params: [
          { key: 'a', in: 'body', name: 'x' },
          { key: 'b', in: 'body', name: 'x' },
        ],
      })
    ).toContain('bodyFieldTwice');
  });

  it('K10: Ergebnis aus einer harmlosen Kopfzeile, nicht zusammen mit Zeilen', () => {
    expect(codes({ ...J4B_STATUS_WECHSELN, resultHeader: 'location' })).toEqual([]);
    expect(codes({ ...J4B_STATUS_WECHSELN, resultHeader: 'set-cookie' })).toContain(
      'invalid_enum_value'
    );
    expect(codes({ ...mit({}), resultHeader: 'location' })).toContain('resultHeaderWithRows');
  });

  it('N2: der letzte Abschnitt der Adresse nur zusammen mit einer Ergebnis-Kopfzeile', () => {
    expect(
      codes({ ...J4B_STATUS_WECHSELN, resultHeader: 'location', resultHeaderPart: 'lastSegment' })
    ).toEqual([]);
    expect(codes({ ...J4B_STATUS_WECHSELN, resultHeaderPart: 'lastSegment' })).toContain(
      'resultHeaderPartWithoutHeader'
    );
    expect(
      codes({ ...J4B_STATUS_WECHSELN, resultHeader: 'location', resultHeaderPart: 'teil' as never })
    ).toContain('invalid_enum_value');
    // ADR 0443: an ETag is not an address — its "last segment" would be a piece of the tag.
    expect(
      codes({ ...J4B_STATUS_WECHSELN, resultHeader: 'etag', resultHeaderPart: 'lastSegment' })
    ).toContain('resultHeaderPartNotAddress');
    expect(
      codes({
        ...J4B_STATUS_WECHSELN,
        resultHeader: 'content-location',
        resultHeaderPart: 'lastSegment',
      })
    ).toEqual([]);
    expect(codes({ ...J4B_STATUS_WECHSELN, resultHeader: 'etag' })).toEqual([]);
  });

  it('N-M1: JSON steht nie mit Text in einer Vorlage — allein als Body-Wert schon', () => {
    const json = { key: 'filter', in: 'query', type: 'json', required: true };
    expect(codes({ ...mit({}), params: [json], query: { jql: 'x = ${param.filter}' } })).toContain(
      'templateJsonInText'
    );
    const body = { key: 'inhalt', in: 'body', type: 'json', required: true };
    const anlegen = (wert: string) =>
      codes({ ...J3_VORGANG_ANLEGEN, params: [body], body: { fields: { description: wert } } });
    expect(anlegen('Text: ${param.inhalt}')).toContain('templateJsonInText');
    expect(anlegen('${param.inhalt}')).toEqual([]);
  });

  it('N-M2: Vorlagen, die mit ihrem einzigen optionalen Parameter samt festem Text entfallen', () => {
    const q = { key: 'q', in: 'query', encode: 'jql-string' } as const;
    const op = (params: object[], query: Record<string, string>, body?: unknown) =>
      connectorOperationSchema.parse({
        ...mit({}),
        params,
        query,
        ...(body ? { method: 'POST', effect: 'read', body } : {}),
      });
    expect(entfallendeVorlagen(op([q], { jql: 'project = ABC AND text ~ ${param.q}' }))).toEqual([
      { ort: 'query', name: 'jql', param: 'q' },
    ]);
    // Exactly one placeholder: dropping out is the expected effect, not a hint.
    expect(entfallendeVorlagen(op([q], { jql: '${param.q}' }))).toEqual([]);
    // Required or preset: never drops out.
    expect(
      entfallendeVorlagen(
        op([{ ...q, required: true }], { jql: 'project = ABC AND text ~ ${param.q}' })
      )
    ).toEqual([]);
    expect(
      entfallendeVorlagen(
        op(
          [{ key: 'ort', in: 'body', encode: 'raw' }],
          {},
          { location: { name: 'Raum ${param.ort}' } }
        )
      )
    ).toEqual([{ ort: 'body', name: 'location.name', param: 'ort' }]);
  });

  it('N4: die Ablehnung nennt JQL/OData zuerst, „roh“ nur mit Warnung', () => {
    const r = connectorOperationSchema.safeParse({
      ...mit({}),
      params: [{ key: 'q', in: 'query', required: true }],
      query: { jql: 'summary ~ ${param.q}' },
    });
    const meldung = r.success ? '' : (r.error.issues[0]?.message ?? '');
    expect(meldung.indexOf('jql-string')).toBeLessThan(meldung.indexOf('raw'));
    expect(meldung).toMatch(/raw only for values that never come from users/);
  });

  it('K9: Graph-Anhang (G5) als JSON mit drei Text-Werten ist baubar — ohne Datei-Typ', () => {
    expect(fehler(G5_ANHANG_ALS_TEXT)).toBe('');
  });

  it('Befunde tragen einen Code, damit die Oberfläche sie übersetzt', () => {
    expect(codes(mit({ path: 'kein/slash' }))).toContain('pathStart');
    expect(codes(mit({ headers: { 'X-K': '${secret:env:K}' } }))).toContain('headerConstant');
  });

  it('K5: ein Makro-Schritt-Typ darf keine Operation aufrufen', () => {
    const r = createActionStepTypeSchema.safeParse({
      typeKey: 'ticket',
      label: 'Ticket',
      body: [{ type: 'connector_call', httpConnectorId: 1, operation: 'x' }],
    });
    expect(r.success).toBe(false);
    if (r.success) return;
    expect(r.error.issues[0]?.message).toMatch(/connector_call/);
  });
});

describe('Korrektur Phase 3 (M1): Methoden-Überschreiber und „POST liest“', () => {
  const get = {
    key: 'lesen',
    label: 'Lesen',
    effect: 'read',
    method: 'GET',
    path: '/items',
    params: [] as unknown[],
  };

  it('Kopfzeilen, die die Methode beim Empfänger überschreiben, sind gesperrt — als Parameter und konstant', () => {
    for (const name of ['X-HTTP-Method-Override', 'x-http-method', 'X-Method-Override']) {
      expect(
        codes({ ...get, params: [{ key: 'm', in: 'header', name, default: 'DELETE' }] })
      ).toContain('headerReserved');
      expect(codes({ ...get, headers: { [name]: 'DELETE' } })).toContain('headerReserved');
    }
  });

  it('`_method` als Query- oder Body-Name ist gesperrt', () => {
    expect(
      codes({ ...get, params: [{ key: 'x', in: 'query', name: '_method', default: 'DELETE' }] })
    ).toContain('methodOverride');
    expect(codes({ ...get, query: { _method: 'DELETE' } })).toContain('methodOverride');
    expect(codes({ ...get, method: 'POST', body: { _method: 'DELETE' } })).toContain(
      'methodOverride'
    );
  });

  it('readConfirmed nur an einem POST, der liest; quelleDarfSenden', async () => {
    const { quelleDarfSenden } = await import('@morfira/zod-schemas');
    expect(codes({ ...get, method: 'POST', readConfirmed: true })).toEqual([]);
    expect(codes({ ...get, readConfirmed: true })).toContain('readConfirmedOnlyPostRead');
    expect(codes({ ...get, method: 'POST', effect: 'write', readConfirmed: true })).toContain(
      'readConfirmedOnlyPostRead'
    );
    expect(quelleDarfSenden({ effect: 'read', method: 'GET' })).toBe(true);
    expect(quelleDarfSenden({ effect: 'read', method: 'POST' })).toBe(false);
    expect(quelleDarfSenden({ effect: 'read', method: 'POST', readConfirmed: true })).toBe(true);
    expect(quelleDarfSenden({ effect: 'write', method: 'POST', readConfirmed: true })).toBe(false);
  });
});
