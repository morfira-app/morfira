import { findApiSources } from '@morfira/builder-shared';
import { findConnectorOperation, stufenGrund } from '@morfira/zod-schemas';

import { AppError } from '../../middleware/error-handler.js';

import { istOperationsQuelle } from '../data-sources/sources/api-operation.js';
import { protokolliereAufruf } from './aufruf-protokoll.js';
import { sichtbareConnectoren } from './operation-stufe.js';
import { loadHttpConnector } from './service.js';

/**
 * **Which data source an agent may have executed** (ADR 0446 § 4, check H1).
 *
 * An agent can have a data source executed not only via `test_data_source`, but via every
 * tool that resolves a page or an element: `debug_resolve_page` (also via MCP building, kind
 * "prüfen" (check)) and the released views (`query_view` of the user assistant, MCP
 * `apps_query_view`). The sources there are written by whoever builds — an agent too. Without a check an agent
 * could thus read freely on a connector that offers only declared operations, via a detour, or send
 * with its own headers and body.
 *
 * **One rule for all these paths** (`pruefeQuelleFuerAgent`):
 *  - A **free** `api` source runs only if it reads like the test run (`freieQuelleGrund`):
 *    `GET`, no body, no own headers, no `${secret:…}`, with a connector only a relative
 *    path — **and** only on a connector **without** operations.
 *  - An **operations** source runs only if the operation reads according to `stufenGrund`.
 *  - Other sources (records, SQL — already read-only) run as before.
 * What may not, is skipped and named, not silently left empty. What runs over the free path
 * is in the connector call log (`freier_pfad`, without path).
 */

export type AgentenQuellenGrund =
  /** A `${secret:…}` in the source — secrets belong in the connector. */
  | 'geheimnis'
  /** A method other than `GET`. */
  | 'nicht_get'
  /** A body. */
  | 'koerper'
  /** Own headers (sign-in and default headers come from the connector). */
  | 'kopfzeilen'
  /** With a connector an absolute address instead of a relative path. */
  | 'absolut'
  /** A free path on a connector that declares operations. */
  | 'freier_pfad_an_operationen'
  /** An operation that does not only read (or cannot be determined). */
  | 'operation_nicht_lesend';

/**
 * Does a free source read the way an agent may have it executed? `null` = yes, otherwise the reason.
 * Pure — the same rule as `assertLesenderProbelauf` (`test_data_source`), which uses it.
 */
export function freieQuelleGrund(ds: Record<string, unknown>): AgentenQuellenGrund | null {
  if (JSON.stringify(ds).includes('${secret:')) return 'geheimnis';
  if (ds['type'] !== 'api') return null;
  const methode = ds['method'];
  if (methode !== undefined && String(methode).toUpperCase() !== 'GET') return 'nicht_get';
  if (ds['body'] !== undefined) return 'koerper';
  const kopf = ds['headers'];
  const kopfLeer =
    kopf === undefined ||
    kopf === null ||
    (typeof kopf === 'object' && !Array.isArray(kopf) && Object.keys(kopf).length === 0);
  if (!kopfLeer) return 'kopfzeilen';
  if (ds['httpConnectorId'] != null) {
    const pfad = typeof ds['endpoint'] === 'string' ? ds['endpoint'].trim() : '';
    // A scheme (`https:`, `javascript:` …) or a protocol-relative path (`//host`, `\\host`)
    // would be an address of its own — with the connector only a path under its base is allowed.
    if (/^[a-z][a-z0-9+.-]*:/i.test(pfad) || /^[\\/]{2}/.test(pfad)) return 'absolut';
  }
  return null;
}

export type AgentenQuellenEntscheid =
  | {
      erlaubt: true;
      /**
       * For the free path on a connector: call after executing so that the call is in the
       * log (without path). Otherwise it is missing — operations sources log by themselves.
       */
      nachher?: (ausgang: { ok: boolean; dauerMs: number; zeilen?: number }) => void;
    }
  | { erlaubt: false; grund: AgentenQuellenGrund };

/**
 * May an agent have this data source executed? `werkzeug` names the path for the log.
 * A connector that cannot be loaded is not decided on here — the source then fails
 * by itself with its message.
 */
