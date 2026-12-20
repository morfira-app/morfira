import { describe, it, expect } from 'vitest';
import { actionConfigSchema, type ActionConfig } from '../action.js';
import {
  CONNECTOR_EFFECTS,
  CONNECTOR_METHODS,
  connectorOperationSchema,
  type ConnectorOperation,
} from '../connector-operation.js';
import {
  deriveActionRisk,
  deskriptorFundstellen,
  hatMethodenUeberschreiber,
  liestNur,
  stufenGrund,
  type ConnectorFuerStufe,
  type ConnectorOperationLookup,
} from '../action-risk.js';

/**
 * Guard for ADR 0446: **The level drops only for `effect: read` + `GET` on
 * an enabled connector** — decided through the connector as it is at the moment of assessment,
 * through nested steps; everything undeterminable counts as external effect.
 */

function aktion(steps: Array<Record<string, unknown>>): ActionConfig {
  return actionConfigSchema.parse({
    nodes: [
      { type: 'start', id: 'start', position: { x: 0, y: 0 } },
      ...steps.map((s, i) => ({ ...s, id: `n${i}`, position: { x: 0, y: i } })),
    ],
    edges: [],
  });
}

const op = (o: Partial<ConnectorOperation> = {}): ConnectorOperation =>
  connectorOperationSchema.parse({
    key: 'lesen',
    label: 'Lesen',
    effect: 'read',
    method: 'GET',
    path: '/x',
    ...o,
  });

/** A connector 1 with the operation `lesen` — in the given version. */
function connector(o: Partial<ConnectorOperation> = {}, isActive = true): ConnectorOperationLookup {
  return (id, key) =>
    id === 1 ? { isActive, operation: key === 'lesen' ? op(o) : undefined } : undefined;
}

const ruf = { type: 'connector_call', httpConnectorId: 1, operation: 'lesen' };

