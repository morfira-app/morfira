import { describe, it, expect } from 'vitest';
import {
  actionConfigSchema,
  actionStepSchema,
  normalizeActionConfig,
  type ActionConfig,
} from '../action.js';
import {
  checkActionParams,
  DATA_STEP_TYPES,
  DELETE_STEP_TYPES,
  deriveActionRisk,
  pageStateUsedBy,
  paramsUsedBy,
  schreibtSql,
  SIDE_EFFECT_STEP_TYPES,
  SUB_ACTION_STEP_TYPES,
} from '../action-risk.js';

/** An action made of steps in a row — the edges play no role for the level. */
function aktion(steps: Array<Record<string, unknown>>, extra: Partial<ActionConfig> = {}) {
  return actionConfigSchema.parse({
    nodes: [
      { type: 'start', id: 'start', position: { x: 0, y: 0 } },
      ...steps.map((s, i) => ({ ...s, id: `n${i}`, position: { x: 0, y: i } })),
    ],
    edges: [],
    ...extra,
  });
}

const upsert = { type: 'upsert_record', collection: 'c', data: { a: '1' } };

describe('Risikostufe einer Aktion (ADR 0252, E6)', () => {
  it('WÄCHTER: jeder Schritttyp ist bewusst eingeordnet', () => {
    // New step types otherwise land silently in "unknown" — confirmation required, hence safe,
    // but without anyone having decided. This test forces the decision.
    const alle = actionStepSchema.options.map((o) => o.shape.type.value).sort();
    const eingeordnet = new Set([
      ...DATA_STEP_TYPES,
      ...DELETE_STEP_TYPES,
      ...SUB_ACTION_STEP_TYPES,
      ...SIDE_EFFECT_STEP_TYPES,
      'write',
      'macro', // deliberately unknown: the body is in the manifest, not in the action
    ]);
    expect(alle.filter((t) => !eingeordnet.has(t))).toEqual([]);
    // … and none twice: a data step that is also a side effect would be a contradiction.
    for (const t of DATA_STEP_TYPES) {
      expect(DELETE_STEP_TYPES.has(t) || SIDE_EFFECT_STEP_TYPES.has(t)).toBe(false);
    }
  });

  it('reine Datenschritte laufen autonom', () => {
    const r = deriveActionRisk(
      aktion([{ type: 'query_records', collection: 'c', resultKey: 'r' }, upsert])
    );
    expect(r).toEqual({ level: 'autonomous', reasons: [] });
  });

  it('Löschen, Seiteneffekt und verfasstes SQL verlangen Bestätigung', () => {
    const r = deriveActionRisk(
      aktion([
        upsert,
        { type: 'delete_record', collection: 'c', recordKey: '1' },
        { type: 'send_email', to: 'a@b.de', subject: 's', body: 'b' },
        { type: 'write', query: 'UPDATE x SET a = 1 WHERE b = 2' },
      ])
    );
    expect(r.level).toBe('confirm');
    expect(r.reasons.map((x) => x.kind).sort()).toEqual(['delete', 'side_effect', 'sql']);
  });

  it('der Admin kann verschärfen, aber nicht lockern', () => {
    expect(deriveActionRisk(aktion([upsert], { requireConfirmation: true })).reasons).toEqual([
      { kind: 'admin' },
    ]);
    const lockern = deriveActionRisk(
      aktion([{ type: 'notify', title: 't' }], { requireConfirmation: false })
    );
    expect(lockern.level).toBe('confirm');
  });

  it('Teil-Aktionen erben die Stufe der aufgerufenen — unauffindbar heißt bestätigen', () => {
    const harmlos = aktion([upsert]);
    const laut = aktion([{ type: 'http_request', method: 'POST', url: 'https://x' }]);
    const lookup = (id: number) => (id === 1 ? harmlos : id === 2 ? laut : undefined);
    expect(deriveActionRisk(aktion([{ type: 'invoke_action', actionId: 1 }]), lookup).level).toBe(
      'autonomous'
    );
    expect(
      deriveActionRisk(aktion([{ type: 'for_each', sourceKey: 's', actionId: 2 }]), lookup).reasons
    ).toEqual([{ kind: 'side_effect', stepType: 'http_request', actionId: 2 }]);
    expect(deriveActionRisk(aktion([{ type: 'try', actionId: 9 }]), lookup).reasons).toEqual([
      { kind: 'sub_action', stepType: 'try', actionId: 9 },
    ]);
    // Without a lookup nobody knows what the sub-action does.
    expect(deriveActionRisk(aktion([{ type: 'invoke_action', actionId: 1 }])).level).toBe(
      'confirm'
    );
  });

  it('ein Zyklus hängt nicht und entwarnt nicht', () => {
    const a: ActionConfig = aktion([upsert, { type: 'invoke_action', actionId: 2 }]);
    const b: ActionConfig = aktion([
      { type: 'invoke_action', actionId: 1 },
      { type: 'notify', title: 't' },
    ]);
    const lookup = (id: number) => (id === 1 ? a : id === 2 ? b : undefined);
    const r = deriveActionRisk(a, lookup, new Set([1]));
    expect(r.level).toBe('confirm');
    expect(r.reasons).toContainEqual({ kind: 'side_effect', stepType: 'notify', actionId: 2 });
  });

  it('ein Makro ist unbekannt und damit bestätigungspflichtig', () => {
    expect(deriveActionRisk(aktion([{ type: 'macro', macroType: 'x' }])).reasons).toEqual([
      { kind: 'unknown_step', stepType: 'macro' },
    ]);
  });
});