export async function pruefeQuelleFuerAgent(
  ds: unknown,
  appId: number,
  werkzeug: string
): Promise<AgentenQuellenEntscheid> {
  if (!ds || typeof ds !== 'object' || Array.isArray(ds)) return { erlaubt: true };
  const quelle = ds as Record<string, unknown>;
  // Records and SQL read only anyway (record store, `assertReadOnly`) — unchanged.
  if (quelle['type'] !== 'api') return { erlaubt: true };
  const id = quelle['httpConnectorId'];
  if (istOperationsQuelle(quelle)) {
    if (typeof id !== 'number') return { erlaubt: true };
    let connector;
    try {
      connector = await loadHttpConnector(appId, id, { activeOnly: true });
    } catch {
      return { erlaubt: true };
    }
    const op = findConnectorOperation(connector.config, String(quelle['operation']));
    const grund = stufenGrund({
      isActive: connector.isActive,
      operation: op,
      defaultHeaders: connector.config.defaultHeaders,
      baseUrl: connector.config.baseUrl,
    });
    return grund === null ? { erlaubt: true } : { erlaubt: false, grund: 'operation_nicht_lesend' };
  }
  const grund = freieQuelleGrund(quelle);
  if (grund) return { erlaubt: false, grund };
  if (typeof id !== 'number') return { erlaubt: true };
  let connector;
  try {
    connector = await loadHttpConnector(appId, id, { activeOnly: false });
  } catch {
    return { erlaubt: true };
  }
  if ((connector.config.operations ?? []).length > 0) {
    return { erlaubt: false, grund: 'freier_pfad_an_operationen' };
  }
  return {
    erlaubt: true,
    nachher: ({ ok, dauerMs, zeilen }) =>
      protokolliereAufruf({
        appId,
        connectorId: connector.id,
        connector: connector.name,
        operation: '',
        wirkung: 'read',
        methode: 'GET',
        herkunft: { quelle: 'freier_pfad', werkzeug },
        ergebnis: ok ? 'ok' : 'fehler',
        dauerMs,
        ...(zeilen !== undefined ? { zeilen, ergebnisArt: 'zeilen' as const } : {}),
      }),
  };
}

/** The sentence for a skipped source — to the agent (English, like the tool texts). */
export function agentenQuellenSatz(grund: AgentenQuellenGrund): string {
  switch (grund) {
    case 'geheimnis':
      return 'skipped for agents: the source contains a ${secret:…} reference';
    case 'nicht_get':
      return 'skipped for agents: an api source is run for an agent with GET only';
    case 'koerper':
      return 'skipped for agents: an api source with a request body is not run for an agent';
    case 'kopfzeilen':
      return 'skipped for agents: an api source with its own headers is not run for an agent';
    case 'absolut':
      return 'skipped for agents: with a connector the endpoint must be a relative path';
    case 'freier_pfad_an_operationen':
      return 'skipped for agents: this connector declares operations — a free path is not run; use a reading operation as the source';
    default:
      return 'skipped for agents: the operation does not only read';
  }
}

/** JSON with sorted keys — the same source should look the same, regardless of order. */
function gleichgestellt(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(gleichgestellt).join(',')}]`;
  if (v && typeof v === 'object')
    return `{${Object.keys(v as object)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${gleichgestellt((v as Record<string, unknown>)[k])}`)
      .join(',')}}`;
  return JSON.stringify(v) ?? 'null';
}

/**
 * **Report sources that an agent writes** (ADR 0448, correction round Klein 4): a report
 * is rendered not only on click, but also in a human's scheduled workflow
 * (`render_report`) — without a human and without the lock of the agent tools. That is why for every
 * **new or changed** `api` source that an agent writes into a report, the same rule applies on saving
 * as on execution by an agent (`pruefeQuelleFuerAgent`). Only the
 * method other than `GET` is excepted: it has its own follow-up question with a code (`SENDEN`, ADR 0443), via MCP none at
 * all. A source saved unchanged stays editable.
 */
export async function assertBerichtsQuellenFuerAgent(
  neu: unknown,
  alt: unknown,
  appId: number,
  werkzeug: string
): Promise<void> {
  const bestand = new Set(findApiSources(alt ?? null).map(gleichgestellt));
  const neue = findApiSources(neu).filter((ds) => !bestand.has(gleichgestellt(ds)));
  // A connector that the app may not see (foreign app, instance-wide without approval) would silently yield an empty block on
  // rendering — reject on saving, as the binding does for workflows
  // (post-acceptance round 3; the same view as `loadHttpConnector`).
  const ids = neue
    .map((ds) => ds['httpConnectorId'])
    .filter((id): id is number => typeof id === 'number');
  if (ids.length > 0) {
    const sichtbar = await sichtbareConnectoren(appId);
    const fremd = [...new Set(ids)].filter((id) => !sichtbar.has(id));
    if (fremd.length > 0) {
      throw new AppError(
        400,
        'BAD_REQUEST',
        `A data source in this report uses connector ${fremd.join(', ')}, which app ${appId} cannot see (neither its own nor granted to it) — it would render empty.`
      );
    }
  }
  for (const ds of neue) {
    const e = await pruefeQuelleFuerAgent(ds, appId, werkzeug);
    if (!e.erlaubt && e.grund !== 'nicht_get') {
      throw new AppError(
        400,
        'BAD_REQUEST',
        `A data source in this report is not one an agent may run (${agentenQuellenSatz(e.grund)}) — a scheduled workflow renders reports without a human. Use a reading operation of the connector.`
      );
    }
  }
}