describe('stufenGrund — die eine Entscheidung (ADR 0446)', () => {
  it('WÄCHTER: nur read + GET (oder ein von einem Menschen bestätigtes POST) an einem eingeschalteten Connector liest', () => {
    const lesend: string[] = [];
    for (const effect of CONNECTOR_EFFECTS) {
      for (const method of CONNECTOR_METHODS) {
        for (const isActive of [true, false]) {
          for (const readConfirmed of [false, true]) {
            const c: ConnectorFuerStufe = {
              isActive,
              operation: { effect, method, readConfirmed },
            };
            if (liestNur(c)) lesend.push(`${effect}/${method}/${isActive}/${readConfirmed}`);
          }
        }
      }
    }
    // The same rule as data source and polling (`quelleDarfSenden`, ADR 0443/0444).
    expect(lesend).toEqual(['read/GET/true/false', 'read/GET/true/true', 'read/POST/true/true']);
  });

  it('M1: ein Überschreiber am Connector — Standard-Kopfzeile oder `_method` in der Basis-Adresse', () => {
    const lesen = { effect: 'read', method: 'GET' };
    expect(
      stufenGrund({
        isActive: true,
        operation: lesen,
        defaultHeaders: { 'X-HTTP-Method-Override': 'DELETE' },
      })
    ).toBe('method_override');
    expect(
      stufenGrund({ isActive: true, operation: lesen, defaultHeaders: { 'x-http-method': 'PUT' } })
    ).toBe('method_override');
    expect(
      stufenGrund({
        isActive: true,
        operation: lesen,
        baseUrl: 'https://x.test/api?%5Fmethod=DELETE',
      })
    ).toBe('method_override');
    expect(
      stufenGrund({
        isActive: true,
        operation: lesen,
        defaultHeaders: { Accept: 'application/json' },
        baseUrl: 'https://x.test/api?v=2',
      })
    ).toBeNull();
  });

  it('nennt den Grund: schreibt, löscht, nicht GET, ausgeschaltet, unbekannt', () => {
    expect(stufenGrund({ isActive: true, operation: { effect: 'write', method: 'POST' } })).toBe(
      'write'
    );
    expect(stufenGrund({ isActive: true, operation: { effect: 'delete', method: 'DELETE' } })).toBe(
      'delete'
    );
    expect(stufenGrund({ isActive: true, operation: { effect: 'read', method: 'POST' } })).toBe(
      'read_not_get'
    );
    // A reading POST that a human has confirmed (ADR 0444) reads — as with the data source.
    expect(
      stufenGrund({
        isActive: true,
        operation: { effect: 'read', method: 'POST', readConfirmed: true },
      })
    ).toBeNull();
    expect(stufenGrund({ isActive: false, operation: { effect: 'read', method: 'GET' } })).toBe(
      'inactive'
    );
    expect(stufenGrund({ isActive: true, operation: undefined })).toBe('unknown');
    expect(stufenGrund(undefined)).toBe('unknown');
    // An unknown effect is not a reading one.
    expect(stufenGrund({ isActive: true, operation: { effect: 'peek', method: 'GET' } })).toBe(
      'write'
    );
  });

  it('ein ungültiger Deskriptor heißt „invalid“ und trägt die Felder — vor allem anderen (Nachabnahme)', () => {
    expect(
      stufenGrund({
        isActive: true,
        operation: { effect: 'read', method: 'GET' },
        ungueltig: 'defaultHeaders.X-HTTP-Method-Override',
      })
    ).toBe('invalid');
    const r = deriveActionRisk(aktion([ruf]), undefined, new Set(), () => ({
      isActive: true,
      operation: undefined,
      ungueltig: 'defaultHeaders.X',
    }));
    expect(r.reasons).toEqual([
      expect.objectContaining({ connector: 'invalid', ungueltig: 'defaultHeaders.X' }),
    ]);
    expect(
      deskriptorFundstellen([
        { path: ['defaultHeaders', 'X-HTTP-Method-Override'] },
        { path: [] },
        { path: ['operations', 0, 'method'] },
        { path: ['baseUrl'] },
      ])
    ).toBe('defaultHeaders.X-HTTP-Method-Override, (Deskriptor), operations.0.method … (+1)');
  });

  it('ein Methoden-Überschreiber macht aus GET keine Lesung — Kopfzeile, Query-Vorlage, Parameter', () => {
    // The schema now rejects these statements (ADR 0444 § 10) — the level checks anyway: for existing
    // data that got into the database past the schema. Hence built without the schema.
    const roh = (f: Record<string, unknown>) =>
      ({ effect: 'read', method: 'GET', params: [], ...f }) as unknown as ConnectorOperation;
    const faelle: Array<Record<string, unknown>> = [
      { headers: { 'X-HTTP-Method-Override': 'DELETE' } },
      { query: { _method: 'DELETE' } },
      {
        params: [
          {
            key: 'm',
            in: 'header',
            name: 'X-Method-Override',
            type: 'text',
            fixed: true,
            default: 'PUT',
          },
        ],
      },
      { params: [{ key: 'methode', in: 'query', name: '_method', type: 'text' }] },
    ];
    for (const f of faelle) {
      expect(hatMethodenUeberschreiber(roh(f)), JSON.stringify(f)).toBe(true);
      expect(stufenGrund({ isActive: true, operation: roh(f) })).toBe('method_override');
    }
    expect(hatMethodenUeberschreiber(op({ headers: { Prefer: 'x' } }))).toBe(false);
  });
});