describe('Parameter-Vertrag (ADR 0252)', () => {
  it('liest die tatsächlich benutzten Parameter aus den Schritten', () => {
    const cfg = aktion([
      { ...upsert, recordKey: '${params.recordKey}', data: { s: '${params.status}' } },
    ]);
    expect(paramsUsedBy(cfg)).toEqual(['recordKey', 'status']);
  });

  it('prüft Pflicht, Typ und unbekannte Schlüssel', () => {
    const vertrag = actionConfigSchema.parse({
      params: [
        { key: 'recordKey', required: true },
        { key: 'betrag', type: 'number' },
        { key: 'eilig', type: 'boolean' },
        { key: 'am', type: 'date' },
      ],
    }).params;
    expect(
      checkActionParams(vertrag, { recordKey: 'R1', betrag: 12.5, eilig: 'TRUE', am: '2026-10-10' })
    ).toEqual({
      params: { recordKey: 'R1', betrag: '12.5', eilig: 'true', am: '2026-10-10' },
      problems: [],
      issues: [],
    });
    const schlecht = checkActionParams(vertrag, {
      betrag: 'viel',
      eilig: 'ja',
      am: '10.10.',
      x: 1,
    });
    expect(schlecht.problems).toEqual([
      'unknown parameter "x" (declared: recordKey, betrag, eilig, am)',
      'parameter "recordKey" is required',
      'parameter "betrag" must be a number, got "viel"',
      'parameter "eilig" must be true or false, got "ja"',
      'parameter "am" must be a date (YYYY-MM-DD), got "10.10."',
    ]);
  });

  it('nennt jeden Mangel auch als Befund — Feld, Beschriftung, Code (ADR 0641)', () => {
    const vertrag = actionConfigSchema.parse({
      params: [
        { key: 'kunde', label: 'Kunde', required: true },
        { key: 'betrag', type: 'number' },
      ],
    }).params;
    expect(checkActionParams(vertrag, { betrag: 'viel', x: 1 }).issues).toEqual([
      {
        field: 'x',
        code: 'unknown_param',
        message: 'unknown parameter "x" (declared: kunde, betrag)',
      },
      {
        field: 'kunde',
        label: 'Kunde',
        code: 'required',
        message: 'parameter "kunde" is required',
      },
      {
        field: 'betrag',
        code: 'not_a_number',
        message: 'parameter "betrag" must be a number, got "viel"',
      },
    ]);
  });

  it('an der Route (ADR 0253) reisen Seiten-Parameter ungeprüft mit, der Vertrag gilt trotzdem', () => {
    const vertrag = actionConfigSchema.parse({
      params: [{ key: 'recordKey', required: true }],
    }).params;
    expect(
      checkActionParams(vertrag, { recordKey: 'R1', kunde: 'K7' }, { unknown: 'ignore' })
    ).toEqual({ params: { kunde: 'K7', recordKey: 'R1' }, problems: [], issues: [] });
    expect(checkActionParams(vertrag, { kunde: 'K7' }, { unknown: 'ignore' }).problems).toEqual([
      'parameter "recordKey" is required',
    ]);
  });

  it('ohne Vertrag werden die Werte nur zu Text', () => {
    expect(checkActionParams(undefined, { a: 1, b: true, c: { d: 2 } }).params).toEqual({
      a: '1',
      b: 'true',
      c: '{"d":2}',
    });
  });

  it('ein Parameter darf einen Datensatz meinen: Tabelle und Anzeigefeld bleiben im Vertrag (ADR 0606)', () => {
    const mit = aktion([upsert], {
      params: [
        { key: 'kunde', type: 'text', reference: { collection: 'kunden', display: 'name' } },
        { key: 'objekt', type: 'text', reference: { collection: 'objekte' } },
      ],
    });
    expect(mit.params).toEqual([
      { key: 'kunde', type: 'text', reference: { collection: 'kunden', display: 'name' } },
      { key: 'objekt', type: 'text', reference: { collection: 'objekte' } },
    ]);
    // It also survives the reading side, which normalizes stored configs.
    expect(normalizeActionConfig(mit).params?.[0]?.reference).toEqual({
      collection: 'kunden',
      display: 'name',
    });
    // The contract check itself knows nothing about records: the value stays what it is.
    expect(checkActionParams(mit.params, { kunde: 'K-1004' })).toEqual({
      params: { kunde: 'K-1004' },
      problems: [],
      issues: [],
    });
  });

  it('ein Verweis ohne Tabelle ist kein Verweis', () => {
    expect(() =>
      aktion([upsert], {
        params: [{ key: 'kunde', type: 'text', reference: { collection: '' } }],
      })
    ).toThrow();
  });
});

