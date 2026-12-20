import {
  ABFRAGE_ELEMENTE_VORGABE,
  ABFRAGE_SEITEN_VORGABE,
  ABFRAGE_TAKT_VORGABE_S,
  ABFRAGE_UEBERLAPPUNG_VORGABE_S,
  ABFRAGE_ZONE_VORGABE,
  workflowPollTriggerSchema,
  type PollDelivery,
  type PollFirstRun,
  type PollStateKind,
} from '@morfira/zod-schemas';

/**
 * The form of the poll trigger (ADR 0445) as text fields — and the conversion into the
 * declaration that the server checks (`workflowPollTriggerSchema`). Pure, so that round trip and check
 * are testable without a UI.
 */
export interface AbfrageFormular {
  appId: string;
  httpConnectorId: string;
  operation: string;
  params: Record<string, string>;
  intervalSeconds: string;
  delivery: PollDelivery;
  firstRun: PollFirstRun;
  maxItems: string;
  maxPages: string;
  kind: PollStateKind;
  field: string;
  param: string;
  idField: string;
  overlapSeconds: string;
  timeZone: string;
  deltaPath: string;
  deltaParam: string;
}

export function leeresAbfrageFormular(): AbfrageFormular {
  return {
    appId: '',
    httpConnectorId: '',
    operation: '',
    params: {},
    intervalSeconds: String(ABFRAGE_TAKT_VORGABE_S),
    delivery: 'item',
    firstRun: 'from_now',
    maxItems: String(ABFRAGE_ELEMENTE_VORGABE),
    maxPages: String(ABFRAGE_SEITEN_VORGABE),
    kind: 'timestamp',
    field: '',
    param: '',
    idField: '',
    overlapSeconds: String(ABFRAGE_UEBERLAPPUNG_VORGABE_S),
    timeZone: ABFRAGE_ZONE_VORGABE,
    deltaPath: '@odata.deltaLink',
    deltaParam: '',
  };
}

const text = (v: unknown, vorgabe = ''): string =>
  typeof v === 'string' ? v : typeof v === 'number' ? String(v) : vorgabe;

/** A saved declaration into the form — unknown things fall back to the default. */
export function abfrageFormularAus(raw: unknown): AbfrageFormular {
  const leer = leeresAbfrageFormular();
  if (!raw || typeof raw !== 'object') return leer;
  const r = raw as Record<string, unknown>;
  const state = (r['state'] && typeof r['state'] === 'object' ? r['state'] : {}) as Record<
    string,
    unknown
  >;
  const kind = state['kind'];
  const params =
    r['params'] && typeof r['params'] === 'object'
      ? Object.fromEntries(
          Object.entries(r['params'] as Record<string, unknown>).map(([k, v]) => [k, text(v)])
        )
      : {};
  return {
    appId: text(r['appId']),
    httpConnectorId: text(r['httpConnectorId']),
    operation: text(r['operation']),
    params,
    intervalSeconds: text(r['intervalSeconds'], leer.intervalSeconds),
    delivery: r['delivery'] === 'batch' ? 'batch' : 'item',
    firstRun: r['firstRun'] === 'all' ? 'all' : 'from_now',
    maxItems: text(r['maxItems'], leer.maxItems),
    maxPages: text(r['maxPages'], leer.maxPages),
    kind: kind === 'delta' || kind === 'seen_ids' ? kind : 'timestamp',
    field: text(state['field']),
    param: text(state['param']),
    idField: text(state['idField']),
    overlapSeconds: text(state['overlapSeconds'], leer.overlapSeconds),
    timeZone: text(state['timeZone'], leer.timeZone),
    deltaPath: text(state['deltaPath'], leer.deltaPath),
    deltaParam: text(state['deltaParam']),
  };
}

const zahl = (v: string): number | string => {
  const t = v.trim();
  return /^\d+$/.test(t) ? Number(t) : t;
};

/**
 * The form as a declaration. Empty values drop out (the schema default applies); numbers as numbers. The
 * marker parameter is never under `params` at the same time — the trigger sets that.
 */
export function abfrageKonfigAus(f: AbfrageFormular): Record<string, unknown> {
  const marke = f.kind === 'timestamp' ? f.param : f.kind === 'delta' ? f.deltaParam : '';
  const params = Object.fromEntries(
    Object.entries(f.params).filter(([k, v]) => v.trim() !== '' && k !== marke)
  );
  const state =
    f.kind === 'timestamp'
      ? {
          kind: 'timestamp',
          field: f.field.trim(),
          param: f.param,
          idField: f.idField.trim(),
          ...(f.overlapSeconds.trim() ? { overlapSeconds: zahl(f.overlapSeconds) } : {}),
          ...(f.timeZone.trim() ? { timeZone: f.timeZone.trim() } : {}),
        }
      : f.kind === 'delta'
        ? {
            kind: 'delta',
            deltaPath: f.deltaPath.trim(),
            ...(f.deltaParam ? { deltaParam: f.deltaParam } : {}),
          }
        : { kind: 'seen_ids', idField: f.idField.trim() };
  return {
    ...(f.appId ? { appId: Number(f.appId) } : {}),
    ...(f.httpConnectorId ? { httpConnectorId: Number(f.httpConnectorId) } : {}),
    operation: f.operation,
    ...(Object.keys(params).length > 0 ? { params } : {}),
    ...(f.intervalSeconds.trim() ? { intervalSeconds: zahl(f.intervalSeconds) } : {}),
    delivery: f.delivery,
    firstRun: f.firstRun,
    ...(f.maxItems.trim() ? { maxItems: zahl(f.maxItems) } : {}),
    ...(f.maxPages.trim() ? { maxPages: zahl(f.maxPages) } : {}),
    state,
  };
}

/** The schema's first finding as `path: message` — or `null` if the declaration is fine. */
export function abfrageSchemaFehler(konfig: Record<string, unknown>): string | null {
  const r = workflowPollTriggerSchema.safeParse(konfig);
  if (r.success) return null;
  const i = r.error.issues[0];
  return i ? `${i.path.join('.')}: ${i.message}` : 'invalid';
}