describe('deriveActionRisk mit connector_call (ADR 0446)', () => {
  it('eine lesende GET-Operation an einem eingeschalteten Connector läuft ohne Rückfrage', () => {
    expect(deriveActionRisk(aktion([ruf]), undefined, new Set(), connector())).toEqual({
      level: 'autonomous',
      reasons: [],
    });
  });

  it('schreibend, löschend, lesend per POST und ausgeschaltet bleiben bestätigungspflichtig — mit Grund', () => {
    const grund = (o: Partial<ConnectorOperation>, isActive = true) =>
      deriveActionRisk(aktion([ruf]), undefined, new Set(), connector(o, isActive)).reasons;
    expect(grund({ effect: 'write', method: 'POST' })).toEqual([
      { kind: 'side_effect', stepType: 'connector_call', operation: 'lesen', connector: 'write' },
    ]);
    expect(grund({ effect: 'delete', method: 'DELETE' })[0]?.connector).toBe('delete');
    expect(grund({ effect: 'read', method: 'POST' })[0]?.connector).toBe('read_not_get');
    expect(grund({}, false)[0]?.connector).toBe('inactive');
  });

  it('unbekannt ist streng: ohne Nachschlagen, fehlende Operation, fremder Connector, ohne Kennung, dynamischer Schlüssel', () => {
    const stufe = (step: Record<string, unknown>, lookup?: ConnectorOperationLookup) =>
      deriveActionRisk(aktion([step]), undefined, new Set(), lookup);
    expect(stufe(ruf).reasons[0]?.connector).toBe('unknown');
    expect(stufe({ ...ruf, operation: 'gibtsnicht' }, connector()).reasons[0]?.connector).toBe(
      'unknown'
    );
    expect(stufe({ ...ruf, httpConnectorId: 2 }, connector()).reasons[0]?.connector).toBe(
      'unknown'
    );
    expect(
      stufe({ type: 'connector_call', operation: 'lesen' }, connector()).reasons[0]?.connector
    ).toBe('unknown');
    // A key that is not fixed text cannot be looked up — even if the text happens to match.
    const gierig: ConnectorOperationLookup = () => ({ isActive: true, operation: op() });
    expect(stufe({ ...ruf, operation: '${vars.op}' }, gierig).reasons[0]?.connector).toBe(
      'unknown'
    );
  });

  it('die Operation wird bei jeder Bewertung gelesen — nachträglich auf „schreibt“ gestellt, steigt die Stufe', () => {
    let fassung: Partial<ConnectorOperation> = {};
    const lebend: ConnectorOperationLookup = (id, key) => connector(fassung)(id, key);
    const a = aktion([ruf]);
    expect(deriveActionRisk(a, undefined, new Set(), lebend).level).toBe('autonomous');
    fassung = { effect: 'write', method: 'POST' };
    expect(deriveActionRisk(a, undefined, new Set(), lebend).level).toBe('confirm');
    fassung = {};
    expect(deriveActionRisk(a, undefined, new Set(), lebend).level).toBe('autonomous');
  });

  it('verschachtelt: try, for_each und invoke_action tragen die Stufe der aufgerufenen Aktion', () => {
    const innen = aktion([{ type: 'query_records', collection: 'c', resultKey: 'r' }, ruf]);
    const subs = (id: number) => (id === 1 ? innen : undefined);
    for (const huelle of [
      { type: 'invoke_action', actionId: 1 },
      { type: 'try', actionId: 1 },
      { type: 'for_each', sourceKey: 's', actionId: 1 },
    ]) {
      const a = aktion([huelle]);
      expect(deriveActionRisk(a, subs, new Set([9]), connector()).level, huelle.type).toBe(
        'autonomous'
      );
      expect(
        deriveActionRisk(a, subs, new Set([9]), connector({ effect: 'delete', method: 'DELETE' }))
          .reasons,
        huelle.type
      ).toEqual([
        {
          kind: 'side_effect',
          stepType: 'connector_call',
          operation: 'lesen',
          connector: 'delete',
          actionId: 1,
        },
      ]);
    }
    // Two levels deep, and the lookup travels along.
    const mitte = aktion([{ type: 'try', actionId: 1 }]);
    const zwei = (id: number) => (id === 1 ? innen : id === 2 ? mitte : undefined);
    expect(
      deriveActionRisk(
        aktion([{ type: 'invoke_action', actionId: 2 }]),
        zwei,
        new Set(),
        connector({ effect: 'write', method: 'PATCH' })
      ).level
    ).toBe('confirm');
    expect(
      deriveActionRisk(
        aktion([{ type: 'invoke_action', actionId: 2 }]),
        zwei,
        new Set(),
        connector()
      ).level
    ).toBe('autonomous');
  });

  it('ein lesender Aufruf entlastet nur sich selbst — ein http_request daneben bleibt Außenwirkung', () => {
    const r = deriveActionRisk(
      aktion([ruf, { type: 'http_request', method: 'GET', url: 'https://x' }]),
      undefined,
      new Set(),
      connector()
    );
    expect(r.reasons).toEqual([{ kind: 'side_effect', stepType: 'http_request' }]);
  });

  it('zwei Aufrufe mit verschiedenem Grund stehen beide in der Begründung', () => {
    const lookup: ConnectorOperationLookup = (_id, key) => ({
      isActive: true,
      operation:
        key === 'anlegen'
          ? op({ key: 'anlegen', effect: 'write', method: 'POST' })
          : key === 'weg'
            ? op({ key: 'weg', effect: 'delete', method: 'DELETE' })
            : undefined,
    });
    const r = deriveActionRisk(
      aktion([
        { ...ruf, operation: 'anlegen' },
        { ...ruf, operation: 'weg' },
      ]),
      undefined,
      new Set(),
      lookup
    );
    expect(r.reasons.map((x) => `${x.operation}:${x.connector}`)).toEqual([
      'anlegen:write',
      'weg:delete',
    ]);
  });
});