describe('pageStateUsedBy — was nur die Seite liefern kann (ADR 0253)', () => {
  it('findet Element-Werte, Seiten-Angaben und den Ablauf, nicht aber Parameter', () => {
    const cfg = actionConfigSchema.parse({
      nodes: [
        { type: 'start', id: 'start', position: { x: 0, y: 0 } },
        {
          type: 'upsert_record',
          id: 'n1',
          position: { x: 0, y: 1 },
          collection: 'c',
          recordKey: '${params.nr}',
          data: {
            a: '${page.elements.formular.values.betrag}',
            b: '${flow.schritt}',
            c: '${page.PAGE_ID}',
            d: '${user.USERNAME}',
          },
        },
      ],
      edges: [],
    });
    expect(pageStateUsedBy(cfg)).toEqual([
      'flow.schritt',
      'page.PAGE_ID',
      'page.elements.formular',
    ]);
  });
});

describe('Befunde des MCP-Reviews (ADR 0254)', () => {
  const mitQuery = (query: string) =>
    actionConfigSchema.parse({
      nodes: [
        { type: 'start', id: 'start', position: { x: 0, y: 0 } },
        { type: 'query', id: 'n1', position: { x: 0, y: 1 }, query, resultKey: 'r' },
      ],
      edges: [],
    });

  it('S-26: ein query mit schreibender CTE ist verfasstes SQL, ein lesender bleibt sofort', () => {
    expect(
      deriveActionRisk(mitQuery('WITH d AS (DELETE FROM x RETURNING *) SELECT * FROM d')).level
    ).toBe('confirm');
    expect(deriveActionRisk(mitQuery('SELECT created_at, last_update FROM x')).level).toBe(
      'autonomous'
    );
    // A keyword in a comment does not count.
    expect(schreibtSql('SELECT 1 -- delete später\n')).toBe(false);
    expect(schreibtSql('select 1; /* x */ update t set a = 1')).toBe(true);
  });

  it('S-27: eine alte Schritt-Liste behält minRole, Zustimmungspflicht und Vertrag', () => {
    const cfg = normalizeActionConfig({
      steps: [{ type: 'upsert_record', collection: 'c', recordKey: 'k', data: {} }],
      minRole: 'admin',
      requireConfirmation: true,
      params: [{ key: 'nr', type: 'text' }],
    });
    expect(cfg.minRole).toBe('admin');
    expect(cfg.requireConfirmation).toBe(true);
    expect(cfg.params?.[0]?.key).toBe('nr');
    expect(deriveActionRisk(cfg).level).toBe('confirm');
  });

  it('S-27: ungültige Nebenfelder brechen eine alte Aktion nicht — minRole und Zustimmung schließen im Zweifel', () => {
    const cfg = normalizeActionConfig({
      steps: [{ type: 'upsert_record', collection: 'c', recordKey: 'k', data: {} }],
      minRole: 'superadmin',
      timeoutMs: '5000',
      params: { a: 'x' },
      requireConfirmation: 'yes',
    });
    expect(cfg.minRole).toBe('admin');
    expect(cfg.timeoutMs).toBeUndefined();
    expect(cfg.params).toBeUndefined();
    expect(cfg.requireConfirmation).toBe(true);
  });

  it('S-26: SELECT … INTO legt eine Tabelle an', () => {
    expect(schreibtSql('SELECT * INTO neu FROM k')).toBe(true);
  });

  it('S-33: Leerzeichen und das scope-lose elements zählen als Seitenwert', () => {
    const cfg = actionConfigSchema.parse({
      nodes: [
        { type: 'start', id: 'start', position: { x: 0, y: 0 } },
        {
          type: 'upsert_record',
          id: 'n1',
          position: { x: 0, y: 1 },
          collection: 'c',
          recordKey: 'k',
          data: { a: '${ page.PAGE_ID}', b: '${elements.formular.values.x}' },
        },
      ],
      edges: [],
    });
    expect(pageStateUsedBy(cfg)).toEqual(['elements.formular', 'page.PAGE_ID']);
  });
});
