import type { Pool, PoolClient } from 'pg';
import { nachweisSetzen } from './records/daten-lauf.js';
import { compileStylesheet } from './stylesheet-compile.js';
import {
  mitLautDatei,
  planImportDeactivations,
  fundstelleText,
  ungueltigeWebhookDeklaration,
  ungueltigeKontoDeklaration,
  ungueltigeConnectorKonfigurationen,
  type ImportDeactivation,
  type ImportOrigin,
} from './import-vertrauen.js';
import {
  BESTANDTEIL_BETREIBER_VARIABLEN,
  bestandteilDefinition,
  connectorOperationsSchema,
  deriveDbSchemaName,
  newAppSlugSchema,
  ohneLeereWebhookDeklaration,
  rowAccessActive,
  type AppBundle,
  type BestandteilSchluessel,
  type CollectionRowAccess,
  type CollectionSchemaInput,
} from '@morfira/zod-schemas';
import { pool } from '../db/pool.js';
import { ALL_ROWS, runWithRowScope } from '../db/row-scope.js';
import { zeilenregelnHindernis } from './records/zeilenregeln.js';
import { merkeBestandteil } from './bestandteile.js';
import {
  aktuelleVariablen,
  sichereLayouts,
  sichereRechte,
  stelleLayoutsWiederHer,
  stelleRechteWiederHer,
  variablenFuerAuslieferung,
  type ErhaltBericht,
  type HebenGeloescht,
} from './stand-erhalten.js';
import { writeVersionSnapshot } from './config-versioning.js';
import { AppError } from '../middleware/error-handler.js';
import { grantOwnerRole } from '../middleware/rbac.js';
import { fachrollenFuerBuendel, uebernimmFachrollen } from './fachrollen.js';
import { grantUsedGlobalConnectors } from './connector-grants.js';
import {
  assertConnectorCallsResolvable,
  assertOperationSourcesResolvable,
  quellenDerElemente,
  type FundOrt,
} from './http-connectors/operation-refs.js';
import { grantUsedGlobalLlms } from './ai/llm-grants.js';
import { ensureAppSchema, uniqueDbSchemaName } from './app-schema.js';
import { applyCollectionSchemas, ensureCollectionTables } from './records/ddl.js';
import {
  collectionMetaFields,
  collectionMetaJson,
  type CollectionMetaRaw,
} from './records/collection-meta.js';
import { syncSavedQueries } from './records/saved-queries.js';
import { renameInBundle } from './records/collection-rename.js';
import {
  buendelFuerApp,
  type ImportPathRewrite,
  type ImportSchemaRewrite,
} from './buendel-uebersetzen.js';
import { entferneUnfertigeApp } from './app-aufraeumen.js';
import { RecordValidationError } from './records/record-schema.js';
import { checkSampleRow, DroppedValues } from './beispieldaten.js';
import { instanzHeute, markiereDemo } from './records/demo-daten.js';
import {
  columnIdent,
  prepareRow,
  requireCollectionTable,
  toRecordError,
} from './records/collection-table.js';
import { logger } from '../logger.js';
import {
  loeseVerbindungen,
  sichereVerbindungen,
  uebertrageVerbindungen,
} from './http-connectors/oauth2-user.js';
import {
  pruefeUebertrageneVerbindungen,
  widerrufeBeendete,
} from './http-connectors/oauth2-user-verbinden.js';
import { ohneUnbekannteSeitenIcons } from './seiten-icon.js';

// ── Pure remap helpers (exported for testing) ──────────────────────────────────
// All operate on plain objects + a mapping function, so they work in both directions:
// export passes id→index / id→name, import passes index→newId / name→newId.

type IdMap = (id: number) => number | undefined;

/** Remaps `layout.items[].elementId` through `map`; unmapped items are left untouched. */
export function layoutRemap(layout: unknown, map: IdMap): Record<string, unknown> {
  const l = (layout && typeof layout === 'object' ? layout : {}) as Record<string, unknown>;
  const items = Array.isArray(l['items']) ? l['items'] : [];
  return {
    ...l,
    items: items.map((it) => {
      const item = it as Record<string, unknown>;
      const eid = item['elementId'];
      const mapped = typeof eid === 'number' ? map(eid) : undefined;
      return mapped !== undefined ? { ...item, elementId: mapped } : item;
    }),
  };
}

/** Remaps a container's `config.children` (element id array) through `map`. */
export function childrenRemap(children: unknown, map: IdMap): number[] | undefined {
  if (!Array.isArray(children)) return undefined;
  return children
    .map((c) => (typeof c === 'number' ? map(c) : undefined))
    .filter((x): x is number => x !== undefined);
}

/**
 * Remaps **all** child-element references in an element config through `map` (id↔index): the
 * top-level `children` (container/dialog) plus the nested `tabs[].children` and `steps[].children`
 * (tabs/wizard). Returns a shallow copy with the remapped arrays; other keys are untouched.
 */
export function remapElementChildren(
  config: Record<string, unknown>,
  map: IdMap
): Record<string, unknown> {
  const out = { ...config };
  const top = childrenRemap(out['children'], map);
  if (top) out['children'] = top;
  for (const key of ['tabs', 'steps']) {
    const arr = out[key];
    if (!Array.isArray(arr)) continue;
    out[key] = arr.map((item) => {
      if (item && typeof item === 'object') {
        const remapped = childrenRemap((item as Record<string, unknown>)['children'], map);
        if (remapped) return { ...(item as Record<string, unknown>), children: remapped };
      }
      return item;
    });
  }
  return out;
}

/**
 * Maps the connector-bearing step array of an action config, regardless of shape: the graph model
 * keys it `nodes`, legacy configs `steps`. The same key is written back.
 */
function mapStepArray(
  config: Record<string, unknown>,
  transform: (step: Record<string, unknown>) => Record<string, unknown>
): Record<string, unknown> {
  const key = Array.isArray(config['nodes'])
    ? 'nodes'
    : Array.isArray(config['steps'])
      ? 'steps'
      : null;
  if (!key) return config;
  return {
    ...config,
    [key]: (config[key] as unknown[]).map((s) => transform(s as Record<string, unknown>)),
  };
}

/**
 * Report references travel by name (`_reportName`), like connectors: `render_report.reportId` and
 * `pdf-preview.reportId` are identifiers of this instance. Until 2026-10 the bare number traveled —
 * after an import or a version return the invoice button pointed at a foreign report or at none
 * at all. Without a match the identifier is dropped instead of pointing at something foreign.
 */
function reportIdToNameIn(
  holder: Record<string, unknown>,
  reportIdToName: ((id: number) => string | undefined) | undefined
): Record<string, unknown> {
  if (!reportIdToName || typeof holder['reportId'] !== 'number') return holder;
  const name = reportIdToName(holder['reportId'] as number);
  const rest = { ...holder };
  delete rest['reportId'];
  return name ? { ...rest, _reportName: name } : rest;
}

function reportNameToIdIn(
  holder: Record<string, unknown>,
  reportNameToId: ((name: string) => number | undefined) | undefined
): Record<string, unknown> {
  if (!reportNameToId || typeof holder['_reportName'] !== 'string') return holder;
  const id = reportNameToId(holder['_reportName'] as string);
  const rest = { ...holder };
  delete rest['_reportName'];
  return id !== undefined ? { ...rest, reportId: id } : rest;
}

/** Element-Config (`pdf-preview`): `reportId` ↔ `_reportName`. */
export function configReportToName(
  config: Record<string, unknown>,
  reportIdToName: (id: number) => string | undefined
): Record<string, unknown> {
  return reportIdToNameIn(config, reportIdToName);
}

export function configReportToId(
  config: Record<string, unknown>,
  reportNameToId: (name: string) => number | undefined
): Record<string, unknown> {
  return reportNameToIdIn(config, reportNameToId);
}

/** Action `query` steps/nodes: connectorId (db id) → `_connectorName` (transfer field). */
export function actionConnectorsToNames(
  config: Record<string, unknown>,
  idToName: (id: number) => string | undefined,
  httpIdToName: (id: number) => string | undefined,
  /** `render_report.reportId` → `_reportName` (without it the identifier stays, as before). */
  reportIdToName?: (id: number) => string | undefined
): Record<string, unknown> {
  return mapStepArray(config, (step) => {
    if (step['type'] === 'render_report') return reportIdToNameIn(step, reportIdToName);
    if (step['type'] === 'query' && typeof step['connectorId'] === 'number') {
      const name = idToName(step['connectorId'] as number);
      const rest = { ...step };
      delete rest['connectorId'];
      return name ? { ...rest, _connectorName: name } : rest;
    }
    // `http_request` and `knowledge_check` steps carry their connector as `httpConnectorId`.
    // Without this translation the export writes the bare number into the bundle, and the import
    // leaves it as it is — the app then points at an arbitrary connector or at none.
    // That is why it applies to **every** step with an identifier, not per type.
    if (typeof step['httpConnectorId'] === 'number') {
      const name = httpIdToName(step['httpConnectorId'] as number);
      const rest = { ...step };
      delete rest['httpConnectorId'];
      return name ? { ...rest, _httpConnectorName: name } : rest;
    }
    return step;
  });
}

/** Reverse: `_connectorName` → connectorId (new db id). */
export function actionConnectorsToIds(
  config: Record<string, unknown>,
  nameToId: (name: string) => number | undefined,
  httpNameToId: (name: string) => number | undefined,
  reportNameToId?: (name: string) => number | undefined
): Record<string, unknown> {
  return mapStepArray(config, (step) => {
    if (typeof step['_reportName'] === 'string') return reportNameToIdIn(step, reportNameToId);
    if (typeof step['_connectorName'] === 'string') {
      const id = nameToId(step['_connectorName'] as string);
      const rest = { ...step };
      delete rest['_connectorName'];
      return id !== undefined ? { ...rest, connectorId: id } : rest;
    }
    if (typeof step['_httpConnectorName'] === 'string') {
      const id = httpNameToId(step['_httpConnectorName'] as string);
      const rest = { ...step };
      delete rest['_httpConnectorName'];
      return id !== undefined ? { ...rest, httpConnectorId: id } : rest;
    }
    return step;
  });
}

/** Element `data_source.connectionId` → `_connectorName`. */
export function dataSourceConnectorToName(
  ds: Record<string, unknown> | null,
  idToName: (id: number) => string | undefined
): Record<string, unknown> | null {
  if (!ds) return null;
  if (typeof ds['connectionId'] === 'number') {
    const name = idToName(ds['connectionId'] as number);
    const rest = { ...ds };
    delete rest['connectionId'];
    return name ? { ...rest, _connectorName: name } : rest;
  }
  return ds;
}

/** Reverse for element data sources. */
export function dataSourceConnectorToId(
  ds: Record<string, unknown> | null,
  nameToId: (name: string) => number | undefined
): Record<string, unknown> | null {
  if (!ds) return null;
  if (typeof ds['_connectorName'] === 'string') {
    const id = nameToId(ds['_connectorName'] as string);
    const rest = { ...ds };
    delete rest['_connectorName'];
    return id !== undefined ? { ...rest, connectionId: id } : rest;
  }
  return ds;
}

/**
 * Check the data sources with an operation of a freshly imported app against their connectors (ADR
 * 0443) — `IMPORT_FAILED` with the location. Grants for instance-wide connectors are created by the
 * import itself (ADR 0222); they count as granted.
 */
async function importQuellenPruefen(client: PoolClient, appId: number): Promise<void> {
  const [elemente, fragmente, berichte] = await Promise.all([
    client.query<{
      id: number;
      ref_name: string | null;
      element_type: string;
      config: unknown;
      data_source: unknown;
      seite: string | null;
    }>(
      `SELECT e.id, e.ref_name, e.element_type, e.config, e.data_source, p.slug AS seite
         FROM app.application_page_element e
         LEFT JOIN app.application_page p ON p.id = e.page_id
        WHERE e.app_id = $1`,
      [appId]
    ),
    client.query<{ name: string; config: unknown }>(
      'SELECT name, config FROM app.application_fragment WHERE app_id = $1',
      [appId]
    ),
    client.query<{ name: string; config: unknown }>(
      'SELECT name, config FROM app.application_report WHERE app_id = $1',
      [appId]
    ),
  ]);
  const seiteVon = new Map(elemente.rows.map((e) => [e.id, e.seite]));
  const entries = [
    ...quellenDerElemente(elemente.rows),
    ...quellenDerElemente(
      fragmente.rows.map((f) => ({ id: `fragment:${f.name}`, ref_name: f.name, config: f.config }))
    ),
    ...quellenDerElemente(
      berichte.rows.map((r) => ({ id: `report:${r.name}`, ref_name: r.name, config: r.config }))
    ),
  ];
  // The location of the finding: page, fragment or report (acceptance).
  const ortVon = (ziel: number | string | undefined): FundOrt | undefined => {
    if (typeof ziel === 'string')
      return ziel.startsWith('fragment:')
        ? { art: 'fragment', name: ziel.slice('fragment:'.length) }
        : { art: 'report', name: ziel.slice('report:'.length) };
    const seite = ziel === undefined ? undefined : seiteVon.get(ziel);
    return seite ? { art: 'page', name: seite } : undefined;
  };
  await assertOperationSourcesResolvable(entries, appId, {
    db: client,
    code: 'IMPORT_FAILED',
    freigabenAnnehmen: true,
    ortVon,
    // The confirmation “reads via POST” does not travel (second round N1) — the source arrives but
    // sends nothing until a human confirms here; the problems panel names it.
    ausser: ['problems.operationSourcePostUnconfirmed'],
  });
}

/**
 * The confirmation “this POST only reads” (`readConfirmed`, ADR 0443 § 3) applies to **the human of
 * this instance** who gave it — it never travels along (ADR 0444, second round N1). Stripped on export
 * to the outside (file, template, package, Git) and on import of any bundle; kept only where an own
 * state of the same app comes back (version restore, undoing a build run, factory state).
 */
export function ohneLeseBestaetigung(config: unknown): unknown {
  const c = config as { operations?: unknown } | null;
  if (!c || typeof c !== 'object' || !Array.isArray(c.operations)) return config;
  return {
    ...(c as object),
    operations: (c.operations as unknown[]).map((o) => {
      if (!o || typeof o !== 'object' || !('readConfirmed' in o)) return o;
      const rest = { ...(o as Record<string, unknown>) };
      delete rest['readConfirmed'];
      return rest;
    }),
  };
}

/** A bundle for the **outside** (download, template, package, Git): without read confirmations (N1). */
export function buendelFuerAussen(bundle: AppBundle): AppBundle {
  return {
    ...bundle,
    ...(bundle.httpConnectors
      ? {
          httpConnectors: bundle.httpConnectors.map((c) => ({
            ...c,
            config: ohneLeseBestaetigung(c.config) as typeof c.config,
          })),
        }
      : {}),
  };
}

/** Element `data_source.httpConnectorId` (api source) → `_httpConnectorName` (transfer field). */
export function dataSourceHttpConnectorToName(
  ds: Record<string, unknown> | null,
  idToName: (id: number) => string | undefined
): Record<string, unknown> | null {
  if (!ds) return null;
  if (typeof ds['httpConnectorId'] === 'number') {
    const name = idToName(ds['httpConnectorId'] as number);
    const rest = { ...ds };
    delete rest['httpConnectorId'];
    return name ? { ...rest, _httpConnectorName: name } : rest;
  }
  return ds;
}

/** Reverse: `_httpConnectorName` → `httpConnectorId` (new db id). */
export function dataSourceHttpConnectorToId(
  ds: Record<string, unknown> | null,
  nameToId: (name: string) => number | undefined
): Record<string, unknown> | null {
  if (!ds) return null;
  if (typeof ds['_httpConnectorName'] === 'string') {
    const id = nameToId(ds['_httpConnectorName'] as string);
    const rest = { ...ds };
    delete rest['_httpConnectorName'];
    return id !== undefined ? { ...rest, httpConnectorId: id } : rest;
  }
  return ds;
}

// Action references in element configs (bundle transport): moved into a pure, DB-free module
// so that the fragment render resolution (services/fragments.ts) can reuse `elementActionsToIds`
// without pulling `db/pool.js` into a pure module. app-transfer re-exports for existing imports/tests.
import { elementActionsToNames, elementActionsToIds } from './element-action-refs.js';
import { qualifiedFragmentActionName, fragmentActionNames } from './fragments.js';
import { hashCode } from './js-functions.js';
export { elementActionsToNames, elementActionsToIds };
export type { ImportPathRewrite, ImportSchemaRewrite };

/** Full data-source remap for transfer: SQL `connectionId` + HTTP `httpConnectorId` → natural names. */
export function dataSourceToTransfer(
  ds: Record<string, unknown> | null,
  sqlIdToName: (id: number) => string | undefined,
  httpIdToName: (id: number) => string | undefined
): Record<string, unknown> | null {
  return dataSourceHttpConnectorToName(dataSourceConnectorToName(ds, sqlIdToName), httpIdToName);
}

/**
 * `config.imageConnectorId` ↔ `_imageConnectorName` (ADR 0129, finding L13).
 *
 * The **data source** of an element has always traveled by natural names (see above) — the
 * **config** did not. The image element (ADR 0118), however, carries its connector exactly there. When
 * an app version was restored on 2026-09-03, the TMDb card afterwards pointed correctly at the
 * new connector 81, but the poster still at 74, which no longer existed: the image silently stopped
 * loading. A restore is not a rewind but a rebuild — every identifier is new afterwards,
 * and whatever is not remapped points into the void.
 */
export function configImageConnectorToName(
  config: Record<string, unknown>,
  idToName: (id: number) => string | undefined
): Record<string, unknown> {
  if (typeof config['imageConnectorId'] !== 'number') return config;
  const name = idToName(config['imageConnectorId'] as number);
  const rest = { ...config };
  delete rest['imageConnectorId'];
  return name ? { ...rest, _imageConnectorName: name } : rest;
}

/** Return path: `_imageConnectorName` → fresh `imageConnectorId`. */
export function configImageConnectorToId(
  config: Record<string, unknown>,
  nameToId: (name: string) => number | undefined
): Record<string, unknown> {
  if (typeof config['_imageConnectorName'] !== 'string') return config;
  const id = nameToId(config['_imageConnectorName'] as string);
  const rest = { ...config };
  delete rest['_imageConnectorName'];
  // Without a match the field is dropped: an image without a connector shows nothing — better than one
  // that points at a foreign identifier and fetches the bytes of another service.
  return id !== undefined ? { ...rest, imageConnectorId: id } : rest;
}

/**
 * Option values of a form field can carry a **data source of their own**
 * (`config.fields[].optionsSource.source`, A7) — and it can name an HTTP connector.
 *
 * That puts it at a place the transfer did not know until now: not in the element's
 * `data_source`, but deep inside its config. Without translation `_httpConnectorName` traveled
 * unchanged into the target instance, the source found no connector, and the select field
 * stayed **empty** — a SELECT without entries, while route and configuration looked right. Exactly
 * the case ADR 0156 warns about: “a forgotten mapper would be exactly the
 * fixed bug.”
 *
 * Deliberately the same form as `configImageConnectorToId`: without a match the field is dropped, instead of
 * pointing at a foreign identifier and fetching the data of another service.
 */
function mapFieldOptionSources(
  config: Record<string, unknown>,
  abbilden: (quelle: Record<string, unknown>) => Record<string, unknown> | null
): Record<string, unknown> {
  const felder = config['fields'];
  if (!Array.isArray(felder)) return config;
  let veraendert = false;
  const neu = felder.map((f) => {
    const feld = asRecord(f);
    const os = asRecordOrNull(feld['optionsSource']);
    const quelle = os ? asRecordOrNull(os['source']) : null;
    if (!os || !quelle) return f;
    const abgebildet = abbilden(quelle);
    veraendert = true;
    return { ...feld, optionsSource: { ...os, source: abgebildet } };
  });
  return veraendert ? { ...config, fields: neu } : config;
}

/** Export: connector identifiers of the field sources → natural names. */
export function configFieldOptionSourcesToNames(
  config: Record<string, unknown>,
  sqlIdToName: (id: number) => string | undefined,
  httpIdToName: (id: number) => string | undefined
): Record<string, unknown> {
  return mapFieldOptionSources(config, (q) => dataSourceToTransfer(q, sqlIdToName, httpIdToName));
}

/** Import: natural names → fresh identifiers of the target instance. */
export function configFieldOptionSourcesToIds(
  config: Record<string, unknown>,
  sqlNameToId: (name: string) => number | undefined,
  httpNameToId: (name: string) => number | undefined
): Record<string, unknown> {
  return mapFieldOptionSources(config, (q) => dataSourceFromTransfer(q, sqlNameToId, httpNameToId));
}

/**
 * Fragment configs translate their connector references like page elements (ADR 0062, addendum).
 *
 * Since B8 fragments traveled **raw**: a page element carries its connector in the bundle as
 * `_httpConnectorName`, a fragment element kept the identifier of the instance it was exported
 * from. In the Core console bundle this left `httpConnectorId: 50` — on a production instance
 * `core-admin` has identifier 143, and five pages (sources, rules, event rules, channels, contacts)
 * reported “HTTP connector 50 not found”. ADR 0062 had postponed exactly this remap.
 *
 * Translated are the data source and image connector of every fragment element and, on export, the
 * connector steps of the fragment actions (on import they stay names: the template in the fragment
 * is never executed, the materialized `<fragment>::<action>` gets its identifiers there).
 * The action references of the elements travel by name anyway and are bound at render time.
 */
export function fragmentConfigToTransfer(
  config: Record<string, unknown>,
  sqlIdToName: (id: number) => string | undefined,
  httpIdToName: (id: number) => string | undefined,
  reportIdToName?: (id: number) => string | undefined
): Record<string, unknown> {
  const out = mapFragmentElements(config, (el) => ({
    ...el,
    config: configFieldOptionSourcesToNames(
      reportIdToNameIn(
        configImageConnectorToName(asRecord(el['config']), httpIdToName),
        reportIdToName
      ),
      sqlIdToName,
      httpIdToName
    ),
    data_source: dataSourceToTransfer(asRecordOrNull(el['data_source']), sqlIdToName, httpIdToName),
  }));
  if (!Array.isArray(config['actions'])) return out;
  return {
    ...out,
    actions: (config['actions'] as unknown[]).map((a) => {
      const action = asRecord(a);
      return action['config'] && typeof action['config'] === 'object'
        ? {
            ...action,
            config: actionConnectorsToNames(
              asRecord(action['config']),
              sqlIdToName,
              httpIdToName,
              reportIdToName
            ),
          }
        : a;
    }),
  };
}

/** Return path on import: names → fresh identifiers of the target instance (elements only). */
export function fragmentConfigFromTransfer(
  config: Record<string, unknown>,
  sqlNameToId: (name: string) => number | undefined,
  httpNameToId: (name: string) => number | undefined,
  reportNameToId?: (name: string) => number | undefined
): Record<string, unknown> {
  return mapFragmentElements(config, (el) => ({
    ...el,
    config: configFieldOptionSourcesToIds(
      reportNameToIdIn(
        configImageConnectorToId(asRecord(el['config']), httpNameToId),
        reportNameToId
      ),
      sqlNameToId,
      httpNameToId
    ),
    data_source: dataSourceFromTransfer(
      asRecordOrNull(el['data_source']),
      sqlNameToId,
      httpNameToId
    ),
  }));
}

function mapFragmentElements(
  config: Record<string, unknown>,
  transform: (el: Record<string, unknown>) => Record<string, unknown>
): Record<string, unknown> {
  if (!Array.isArray(config['elements'])) return config;
  return {
    ...config,
    elements: (config['elements'] as unknown[]).map((el) =>
      el && typeof el === 'object' ? transform(el as Record<string, unknown>) : el
    ),
  };
}

const asRecord = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};
const asRecordOrNull = (v: unknown): Record<string, unknown> | null =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;

/** Reverse full remap for import: natural names → fresh SQL/HTTP connector ids. */
export function dataSourceFromTransfer(
  ds: Record<string, unknown> | null,
  sqlNameToId: (name: string) => number | undefined,
  httpNameToId: (name: string) => number | undefined
): Record<string, unknown> | null {
  return dataSourceHttpConnectorToId(dataSourceConnectorToId(ds, sqlNameToId), httpNameToId);
}

/** Report `table` blocks' `dataSource` (SQL `connectionId` + HTTP `httpConnectorId`) → natural names. */
export function reportConnectorsToNames(
  config: Record<string, unknown>,
  idToName: (id: number) => string | undefined,
  httpIdToName: (id: number) => string | undefined = () => undefined
): Record<string, unknown> {
  const blocks = Array.isArray(config['blocks'])
    ? (config['blocks'] as Record<string, unknown>[])
    : [];
  return {
    ...config,
    blocks: blocks.map((b) =>
      b['type'] === 'table' && b['dataSource']
        ? {
            ...b,
            dataSource: dataSourceToTransfer(
              b['dataSource'] as Record<string, unknown>,
              idToName,
              httpIdToName
            ),
          }
        : b
    ),
  };
}

/** Reverse for report blocks. */
export function reportConnectorsToIds(
  config: Record<string, unknown>,
  nameToId: (name: string) => number | undefined,
  httpNameToId: (name: string) => number | undefined = () => undefined
): Record<string, unknown> {
  const blocks = Array.isArray(config['blocks'])
    ? (config['blocks'] as Record<string, unknown>[])
    : [];
  return {
    ...config,
    blocks: blocks.map((b) =>
      b['type'] === 'table' && b['dataSource']
        ? {
            ...b,
            dataSource: dataSourceFromTransfer(
              b['dataSource'] as Record<string, unknown>,
              nameToId,
              httpNameToId
            ),
          }
        : b
    ),
  };
}

// ── Export ─────────────────────────────────────────────────────────────────────

interface PageRow {
  id: number;
  slug: string;
  parent_id: number | null;
  meta: unknown;
  sort_order: number;
}
interface ElemRow {
  id: number;
  element_type: string;
  ref_name: string | null;
  config: Record<string, unknown>;
  data_source: Record<string, unknown> | null;
  sort_order: number;
  is_active: boolean;
}

export async function exportApp(appId: number): Promise<AppBundle> {
  const appRes = await pool.query<{ slug: string; name: string; meta: unknown; db_schema: string }>(
    'SELECT slug, name, meta, db_schema FROM app.application WHERE id = $1',
    [appId]
  );
  const app = appRes.rows[0];
  if (!app) throw new AppError(404, 'NOT_FOUND', 'App not found');

  // Stored queries (ADR 0219) in creation order — a query sees only older ones.
  const savedQueries = (
    await pool.query<{ name: string; sql: string; beschreibung: string | null }>(
      'SELECT name, sql, beschreibung FROM app.application_saved_query WHERE app_id = $1 ORDER BY id',
      [appId]
    )
  ).rows.map((q) => ({
    name: q.name,
    sql: q.sql,
    ...(q.beschreibung ? { beschreibung: q.beschreibung } : {}),
  }));
  const [pagesRes, connRes, httpConnRes, actRes, reportRes, varRes, schemaRes] = await Promise.all([
    pool.query<PageRow>(
      'SELECT id, slug, parent_id, meta, sort_order FROM app.application_page WHERE app_id = $1 ORDER BY sort_order',
      [appId]
    ),
    pool.query<{
      id: number;
      name: string;
      type: string;
      config: Record<string, unknown>;
      secret_ref: string | null;
    }>(
      'SELECT id, name, type, config, secret_ref FROM app.application_connector WHERE app_id = $1',
      [appId]
    ),
    pool.query<{
      id: number;
      name: string;
      config: Record<string, unknown>;
      secret_ref: string | null;
      is_active: boolean;
    }>(
      'SELECT id, name, config, secret_ref, is_active FROM app.application_http_connector WHERE app_id = $1',
      [appId]
    ),
    pool.query<{
      id: number;
      name: string;
      description: string | null;
      config: Record<string, unknown>;
    }>('SELECT id, name, description, config FROM app.application_action WHERE app_id = $1', [
      appId,
    ]),
    pool.query<{
      id: number;
      name: string;
      description: string | null;
      config: Record<string, unknown>;
    }>(
      'SELECT id, name, description, config FROM app.application_report WHERE app_id = $1 AND is_active = true',
      [appId]
    ),
    pool.query<{ key: string; value: string; description: string | null; sort_order: number }>(
      'SELECT key, value, description, sort_order FROM app.application_variable WHERE app_id = $1 ORDER BY sort_order, key',
      [appId]
    ),
    pool.query<{
      collection: string;
      fields: unknown;
      key_field: string | null;
      meta: CollectionMetaRaw;
    }>(
      'SELECT collection, fields, key_field, meta FROM app.application_record_schema WHERE app_id = $1 ORDER BY collection',
      [appId]
    ),
  ]);

  // B8: fragments (pure data, no id remap — they reference elements by ref, params by name).
  const fragRes = await pool.query<{ name: string; config: unknown }>(
    'SELECT name, config FROM app.application_fragment WHERE app_id = $1 ORDER BY name',
    [appId]
  );

  // Stored computation rules (ADR 0068). Without them an action with `js_transform` travels into
  // the void — the import created it, and on the first run the function was missing.
  const jsFnRes = await pool.query<{
    name: string;
    description: string | null;
    code: string;
    input_example: unknown;
    timeout_ms: number;
    is_active: boolean;
  }>(
    `SELECT name, description, code, input_example, timeout_ms, is_active
       FROM app.application_js_function WHERE app_id = $1 ORDER BY name`,
    [appId]
  );
  // Actions in fragments: the `<fragment>::<action>` actions materialized on import belong to the
  // fragment (they travel in `fragment.config.actions[]`) and must NOT additionally be exported as
  // top-level actions — otherwise duplicates would arise on re-import.
  const fragActionNames = fragmentActionNames(fragRes.rows);

  // Global connections (migration 107) belong to the instance, not the app — they do NOT travel in the bundle.
  // The remap still needs their names: if an element points at a central data source and it was missing
  // from this map, the `connectionId` would silently drop out on export and the page would come
  // back without data. The import docks back on via the same name (see `insertBundleContent`).
  const [globalConnRes, globalHttpConnRes] = await Promise.all([
    pool.query<{ id: number; name: string }>(
      'SELECT id, name FROM app.application_connector WHERE app_id IS NULL'
    ),
    pool.query<{ id: number; name: string }>(
      'SELECT id, name FROM app.application_http_connector WHERE app_id IS NULL'
    ),
  ]);

  const pageIdToSlug = new Map(pagesRes.rows.map((p) => [p.id, p.slug]));
  const connIdToName = new Map([...globalConnRes.rows, ...connRes.rows].map((c) => [c.id, c.name]));
  const idToName = (id: number) => connIdToName.get(id);
  const httpConnIdToName = new Map(
    [...globalHttpConnRes.rows, ...httpConnRes.rows].map((c) => [c.id, c.name])
  );
  const httpIdToName = (id: number) => httpConnIdToName.get(id);
  const actIdToName = new Map(actRes.rows.map((a) => [a.id, a.name]));
  const actionIdToName = (id: number) => actIdToName.get(id);
  const repIdToName = new Map(reportRes.rows.map((r) => [r.id, r.name]));
  const reportIdToName = (id: number) => repIdToName.get(id);

  const pages: AppBundle['pages'] = [];
  for (const p of pagesRes.rows) {
    const [elemsRes, layoutsRes, rulesRes] = await Promise.all([
      pool.query<ElemRow>(
        'SELECT id, element_type, ref_name, config, data_source, sort_order, is_active FROM app.application_page_element WHERE page_id = $1 AND is_active = true ORDER BY sort_order',
        [p.id]
      ),
      pool.query<{ layout: unknown; breakpoint: string }>(
        'SELECT layout, breakpoint FROM app.application_page_layout WHERE page_id = $1',
        [p.id]
      ),
      pool.query<{ rule: unknown; sort_order: number }>(
        'SELECT rule, sort_order FROM app.application_page_ui_rule WHERE page_id = $1 AND is_active = true ORDER BY sort_order',
        [p.id]
      ),
    ]);

    const elemIdToIndex = new Map(elemsRes.rows.map((e, i) => [e.id, i]));
    const toIndex = (id: number) => elemIdToIndex.get(id);

    const elements = elemsRes.rows.map((e) => {
      let config = remapElementChildren({ ...e.config }, toIndex);
      config = elementActionsToNames(config, actionIdToName);
      config = configImageConnectorToName(config, httpIdToName);
      config = configReportToName(config, reportIdToName);
      config = configFieldOptionSourcesToNames(config, idToName, httpIdToName);
      return {
        element_type: e.element_type,
        ref_name: e.ref_name,
        config,
        data_source: dataSourceToTransfer(e.data_source, idToName, httpIdToName),
        sort_order: e.sort_order,
      };
    });

    const layouts: Record<string, Record<string, unknown>> = {};
    for (const l of layoutsRes.rows) layouts[l.breakpoint] = layoutRemap(l.layout, toIndex);

    pages.push({
      slug: p.slug,
      parentSlug: p.parent_id != null ? (pageIdToSlug.get(p.parent_id) ?? null) : null,
      meta: (p.meta ?? {}) as Record<string, unknown>,
      sortOrder: p.sort_order,
      elements,
      layouts,
      uiRules: rulesRes.rows.map((r) => ({
        rule: (r.rule ?? {}) as Record<string, unknown>,
        sortOrder: r.sort_order,
      })),
    });
  }

  // App roles (ADR 0330), without members.
  const roles = await fachrollenFuerBuendel(appId);

  // Released stylesheets (ADR 0095) — **without** `is_active` and without `compiled`: a bundle must not
  // recolor a foreign instance unasked, and the scope is rebuilt there.
  const styleRes = await pool.query<{ name: string; description: string | null; source: string }>(
    'SELECT name, description, source FROM app.application_stylesheet WHERE app_id = $1 ORDER BY name',
    [appId]
  );

  return {
    morfiraExport: 1,
    exportedAt: new Date().toISOString(),
    application: {
      slug: app.slug,
      name: app.name,
      meta: (app.meta ?? {}) as Record<string, unknown>,
      dbSchema: app.db_schema,
    },
    connectors: connRes.rows.map((c) => ({
      name: c.name,
      type: c.type,
      config: c.config,
      secret_ref: c.secret_ref,
    })),
    httpConnectors: httpConnRes.rows.map((c) => ({
      name: c.name,
      config: c.config,
      secret_ref: c.secret_ref,
      is_active: c.is_active,
    })),
    ...(roles.length > 0 ? { roles } : {}),
    stylesheets: styleRes.rows.map((st) => ({
      name: st.name,
      description: st.description,
      source: st.source,
    })),
    actions: actRes.rows
      .filter((a) => !fragActionNames.has(a.name))
      .map((a) => ({
        name: a.name,
        description: a.description,
        // A stored `webhook: null` does not travel along (ADR 0441, final round).
        config: actionConnectorsToNames(
          ohneLeereWebhookDeklaration(a.config),
          idToName,
          httpIdToName,
          reportIdToName
        ),
      })),
    reports: reportRes.rows.map((r) => ({
      name: r.name,
      description: r.description,
      config: reportConnectorsToNames(r.config, idToName, httpIdToName),
    })),
    variables: varRes.rows.map((v) => ({
      key: v.key,
      value: v.value,
      description: v.description,
      sortOrder: v.sort_order,
    })),
    recordSchemas: schemaRes.rows.map((s) => ({
      collection: s.collection,
      fields: Array.isArray(s.fields) ? s.fields : [],
      ...(s.key_field ? { keyField: s.key_field } : {}),
      // Meaning of the table (ADR 0245) — without it a version would come back without a description.
      ...collectionMetaFields(s.meta),
    })) as AppBundle['recordSchemas'],
    fragments: fragRes.rows.map((f) => ({
      name: f.name,
      config: fragmentConfigToTransfer(
        (f.config ?? {}) as Record<string, unknown>,
        idToName,
        httpIdToName,
        reportIdToName
      ),
    })) as AppBundle['fragments'],
    jsFunctions: jsFnRes.rows.map((f) => ({
      name: f.name,
      description: f.description,
      code: f.code,
      ...(f.input_example !== null ? { inputExample: f.input_example } : {}),
      timeoutMs: f.timeout_ms,
      isActive: f.is_active,
    })) as AppBundle['jsFunctions'],
    ...(savedQueries.length > 0 ? { savedQueries } : {}),
    pages,
  };
}

// ── Import ───────────────────────────────────────────────────────────────────────

type Client = PoolClient;

/**
 * Names of the **global** secrets (migration 107). A `db:` reference of a freshly imported app
 * falls back to exactly these — the import rule “import = inactive” needs them (ADR 0174).
 * Names only, never values.
 */
export async function loadGlobalSecretKeys(db: Pool | PoolClient = pool): Promise<Set<string>> {
  const res = await db.query<{ key: string }>(
    'SELECT key FROM app.application_secret WHERE app_id IS NULL'
  );
  return new Set(res.rows.map((r) => r.key));
}

/** Quick lookup “is this object deactivated?” per kind and name. */
function deactivationLookup(deactivations: readonly ImportDeactivation[]) {
  const keys = new Set(deactivations.map((d) => `${d.kind}\u0000${d.name}`));
  return (kind: ImportDeactivation['kind'], name: string) => keys.has(`${kind}\u0000${name}`);
}

/**
 * Inserts every bundle artifact (connectors → http-connectors → actions → reports → variables →
 * record-schemas → pages/elements/layouts/ui-rules) into an **existing** application row, in the caller's
 * transaction. Shared by `importApp` (fresh app) and `replaceAppFromBundle` (in-place restore) so
 * the remap logic lives in exactly one place. The `application` row itself is created/updated by
 * the caller — this only fills its children.
 */
async function insertBundleContents(
  client: Client,
  appId: number,
  bundle: AppBundle,
  username: string,
  // What “import = inactive” switches off (ADR 0174). The version restore gives nothing along: it plays
  // back an own state of the app, and that keeps what was switched on there.
  deactivations: readonly ImportDeactivation[] = [],
  /**
   * Only the real **import** checks operations and `connector_call` references and fails on them
   * (ADR 0440). Restoring a version, undoing a build run and factory state play back an
   * own state of the app and always succeed — afterwards the problems panel and `check_app` show a gap,
   * and the run fails with a clear message (review H1).
   */
  {
    verweisePruefen = false,
    lautDatei = false,
    inPlace,
  }: {
    verweisePruefen?: boolean;
    /** Foreign origin: fetch recommendations of the connectors read “according to the file” (ADR 0449, K5). */
    lautDatei?: boolean;
    /**
     * Lifting in place (ADR 0456): the app still has its objects — they are reconciled by the
     * natural key instead of created anew, and only what the bundle no longer knows is deleted.
     * `kommentar` is set on every new version of a changed action or report.
     */
    inPlace?: InPlaceHeben;
  } = {}
): Promise<InhaltErgebnis> {
  const isDeactivated = deactivationLookup(deactivations);
  // When lifting in place: each name may appear only once in the bundle — a fresh import
  // failed on the uniqueness, a reconciliation would silently overwrite the first with the second.
  const gesehen = new Map<string, Set<string>>();
  const einmal = (art: string, name: string): void => {
    if (!inPlace) return;
    const namen = gesehen.get(art) ?? new Set<string>();
    if (namen.has(name))
      throw new AppError(400, 'IMPORT_FAILED', `Bundle names the ${art} "${name}" twice`);
    namen.add(name);
    gesehen.set(art, namen);
  };
  const neueFassungen = { aktionen: [] as string[], berichte: [] as string[] };
  // First put the **global** connections into the name resolution (migration 107): a bundle that points at
  // a central data source docks back on import instead of losing its reference.
  // A same-named connector from the bundle overwrites the entry afterwards — the bundle takes
  // precedence, otherwise an import would silently depend on a foreign connection.
  const connNameToId = new Map<string, number>();
  const httpConnNameToId = new Map<string, number>();
  const [globalConns, globalHttpConns] = await Promise.all([
    client.query<{ id: number; name: string }>(
      'SELECT id, name FROM app.application_connector WHERE app_id IS NULL'
    ),
    client.query<{ id: number; name: string }>(
      'SELECT id, name FROM app.application_http_connector WHERE app_id IS NULL'
    ),
  ]);
  for (const c of globalConns.rows) connNameToId.set(c.name, c.id);
  for (const c of globalHttpConns.rows) httpConnNameToId.set(c.name, c.id);

  for (const c of bundle.connectors ?? []) {
    // Prefer the current `secret_ref`; coalesce the legacy `secret_env_key` from pre-G1 bundles.
    const secretRef = c.secret_ref ?? c.secret_env_key ?? null;
    einmal('connector', c.name);
    const r = await client.query<{ id: number }>(
      `INSERT INTO app.application_connector (app_id, name, type, config, secret_ref, is_active) VALUES ($1, $2, $3, $4, $5, $6)${
        inPlace
          ? `
       ON CONFLICT (app_id, name) DO UPDATE SET type = EXCLUDED.type, config = EXCLUDED.config,
         secret_ref = EXCLUDED.secret_ref, is_active = EXCLUDED.is_active, updated_at = NOW()`
          : ''
      } RETURNING id`,
      [
        appId,
        c.name,
        c.type,
        JSON.stringify(c.config),
        secretRef,
        !isDeactivated('sql_connector', c.name),
      ]
    );
    connNameToId.set(c.name, r.rows[0]!.id);
  }
  const nameToId = (name: string) => connNameToId.get(name);

  // HTTP connectors (N1) — a namespace of their own; `api` data sources map through it.
  for (const c of bundle.httpConnectors ?? []) {
    // Operations (ADR 0439) are checked before they arrive: the descriptor in the bundle is otherwise
    // unchecked JSON, and an invalid operation would make the whole connector unusable.
    const ops = (c.config as { operations?: unknown }).operations;
    if (verweisePruefen && ops !== undefined) {
      const geprueft = connectorOperationsSchema.safeParse(ops);
      if (!geprueft.success) {
        const issue = geprueft.error.issues[0];
        throw new AppError(
          400,
          'IMPORT_FAILED',
          `HTTP connector "${c.name}": invalid operation — ${issue ? `${issue.path.join('.')}: ${issue.message}` : 'invalid'}`
        );
      }
    }
    einmal('HTTP connector', c.name);
    // In place the identifier stays — and with it what hangs on it: grants, callback keys;
    // `replaceAppFromBundle` reattaches the connected account and checks the binding (ADR 0442).
    const r = await client.query<{ id: number }>(
      `INSERT INTO app.application_http_connector (app_id, name, config, secret_ref, is_active, created_by) VALUES ($1, $2, $3, $4, $5, $6)${
        inPlace
          ? `
       ON CONFLICT (app_id, name) DO UPDATE SET config = EXCLUDED.config,
         secret_ref = EXCLUDED.secret_ref, is_active = EXCLUDED.is_active, updated_at = NOW()`
          : ''
      } RETURNING id`,
      [
        appId,
        c.name,
        // A real import brings no read confirmation along (N1); an own state keeps it.
        JSON.stringify(
          lautDatei
            ? mitLautDatei(ohneLeseBestaetigung(c.config))
            : verweisePruefen
              ? ohneLeseBestaetigung(c.config)
              : c.config
        ),
        c.secret_ref ?? null,
        isDeactivated('http_connector', c.name) ? false : (c.is_active ?? true),
        username,
      ]
    );
    httpConnNameToId.set(c.name, r.rows[0]!.id);
  }
  const httpNameToId = (name: string) => httpConnNameToId.get(name);

  /*
   * Stylesheets arrive **deactivated** (ADR 0095). That is not caution but the rule:
   * a bundle brings foreign CSS along, and whatever can determine the look of the whole instance
   * is armed by a human — not by an import. Compilation happens anew here, against the slug of the
   * target instance; one that does not pass the check there is skipped instead of letting the whole
   * import fail.
   *
   * The app already has a stylesheet of the same name on restore and on lifting — replacing
   * does not delete stylesheets (ADR 0458). It is therefore reconciled by name: identifier and versions
   * stay, a changed source gets a version as on save. The grant applies to **one
   * source** (`source_hash` is in the audit of every grant): with the same source it stays; if the
   * restore changes the source, it lapses and appears in the report (`stylesheetsAusgeschaltet`) — otherwise
   * an admin could arm, via a version, CSS that only a super admin may release. Only lifting a
   * built-in part (`inPlace`, ADR 0456) leaves it standing with a new source.
   */
  const stylesheetsAusgeschaltet: string[] = [];
  if ((bundle.stylesheets ?? []).length > 0) {
    // The slug of the **target instance** — not the one from the bundle: on import under a new short name
    // a `compiled` brought along would otherwise point at a scope that does not exist.
    const slugRes = await client.query<{ slug: string }>(
      'SELECT slug FROM app.application WHERE id = $1',
      [appId]
    );
    const zielSlug = slugRes.rows[0]?.slug ?? null;
    const stylesheetNamen = new Set<string>();
    for (const st of bundle.stylesheets ?? []) {
      // The same name twice: the second reconciliation would silently overwrite the first.
      if (stylesheetNamen.has(st.name))
        throw new AppError(400, 'IMPORT_FAILED', `Bundle names the stylesheet "${st.name}" twice`);
      stylesheetNamen.add(st.name);
      // Only the compilation is caught — it does not touch the database. A database error
      // aborts the transaction; catching it would mean that only the next statement fails with “current
      // transaction is aborted” and the cause disappears from the log (ADR 0458, guard
      // `transaktion-faengt-keine-datenbankfehler.test.ts`).
      let kompiliert: { compiled: string; sourceHash: string };
      try {
        kompiliert = compileStylesheet(st.source, zielSlug);
      } catch (e) {
        console.warn(`[app-transfer] Stylesheet "${st.name}" übersprungen: ${String(e)}`);
        continue;
      }
      const { compiled, sourceHash } = kompiliert;
      const vorhanden = await client.query<{ id: number; source_hash: string; is_active: boolean }>(
        'SELECT id, source_hash, is_active FROM app.application_stylesheet WHERE app_id = $1 AND name = $2',
        [appId, st.name]
      );
      const alt = vorhanden.rows[0];
      if (!alt) {
        await client.query(
          `INSERT INTO app.application_stylesheet
             (app_id, name, description, source, compiled, source_hash, is_active, created_by, updated_by)
           VALUES ($1, $2, $3, $4, $5, $6, false, $7, $7)`,
          [appId, st.name, st.description ?? null, st.source, compiled, sourceHash, username]
        );
        continue;
      }
      if (alt.source_hash === sourceHash) {
        // Same source: grant and versions stay, at most the description is new.
        await client.query(
          `UPDATE app.application_stylesheet SET description = $2, updated_by = $3, updated_at = NOW()
            WHERE id = $1 AND description IS DISTINCT FROM $2`,
          [alt.id, st.description ?? null, username]
        );
        continue;
      }
      await client.query(
        `UPDATE app.application_stylesheet
            SET description = $2, source = $3, compiled = $4, source_hash = $5,
                is_active = is_active AND $6, updated_by = $7, updated_at = NOW()
          WHERE id = $1`,
        [alt.id, st.description ?? null, st.source, compiled, sourceHash, !!inPlace, username]
      );
      // A version as on save (`saveStylesheet`): “that looked different yesterday” stays answerable.
      await writeVersionSnapshot(
        client,
        'stylesheet',
        alt.id,
        { source: st.source, sourceHash, name: st.name },
        username,
        inPlace ? inPlace.kommentar : 'Zurückgeholt aus einer Fassung der App'
      );
      if (!inPlace && alt.is_active) stylesheetsAusgeschaltet.push(st.name);
    }
  }

  // Reports before the actions: `render_report` names its report by name (`_reportName`), and
  // the fresh identifier exists only after creation.
  const repNameToId = new Map<string, number>();
  for (const r of bundle.reports ?? []) {
    const config = reportConnectorsToIds(r.config, nameToId, httpNameToId);
    einmal('report', r.name);
    const angeglichen = inPlace
      ? await gleicheAn(client, 'report', appId, r.name, r.description ?? null, config, {
          username,
          kommentar: inPlace.kommentar,
          geaendert: neueFassungen.berichte,
        })
      : undefined;
    if (angeglichen !== undefined) {
      repNameToId.set(r.name, angeglichen);
      continue;
    }
    const res = await client.query<{ id: number }>(
      'INSERT INTO app.application_report (app_id, name, description, config, created_by) VALUES ($1, $2, $3, $4, $5) RETURNING id',
      [appId, r.name, r.description ?? null, JSON.stringify(config), username]
    );
    repNameToId.set(r.name, res.rows[0]!.id);
  }
  const reportNameToId = (name: string) => repNameToId.get(name);

  /**
   * Create an action — or reconcile it in place (ADR 0456): description and configuration
   * from the bundle, operational fields (`is_active`, webhook, `verantwortlich`, `agent_stand`,
   * `eingeschaltet`) stay, and with the identifier runs, versions, templates and workflow references.
   */
  const schreibeAktion = async (
    name: string,
    description: string | null,
    config: Record<string, unknown>
  ): Promise<number> => {
    einmal('action', name);
    if (inPlace) {
      const id = await gleicheAn(client, 'action', appId, name, description, config, {
        username,
        kommentar: inPlace.kommentar,
        geaendert: neueFassungen.aktionen,
      });
      if (id !== undefined) return id;
    }
    const r = await client.query<{ id: number }>(
      'INSERT INTO app.application_action (app_id, name, description, config, created_by, verantwortlich) VALUES ($1, $2, $3, $4, $5, $5) RETURNING id',
      [appId, name, description, JSON.stringify(config), username]
    );
    return r.rows[0]!.id;
  };
  const aktionenImBuendel: string[] = [];

  // Action name → fresh id, so element configs (buttons/rowActions/submitActionId/…) can remap their refs.
  const actNameToId = new Map<string, number>();
  for (const a of bundle.actions ?? []) {
    const config = actionConnectorsToIds(a.config, nameToId, httpNameToId, reportNameToId);
    // If the connector or the operation of a `connector_call` is missing at the target, the import fails
    // with the location — instead of creating an action that only breaks on the run (ADR 0440).
    if (verweisePruefen) {
      await assertConnectorCallsResolvable(config, () => appId, {
        db: client,
        code: 'IMPORT_FAILED',
        // Grants for used instance-wide connectors are created by the import itself (ADR 0222).
        freigabenAnnehmen: true,
      });
    }
    actNameToId.set(a.name, await schreibeAktion(a.name, a.description ?? null, config));
    aktionenImBuendel.push(a.name);
  }
  const actionNameToId = (name: string) => actNameToId.get(name);

  // Variables (persistent `app`-scope) — no remap needed, they are plain key/value.
  // The order is that of the array, never the `sortOrder` that traveled along: a bundle with six times
  // `sortOrder: 0` reset the order of Knowledge on reconciliation (ADR 0455). The export
  // writes in order, all other write paths likewise take the index.
  const importVars = bundle.variables ?? [];
  for (let i = 0; i < importVars.length; i++) {
    const v = importVars[i]!;
    einmal('variable', v.key);
    await client.query(
      `INSERT INTO app.application_variable (app_id, key, value, description, sort_order, created_by) VALUES ($1, $2, $3, $4, $5, $6)${
        inPlace
          ? `
       ON CONFLICT (app_id, key) DO UPDATE SET value = EXCLUDED.value,
         description = EXCLUDED.description, sort_order = EXCLUDED.sort_order, updated_at = NOW()`
          : ''
      }`,
      [
        appId,
        v.key,
        // The agent opt-in arrives switched off (ADR 0635) — the operator switches it on here.
        isDeactivated('agent_tools', v.key) ? 'false' : v.value,
        v.description ?? null,
        i,
        username,
      ]
    );
  }

  // App roles (ADR 0330): create or reconcile, never delete — their members do not travel along.
  await uebernimmFachrollen(client, appId, bundle.roles ?? [], { username });

  // Collection schemas (typed record store) — config, no ID remap (collection = key).
  for (const s of bundle.recordSchemas ?? []) {
    // ON CONFLICT: the version return has already reconciled the schemas via the DDL service
    // (ADR 0212) — the row it wrote is the state the database enforces. If the bundle names no
    // domain rules, it keeps today's (ADR 0405/0406); overwriting them here with the bundle's `meta`
    // would let display and database drift apart (ADR 0499).
    await client.query(
      `INSERT INTO app.application_record_schema (app_id, collection, fields, key_field, meta)
       VALUES ($1, $2, $3, $4, $5::jsonb)
       ON CONFLICT (app_id, collection) DO NOTHING`,
      [
        appId,
        s.collection,
        JSON.stringify(s.fields ?? []),
        s.keyField ?? null,
        collectionMetaJson(s),
      ]
    );
  }

  // B8: fragments (pure data, no id remap). Actions in fragments: the `config.actions[]` of a
  // fragment are materialized ONCE as shared `<fragment>::<action>` actions (used by all
  // references; instance params flow at render time via the element config `params`). The
  // fragment element configs reference them by name (`_actionName`) and bind only at render.
  // Computation rules before the pages: an action that calls a function should already find it.
  // `code_hash` is created anew here (it identifies the code, not its origin).
  for (const fn of bundle.jsFunctions ?? []) {
    await client.query(
      `INSERT INTO app.application_js_function
         (app_id, name, description, code, code_hash, input_example, timeout_ms, is_active, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
       ON CONFLICT (app_id, name) DO UPDATE
         SET description = EXCLUDED.description, code = EXCLUDED.code,
             code_hash = EXCLUDED.code_hash, input_example = EXCLUDED.input_example,
             timeout_ms = EXCLUDED.timeout_ms, is_active = EXCLUDED.is_active`,
      [
        appId,
        fn.name,
        fn.description ?? null,
        fn.code,
        // The hash is created with the same helper as when saving via the UI — in SQL
        // `$4` would have been text once and bytea once, which Postgres rejects.
        hashCode(fn.code),
        fn.inputExample !== undefined ? JSON.stringify(fn.inputExample) : null,
        fn.timeoutMs ?? 1000,
        isDeactivated('js_function', fn.name) ? false : (fn.isActive ?? true),
        username,
      ]
    );
  }

  for (const f of bundle.fragments ?? []) {
    if (f.name.includes('::'))
      throw new AppError(
        400,
        'IMPORT_FAILED',
        `Fragment name must not contain '::': ${f.name}`
      ).withMessageKey('serverErrors.appTransfer.fragmentNameColons', { name: f.name });
    einmal('fragment', f.name);
    await client.query(
      `INSERT INTO app.application_fragment (app_id, name, config) VALUES ($1, $2, $3)${
        inPlace
          ? ' ON CONFLICT (app_id, name) DO UPDATE SET config = EXCLUDED.config, updated_at = NOW()'
          : ''
      }`,
      [
        appId,
        f.name,
        JSON.stringify(
          fragmentConfigFromTransfer(
            (f.config ?? {}) as Record<string, unknown>,
            nameToId,
            httpNameToId,
            reportNameToId
          )
        ),
      ]
    );
    const fragActions = (
      f.config as {
        actions?: { name: string; description?: string | null; config?: Record<string, unknown> }[];
      } | null
    )?.actions;
    for (const a of fragActions ?? []) {
      if (a.name.includes('::'))
        throw new AppError(
          400,
          'IMPORT_FAILED',
          `Fragment action name must not contain '::': ${a.name}`
        ).withMessageKey('serverErrors.appTransfer.fragmentActionColons', { name: a.name });
      const qualified = qualifiedFragmentActionName(f.name, a.name);
      if (qualified.length > 100)
        throw new AppError(
          400,
          'IMPORT_FAILED',
          `Fragment action '${qualified}' exceeds 100 characters`
        ).withMessageKey('serverErrors.appTransfer.fragmentActionTooLong', { name: qualified });
      const config = actionConnectorsToIds(
        a.config ?? { steps: [] },
        nameToId,
        httpNameToId,
        reportNameToId
      );
      if (verweisePruefen) {
        await assertConnectorCallsResolvable(config, () => appId, {
          db: client,
          code: 'IMPORT_FAILED',
          freigabenAnnehmen: true,
        });
      }
      await schreibeAktion(qualified, a.description ?? null, config);
      aktionenImBuendel.push(qualified);
    }
  }

  // Pages: insert all (without parent) → collect slug→id → set parents.
  // In place (ADR 0456) the page stays, with identifier and versions; only `meta`, order
  // and parents come from the bundle, its content (elements, layouts, UI rules) is replaced as on
  // fresh creation — rescuing personal layouts and permissions via the ref name remains the same.
  const pageSlugToId = new Map<string, number>();
  for (const p of bundle.pages) {
    einmal('page', p.slug);
    const r = await client.query<{ id: number }>(
      `INSERT INTO app.application_page (app_id, slug, meta, sort_order) VALUES ($1, $2, $3, $4)${
        inPlace
          ? `
       ON CONFLICT (app_id, slug) DO UPDATE SET meta = EXCLUDED.meta, sort_order = EXCLUDED.sort_order,
         updated_at = NOW()`
          : ''
      } RETURNING id`,
      [appId, p.slug, JSON.stringify(p.meta ?? {}), p.sortOrder ?? 0]
    );
    pageSlugToId.set(p.slug, r.rows[0]!.id);
  }
  if (inPlace) {
    const ids = [...pageSlugToId.values()];
    await client.query('DELETE FROM app.application_page_element WHERE page_id = ANY($1)', [ids]);
    await client.query('DELETE FROM app.application_page_layout WHERE page_id = ANY($1)', [ids]);
    await client.query('DELETE FROM app.application_page_ui_rule WHERE page_id = ANY($1)', [ids]);
  }
  for (const p of bundle.pages) {
    const parentId =
      p.parentSlug && pageSlugToId.has(p.parentSlug) ? pageSlugToId.get(p.parentSlug)! : null;
    // In place also set “without parent”: the page may previously have stood under another one
    // — and a parent page that the bundle no longer knows would take it along on deletion (cascade).
    if (parentId !== null || inPlace) {
      await client.query('UPDATE app.application_page SET parent_id = $1 WHERE id = $2', [
        parentId,
        pageSlugToId.get(p.slug),
      ]);
    }
  }

  const verweise: BuendelVerweise = {
    aktion: actionNameToId,
    sqlConnector: nameToId,
    httpConnector: httpNameToId,
    bericht: reportNameToId,
  };
  for (const p of bundle.pages) {
    await schreibeSeiteninhalt(client, appId, pageSlugToId.get(p.slug)!, p, verweise);
  }
  // Data sources on operations (ADR 0443): if the operation is missing at the target, or it does not only read,
  // the real import fails with the location — as with `connector_call`. The created
  // state is checked (identifiers already translated), across page elements, fragments and reports.
  if (verweisePruefen) await importQuellenPruefen(client, appId);

  // In place: only now remove what the bundle no longer knows — with everything that hangs on it
  // (runs, versions, templates; subpages only if they are not in the bundle either, since their
  // parents have already been reattached above). Named in the preservation report, not concealed.
  let geloescht: HebenGeloescht | null = null;
  if (inPlace) {
    const loesche = async (tabelle: string, spalte: string, behalten: string[]) => {
      // Read first, then delete: what the cascade (subpages) takes along would otherwise be missing from RETURNING.
      const weg = await client.query<{ name: string }>(
        `SELECT ${spalte} AS name FROM ${tabelle} WHERE app_id = $1 AND NOT (${spalte} = ANY($2::text[]))`,
        [appId, behalten]
      );
      if (weg.rows.length === 0) return [];
      await client.query(
        `DELETE FROM ${tabelle} WHERE app_id = $1 AND NOT (${spalte} = ANY($2::text[]))`,
        [appId, behalten]
      );
      return weg.rows.map((r) => r.name).sort();
    };
    geloescht = {
      seiten: await loesche('app.application_page', 'slug', [...pageSlugToId.keys()]),
      aktionen: await loesche('app.application_action', 'name', aktionenImBuendel),
      berichte: await loesche('app.application_report', 'name', [...repNameToId.keys()]),
      variablen: await loesche(
        'app.application_variable',
        'key',
        importVars.map((v) => v.key)
      ),
      fragmente: await loesche(
        'app.application_fragment',
        'name',
        (bundle.fragments ?? []).map((f) => f.name)
      ),
      connectoren: await loesche(
        'app.application_connector',
        'name',
        (bundle.connectors ?? []).map((c) => c.name)
      ),
      httpConnectoren: await loesche(
        'app.application_http_connector',
        'name',
        (bundle.httpConnectors ?? []).map((c) => c.name)
      ),
      // They too belong to the bundle (ADR 0450); replacing used to leave them standing.
      stylesheets: await loesche(
        'app.application_stylesheet',
        'name',
        (bundle.stylesheets ?? []).map((st) => st.name)
      ),
      rechenvorschriften: await loesche(
        'app.application_js_function',
        'name',
        (bundle.jsFunctions ?? []).map((fn) => fn.name)
      ),
    };
  }

  // The bundle docks onto global connectors by name (see above). The admin who imports it wants
  // this use — so the grants for it (ADR 0222), with the same rule as for existing data.
  await grantUsedGlobalConnectors(client, appId, `Import/Rückgabe (${username})`);
  // Likewise for models of global AI connections outside the default AI (ADR 0223): the bundle
  // names them via `@<slug>/<model>` — also through app variables —, and the function from migration 177
  // grants exactly this use.
  await grantUsedGlobalLlms(client, appId, `Import/Rückgabe (${username})`);
  return {
    ...(geloescht ? { geloescht, neueFassungen } : {}),
    ...(stylesheetsAusgeschaltet.length > 0 ? { stylesheetsAusgeschaltet } : {}),
  };
}

/**
 * Natural names of a bundle → identifiers of this instance, for everything that an element configuration
 * or data source carries by name (actions, SQL and HTTP connectors, reports).
 */
export interface BuendelVerweise {
  aktion: (name: string) => number | undefined;
  sqlConnector: (name: string) => number | undefined;
  httpConnector: (name: string) => number | undefined;
  bericht: (name: string) => number | undefined;
}

/**
 * Read the name tables from the **existing data** of an app — for paths that write pages from a bundle
 * without recreating the other objects (factory state per page, ADR 0066). As with the import,
 * first the global connections (migration 107), then those of the app: a same-named connector of the app
 * takes precedence.
 */
export async function ladeBuendelVerweise(
  db: Pick<PoolClient, 'query'>,
  appId: number
): Promise<BuendelVerweise> {
  const namen = async (tabelle: string, mitGlobalen: boolean) => {
    const res = await db.query<{ id: number; name: string; global: boolean }>(
      `SELECT id, name, app_id IS NULL AS global FROM ${tabelle}
        WHERE app_id = $1${mitGlobalen ? ' OR app_id IS NULL' : ''}`,
      [appId]
    );
    // Globals first into the map, those of the app afterwards — they overwrite same-named ones.
    const zeilen = [...res.rows].sort((a, b) => Number(b.global) - Number(a.global));
    const karte = new Map(zeilen.map((r) => [r.name, r.id]));
    return (name: string) => karte.get(name);
  };
  return {
    aktion: await namen('app.application_action', false),
    sqlConnector: await namen('app.application_connector', true),
    httpConnector: await namen('app.application_http_connector', true),
    bericht: await namen('app.application_report', false),
  };
}

/** The content of a page as it lies in the bundle — `schreibeSeiteninhalt` needs no more. */
export interface BuendelSeitenInhalt {
  elements?: AppBundle['pages'][number]['elements'] | undefined;
  layouts?: Record<string, unknown> | undefined;
  uiRules?: { rule: unknown; sortOrder?: number | undefined }[] | undefined;
}

/**
 * Write elements, layouts and UI rules of a page from the bundle into the database — **the one
 * place** for import, version return, lifting and factory state per page (ADR 0458). The page is
 * empty (the caller deletes beforehand). In the bundle elements carry their references as names (`_actionName`,
 * `_connectorName`, `_reportName`, …) and children and layouts the **index** in the elements array; here
 * both are translated into identifiers. Until ADR 0458 the factory state had its own copy without
 * name translation: a reset button carried `_actionName` and triggered nothing.
 */
export async function schreibeSeiteninhalt(
  client: Pick<PoolClient, 'query'>,
  appId: number,
  pageId: number,
  p: BuendelSeitenInhalt,
  v: BuendelVerweise
): Promise<void> {
  const elemente = p.elements ?? [];
  const indexToId: number[] = [];
  const insertedCfgs: Record<string, unknown>[] = [];
  for (let i = 0; i < elemente.length; i++) {
    const e = elemente[i]!;
    const ds = dataSourceFromTransfer(
      (e.data_source ?? null) as Record<string, unknown> | null,
      v.sqlConnector,
      v.httpConnector
    );
    const cfg = configFieldOptionSourcesToIds(
      configReportToId(
        configImageConnectorToId(
          elementActionsToIds((e.config ?? {}) as Record<string, unknown>, v.aktion),
          v.httpConnector
        ),
        v.bericht
      ),
      v.sqlConnector,
      v.httpConnector
    );
    insertedCfgs[i] = cfg;
    const r = await client.query<{ id: number }>(
      `INSERT INTO app.application_page_element (app_id, page_id, element_type, ref_name, config, data_source, sort_order, is_active)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [
        appId,
        pageId,
        e.element_type,
        e.ref_name ?? null,
        JSON.stringify(cfg),
        ds ? JSON.stringify(ds) : null,
        // Without `sort_order` the position in the array counts — with 0 all would be tied (ADR 0455).
        e.sort_order ?? i,
        e.is_active ?? true,
      ]
    );
    indexToId[i] = r.rows[0]!.id;
  }

  // Second pass: remap child references (element index → new id) — top-level `children`
  // (container/dialog) plus nested `tabs[].children`/`steps[].children` (tabs/wizard). Runs on the
  // already action-remapped config from the first pass, so action refs stay intact.
  const toId = (idx: number) => indexToId[idx];
  for (let i = 0; i < elemente.length; i++) {
    const cfg = insertedCfgs[i]!;
    const remapped = remapElementChildren(cfg, toId);
    if (JSON.stringify(remapped) !== JSON.stringify(cfg)) {
      await client.query('UPDATE app.application_page_element SET config = $1 WHERE id = $2', [
        JSON.stringify(remapped),
        indexToId[i],
      ]);
    }
  }

  // Layout belongs to the page: here too the bundle points at indexes, the database at identifiers.
  for (const [bp, layout] of Object.entries(p.layouts ?? {})) {
    await client.query(
      'INSERT INTO app.application_page_layout (app_id, page_id, layout, breakpoint) VALUES ($1, $2, $3, $4)',
      [appId, pageId, JSON.stringify(layoutRemap(layout, toId)), bp]
    );
  }
  for (const r of p.uiRules ?? []) {
    await client.query(
      'INSERT INTO app.application_page_ui_rule (app_id, page_id, rule, sort_order) VALUES ($1, $2, $3, $4)',
      [appId, pageId, JSON.stringify(r.rule), r.sortOrder ?? 0]
    );
  }
}

/** Lifting in place (ADR 0456) — only the reconciliation of the built-in parts uses it. */
export interface InPlaceHeben {
  /** Comment of every new version of a changed action or report (“Auslieferung <version>”). */
  kommentar: string;
}

/** What `insertBundleContents` reports for the preservation report — empty on a fresh import. */
interface InhaltErgebnis {
  /** Only in place (ADR 0456). */
  geloescht?: HebenGeloescht;
  neueFassungen?: { aktionen: string[]; berichte: string[] };
  /** Stylesheets whose grant the restore ended with a different source (ADR 0458). */
  stylesheetsAusgeschaltet?: string[];
}

/**
 * Reconcile an existing action or report of the same name (ADR 0456). Changed is what
 * differs in description or configuration — compared in Postgres (`jsonb`, regardless of
 * key order). Then a new version with the delivery comment, like every
 * save in the editor (G4, `writeVersionSnapshot`, form like `configSnapshot`). Returns the identifier,
 * or `undefined` if there is no object of this name (then the caller creates it).
 */
async function gleicheAn(
  client: Client,
  art: 'action' | 'report',
  appId: number,
  name: string,
  description: string | null,
  config: Record<string, unknown>,
  { username, kommentar, geaendert }: { username: string; kommentar: string; geaendert: string[] }
): Promise<number | undefined> {
  const tabelle = art === 'action' ? 'app.application_action' : 'app.application_report';
  // Written out instead of with a table placeholder: the guards of the write paths (ADR 0448) find a
  // change to `app.application_action` only in the text. Only description and
  // configuration are written — never `is_active`, webhook, `verantwortlich`, `agent_stand`, `eingeschaltet`.
  const neu = await client.query<{
    id: number;
    name: string;
    description: string | null;
    config: unknown;
    is_active: boolean;
  }>(
    art === 'action'
      ? `UPDATE app.application_action SET description = $3, config = $4::jsonb, updated_at = NOW()
          WHERE app_id = $1 AND name = $2
            AND (description IS DISTINCT FROM $3 OR config IS DISTINCT FROM $4::jsonb)
          RETURNING id, name, description, config, is_active`
      : `UPDATE app.application_report SET description = $3, config = $4::jsonb, updated_at = NOW()
          WHERE app_id = $1 AND name = $2
            AND (description IS DISTINCT FROM $3 OR config IS DISTINCT FROM $4::jsonb)
          RETURNING id, name, description, config, is_active`,
    [appId, name, description, JSON.stringify(config)]
  );
  const zeile = neu.rows[0];
  if (zeile) {
    await writeVersionSnapshot(
      client,
      art,
      zeile.id,
      {
        name: zeile.name,
        description: zeile.description,
        config: zeile.config,
        isActive: zeile.is_active,
      },
      username,
      kommentar
    );
    geaendert.push(name);
    return zeile.id;
  }
  const ist = await client.query<{ id: number }>(
    `SELECT id FROM ${tabelle} WHERE app_id = $1 AND name = $2`,
    [appId, name]
  );
  return ist.rows[0]?.id;
}

/**
 * Write curated sample data of a template (ADR 0067).
 *
 * Deliberately **here** and not in `insertBundleContents`: this function runs only when creating a
 * new app from a bundle. `insertBundleContents` is also carried by the version restore
 * (`replaceAppFromBundle`) — if the seeding ran there too, every restore would pour demo records
 * again into an app that has long held real data.
 *
 * `ON CONFLICT DO NOTHING` instead of upsert: the app is freshly created, there can be no conflict with
 * real data — only the case of duplicate keys **within** the seed remains, and there the first
 * record should win instead of tipping over the import.
 *
 * Two things since ADR 0401 (demo finding U21, templates from the demo apps):
 * - **Relative dates.** A value `{ "$date": "today+3" }` is resolved against the calendar day of the instance
 *   as with `write_record` (ADR 0390). A template with fixed dates showed only expired items half a
 *   year later — no best-before warning, no deadline, no pickup from today.
 * - **Demo records.** Every sample row is marked (ADR 0394): “Demo-Daten entfernen” (remove demo data) clears
 *   them away, and locking (“Festschreiben”) does not apply to them. Otherwise a posted sample invoice would hold the
 *   new app fast for the duration of the retention period.
 *
 * Two things since ADR 0635:
 * - **A row that breaks a rule of its table is left out and reported**, instead of tipping over the
 *   whole creation (a sample reading over the limit without a corrective action ended a template
 *   with 500). Each row runs in its own savepoint; only a record error (rule, check, required
 *   field) is caught — anything else still fails the creation.
 * - **The demo mark goes to the key the row got.** An auto-numbered key field without a value is
 *   drawn by the table's trigger, which also sets `record_key` — the mark of the planned
 *   `sample-<n>` would have hit nothing.
 *
 * Since ADR 0638 **nothing is dropped in silence**: values that do not fit (`beispieldaten.ts`) and a
 * row whose key an earlier one already has are reported with the rest.
 */
async function insertSampleRecords(
  client: Client,
  appId: number,
  bundle: AppBundle
): Promise<ImportDeactivation[]> {
  const ausgelassen: ImportDeactivation[] = [];
  const verworfen = new DroppedValues();
  const heute = await instanzHeute();
  for (const set of bundle.sampleRecords ?? []) {
    // ADR 0211: the collection is a table — it is created beforehand from the schema of the template.
    const table = await requireCollectionTable(client, appId, set.collection);
    for (let i = 0; i < set.rows.length; i++) {
      const row = set.rows[i]!;
      const fromField = set.keyField ? row[set.keyField] : undefined;
      // Key from the named field; otherwise running — both deterministic, so that a
      // repeated seed of the same template produces the same keys.
      const recordKey =
        fromField === undefined || fromField === null || fromField === ''
          ? `sample-${i + 1}`
          : String(fromField);
      // Fields the schema does not know and values the field rule does not accept are dropped
      // instead of tipping over the import — and reported (ADR 0638).
      const geprueft = checkSampleRow(table.schema, row, heute);
      verworfen.add(set.collection, geprueft.dropped);
      const data = prepareRow(table, geprueft.values);
      const cols = Object.keys(data).map((c) => columnIdent(c));
      await client.query('SAVEPOINT beispielzeile');
      try {
        const eingefuegt = await client.query<{ record_key: string }>(
          `INSERT INTO ${table.ident} (record_key${cols.map((c) => `, ${c}`).join('')})
           SELECT $1${cols.map((c) => `, x.${c}`).join('')}
             FROM jsonb_populate_record(NULL::${table.ident}, $2::jsonb) x
           ON CONFLICT (record_key) DO NOTHING
           RETURNING record_key`,
          [recordKey, JSON.stringify(data)]
        );
        const angelegt = eingefuegt.rows[0]?.record_key;
        if (angelegt !== undefined) {
          await markiereDemo(client, appId, set.collection, angelegt);
        } else {
          ausgelassen.push({
            kind: 'sample_row',
            name: `${set.collection} #${i + 1}`,
            reasons: ['duplicate_key'],
            detail: recordKey,
          });
        }
        await client.query('RELEASE SAVEPOINT beispielzeile');
      } catch (err) {
        const fehler = toRecordError(err, table);
        if (!(fehler instanceof RecordValidationError)) throw fehler;
        await client.query('ROLLBACK TO SAVEPOINT beispielzeile');
        ausgelassen.push({
          kind: 'sample_row',
          name: `${set.collection} #${i + 1}`,
          reasons: ['breaks_rule'],
          detail: fehler.message,
        });
      }
    }
  }
  const alles = [...ausgelassen, ...verworfen.list()];
  if (alles.length > 0) {
    logger.warn(
      {
        appId,
        ausgelassen: alles.map((a) => `${a.name} (${a.reasons.join(', ')}): ${a.detail ?? ''}`),
      },
      'Sample data left out: it does not fit the tables of the template'
    );
  }
  return alles;
}

/** Where a stored version comes from — see `replaceAppFromBundle` (ADR 0444 § 11). */
export type BuendelHerkunft = 'eigen' | 'fremd' | 'werk';

/**
 * What a bundle of **foreign** origin must pass beforehand — the same bolt for the import of a
 * new app and for restoring a version that stems from an imported bundle (ADR
 * 0444 § 11): no invalid webhook declaration (ADR 0441), no invalid sign-in with a
 * connected account (ADR 0442), no connector the schema rejects (method overrides in
 * `defaultHeaders` among others — otherwise it would fail after switch-on with “invalid descriptor”).
 */
export function pruefeFremdesBuendel(bundle: AppBundle): void {
  // All kinds at once (final round K1): webhook, account, every connector — previously the
  // import failed on the first one, and the next attempt on the next.
  const webhookFehler = ungueltigeWebhookDeklaration(bundle);
  const kontoFehler = ungueltigeKontoDeklaration(bundle);
  const connectorFehlerAlle = ungueltigeConnectorKonfigurationen(bundle).filter(
    (c) => c.connector !== kontoFehler?.connector
  );
  const saetze = [
    ...(webhookFehler ? [`Invalid webhook setting: ${fundstelleText(webhookFehler)}`] : []),
    ...(kontoFehler
      ? [
          `Invalid sign-in of the REST API "${kontoFehler.connector}": ${kontoFehler.path.join('.')} is invalid`,
        ]
      : []),
    ...connectorFehlerAlle.map(
      (c) =>
        `HTTP connector "${c.connector}": ${
          c.path[0] === 'operations' ? 'invalid operation — ' : ''
        }${c.path.join('.')} — ${c.message}`
    ),
  ];
  if (saetze.length === 0) return;
  // Webhook and account alone stay `VALIDATION_ERROR` as before (UI and tests know the
  // code); an invalid connector is a failed import (`IMPORT_FAILED`).
  throw new AppError(
    400,
    connectorFehlerAlle.length > 0 ? 'IMPORT_FAILED' : 'VALIDATION_ERROR',
    saetze.join('; '),
    {
      ...(webhookFehler ? { webhookFehler } : {}),
      ...(kontoFehler ? { kontoFehler } : {}),
      ...(connectorFehlerAlle[0] ? { connectorFehler: connectorFehlerAlle[0] } : {}),
      ...(connectorFehlerAlle.length > 0 ? { connectorFehlerAlle } : {}),
    }
  );
}

/**
 * Creates a new app from a bundle. `origin` says where the bundle comes from: without it
 * it counts as an uploaded file, and everything trust-relevant arrives deactivated (ADR 0174,
 * `services/import-vertrauen.ts`). `factory` tells the reconciliation of the built-in parts in the process (ADR
 * 0451); over HTTP `origin=factory` remains a claim of the caller that creates no built-in part.
 */
export async function importApp(
  bundle: AppBundle,
  opts: {
    slug?: string;
    username: string;
    origin?: ImportOrigin;
    /**
     * Only the reconciliation of the built-in parts in the process (ADR 0451): the app is created with this marker, in
     * the same transaction. No HTTP path sets it — not even `origin=factory` any more.
     */
    bestandteil?: BestandteilSchluessel;
    /**
     * The importer gets the owner role (default, S-06). The reconciliation creates as a
     * system user and gives it to no one — instance admins see the app anyway, roles are assigned by
     * the operator.
     */
    eigentuemer?: boolean;
  }
): Promise<{
  appId: number;
  slug: string;
  deactivated: ImportDeactivation[];
  schemaRewrite?: ImportSchemaRewrite;
  pathRewrite?: ImportPathRewrite;
}> {
  // Row rules (ADR 0630): only where they work (E8). Without separate database roles the app is
  // created without them, and the result says so — a template must not fail on an older
  // installation, and a rule that cannot hold must not look as if it did.
  const regelTabellen = (bundle.recordSchemas ?? [])
    .filter((rs) => rowAccessActive(rs.rowAccess as CollectionRowAccess | undefined))
    .map((rs) => rs.collection);
  const ohneRegeln = regelTabellen.length > 0 ? await zeilenregelnHindernis() : null;
  if (ohneRegeln) {
    logger.warn({ tabellen: regelTabellen, grund: ohneRegeln }, 'Import without row rules');
    bundle = {
      ...bundle,
      recordSchemas: (bundle.recordSchemas ?? []).map((rs) => {
        const { rowAccess: _weg, ...rest } = rs;
        void _weg;
        return rest;
      }),
    };
  }
  const ohneRegelnHinweise: ImportDeactivation[] = ohneRegeln
    ? regelTabellen.map((name) => ({
        kind: 'row_rule' as const,
        name,
        reasons: ['no_role_separation' as const],
      }))
    : [];
  const slug = opts.slug?.trim() || bundle.application.slug;
  // The import did not check the short name at all so far — neither format nor reservation (ADR 0193).
  const geprueft = newAppSlugSchema.safeParse(slug);
  // Exception: the reconciliation creates a built-in part under its factory short name, even if it is reserved for
  // apps of the operator (`core-console`, ADR 0452 — the address forwards).
  const werkKuerzel =
    opts.bestandteil !== undefined && bestandteilDefinition(opts.bestandteil)?.werkKuerzel === slug;
  if (!geprueft.success && !werkKuerzel) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      `Invalid app slug '${slug}': ${geprueft.error.issues[0]?.message ?? 'invalid'}`
    );
  }
  pruefeFremdesBuendel(bundle);
  const origin = opts.origin ?? 'file';
  let created: {
    appId: number;
    dbSchema: string;
    deactivated: ImportDeactivation[];
    schemaRewrite?: ImportSchemaRewrite;
    pathRewrite?: ImportPathRewrite;
  };
  let bestandteil: BestandteilSchluessel | undefined;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // The names of the global secrets in the same transaction: what is called “foreign” here must
    // match the state against which the connectors are created right after.
    const deactivated =
      origin === 'factory'
        ? []
        : planImportDeactivations(bundle, origin, await loadGlobalSecretKeys(client));
    // Unknown menu icons are stored there as `page_icon` and arrive without an icon (ADR 0496).
    if (deactivated.some((d) => d.kind === 'page_icon')) bundle = ohneUnbekannteSeitenIcons(bundle);

    // Database schema (ADR 0210): always derived from the NEW short name and made unique —
    // a bundle carries the name of the source instance, which may already be taken here.
    const dbSchema = await uniqueDbSchemaName(client, deriveDbSchemaName(slug));
    // Queries that name the schema of the source app, and fixed jump targets to its short name, point from
    // here on at the new app (EL10, ADR 0497). An older bundle without `dbSchema` comes from the
    // schema derived from its short name — the usual case; if that does not apply, the
    // rename finds nothing and changes nothing.
    const uebersetzt = buendelFuerApp(
      bundle,
      { slug, dbSchema },
      bundle.application.dbSchema ?? deriveDbSchemaName(bundle.application.slug)
    );
    bundle = uebersetzt.bundle;
    const { schemaRewrite, pathRewrite } = uebersetzt;
    const appRes = await client.query<{ id: number }>(
      'INSERT INTO app.application (slug, name, meta, db_schema) VALUES ($1, $2, $3, $4) RETURNING id',
      [slug, bundle.application.name, JSON.stringify(bundle.application.meta ?? {}), dbSchema]
    );
    const appId = appRes.rows[0]!.id;
    // A built-in part (ADR 0450) is created only via the reconciliation in the process (ADR 0451) — marked in
    // the same transaction. If another app already holds the key, the creation fails on the
    // unique index: a built-in part exists once per instance.
    if (opts.bestandteil) {
      await client.query('UPDATE app.application SET system_key = $1 WHERE id = $2', [
        opts.bestandteil,
        appId,
      ]);
      bestandteil = opts.bestandteil;
    }

    await insertBundleContents(client, appId, bundle, opts.username, deactivated, {
      verweisePruefen: true,
      lautDatei: origin !== 'factory',
    });
    // In the same transaction as the app: an imported app without an owner would be read-only for
    // the importer (S-06).
    if (opts.eigentuemer !== false) await grantOwnerRole(appId, opts.username, client);

    await client.query('COMMIT');
    if (bestandteil) merkeBestandteil(appId, bestandteil);
    created = {
      appId,
      dbSchema,
      deactivated,
      ...(schemaRewrite ? { schemaRewrite } : {}),
      ...(pathRewrite ? { pathRewrite } : {}),
    };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }

  let beispieleAusgelassen: ImportDeactivation[] = [];
  // After the row the structure (owner role, own connection, ADR 0210/0212): first the
  // schema of the app, then the tables of its collections, then the sample data of a template (only
  // on fresh creation, never on restore). If any of that fails, the app is removed again — a
  // half-created app would be worse than a clear error.
  try {
    await ensureAppSchema(created.dbSchema);
    await ensureCollectionTables(created.appId);
    // Queries after the tables (ADR 0219). If one does not fit (foreign table missing here), it stays
    // as a row without a view and appears in the log — the import does not fail on it.
    if ((bundle.savedQueries ?? []).length > 0) {
      await syncSavedQueries(created.appId, {
        replace: bundle.savedQueries ?? [],
        username: opts.username,
      });
    }
    if ((bundle.sampleRecords ?? []).length > 0) {
      // Sample data of a template is the template's, not the importer's (ADR 0630, like B8): written
      // with every row in view — a row rule would otherwise refuse the rows of others. Around the
      // whole transaction: the connection writes the scope at `BEGIN`.
      await runWithRowScope(ALL_ROWS, async () => {
        const seed = await pool.connect();
        try {
          await seed.query('BEGIN');
          await nachweisSetzen(seed, { username: opts.username });
          beispieleAusgelassen = await insertSampleRecords(seed, created.appId, bundle);
          await seed.query('COMMIT');
        } catch (err) {
          await seed.query('ROLLBACK').catch(() => undefined);
          throw err;
        } finally {
          seed.release();
        }
      });
    }
  } catch (err) {
    logger.error(
      { err, appId: created.appId },
      'Imported app could not be completed — removing it'
    );
    await entferneUnfertigeApp(created.appId, created.dbSchema);
    throw err;
  }
  return {
    appId: created.appId,
    slug,
    deactivated: [...created.deactivated, ...ohneRegelnHinweise, ...beispieleAusgelassen],
    ...(created.schemaRewrite ? { schemaRewrite: created.schemaRewrite } : {}),
    ...(created.pathRewrite ? { pathRewrite: created.pathRewrite } : {}),
  };
}

/** The collection schemas of a bundle in the form of the DDL service. */
export function bundleSchemas(
  bundle: AppBundle
): Array<{ collection: string; schema: CollectionSchemaInput }> {
  return (bundle.recordSchemas ?? []).map((rs) => ({
    collection: rs.collection,
    schema: {
      fields: (rs.fields ?? []) as CollectionSchemaInput['fields'],
      ...(rs.keyField ? { keyField: rs.keyField } : {}),
      // Everything the table carries in `meta` belongs to the state — meaning (ADR 0245),
      // combinations and protection (ADR 0302, 0320), domain rules (ADR 0405/0406/0412). Read with
      // the same function as on export: a raw snapshot (own version) and a checked
      // bundle yield the same, and a new field there travels along without an entry here. If the
      // domain rules were missing, the DDL service would keep today's (ADR 0499).
      ...collectionMetaFields(rs as CollectionMetaRaw),
    },
  }));
}

/**
 * A bundle from before a table was renamed lists it under the old name (E5b-1, ADR 0235).
 * The mappings are applied in their order — so chains (a → b → c) and a swap
 * via an intermediate name also work out. A mapping applies only if the bundle knows the old name
 * and not the new one: a state from **after** the rename (perhaps with a new table
 * under the old name) stays as it is.
 */
export async function translateRenamedCollections(
  appId: number,
  bundle: AppBundle
): Promise<AppBundle> {
  const renames = await pool.query<{ old_name: string; new_name: string; db_schema: string }>(
    `SELECT r.old_name, r.new_name, a.db_schema
       FROM app.application_collection_rename r JOIN app.application a ON a.id = r.app_id
      WHERE r.app_id = $1 ORDER BY r.id`,
    [appId]
  );
  let out = bundle;
  for (const r of renames.rows) {
    const names = new Set((out.recordSchemas ?? []).map((s) => s.collection));
    if (!names.has(r.old_name) || names.has(r.new_name)) continue;
    const res = renameInBundle(out, {
      appId,
      schema: r.db_schema,
      from: r.old_name,
      to: r.new_name,
    });
    out = res.bundle;
    const blocked = res.findings.filter((f) => f.kind === 'blocked').map((f) => f.path);
    if (blocked.length > 0) {
      logger.warn(
        { appId, from: r.old_name, to: r.new_name, blocked },
        'Version restore: SQL still names the old table and could not be rewritten safely'
      );
    }
  }
  return out;
}

/**
 * Restore an **existing** app's configuration to a bundle (used by app-wide version restore). The
 * app keeps its identity — same `id`, same `slug`; only its name/meta and all rebuilt child objects
 * are replaced. Wipes exactly the config tables the bundle re-creates (pages/actions/reports/
 * connectors/http-connectors/variables/record-schemas — children cascade from their parents); app payload data
 * (`application_record`/history), roles, audit and the app version history itself stay
 * untouched. All in one transaction. Personal table layouts hang on the elements via cascade —
 * they are rescued onto the new elements via page short name + ref name (ADR 0451).
 * Run history and versions of the **actions** go with the actions on replacement; only with `inPlace`
 * (lifting a built-in part, ADR 0456) do actions, pages, reports, variables, fragments and
 * connectors stay with their identifier, and only what the bundle no longer knows is deleted.
 */
export async function replaceAppFromBundle(
  appId: number,
  stored: AppBundle,
  username: string,
  opts: {
    confirmLoss?: boolean;
    /**
     * Where the version comes from (ADR 0444 § 11, final round R1). `eigen` (default): a state
     * of this app (backup, checkpoint, factory state) — comes back as it was. `fremd`: from an
     * imported bundle — the same rules as an import (pre-check, read confirmations
     * stripped, references checked, switch-offs). `werk`: a delivery — the reconciliation of the
     * built-in parts in the process (ADR 0451) or an explicit `origin=factory` on an app of the
     * operator —, checked like an import, but without switch-offs (like a factory import, ADR 0174).
     */
    herkunft?: BuendelHerkunft;
    /**
     * A **delivery over the operator's state** (reconciliation of the built-in parts, ADR 0451): page
     * and element permissions and the values of the variables belong to the operator and stay
     * (`stand-erhalten.ts`). `vorige` is the most recently applied delivery — by it the
     * variables rule recognizes which value the operator changed (`null`: none known).
     */
    auslieferung?: { vorige: AppBundle | null };
    /**
     * Lifting in place (ADR 0456): reconcile by natural key instead of deleting and recreating —
     * runs, versions, open templates, webhooks, switches and workflow references stay.
     * Only the reconciliation of the built-in parts sets it; version return, undoing a build run and
     * `origin=factory` on apps of the operator keep replacing.
     */
    inPlace?: InPlaceHeben;
  } = {}
): Promise<{
  oauthKeptConnected: string[];
  oauthEnded: string[];
  deactivated: ImportDeactivation[];
  /** What the replacement preserved and what could not be matched (ADR 0451). */
  erhalten: ErhaltBericht;
}> {
  const exists = await pool.query('SELECT 1 FROM app.application WHERE id = $1', [appId]);
  if (exists.rows.length === 0) throw new AppError(404, 'NOT_FOUND', 'App not found');
  const herkunft = opts.herkunft ?? 'eigen';
  if (herkunft !== 'eigen') pruefeFremdesBuendel(stored);
  const ziel = (
    await pool.query<{ slug: string; db_schema: string | null }>(
      'SELECT slug, db_schema FROM app.application WHERE id = $1',
      [appId]
    )
  ).rows[0];
  // A state of another app (imported bundle) or from before this one was renamed (ADR 0269)
  // names its schema and short name — the same translation as on import (ADR 0497). The schema only
  // if the bundle names it explicitly: derived, `laden.` here could mean the grant of another
  // app (ADR 0236). Same names change nothing.
  const umbenannt = await translateRenamedCollections(appId, stored);
  const uebersetzt = ziel?.slug
    ? buendelFuerApp(
        umbenannt,
        { slug: ziel.slug, dbSchema: ziel.db_schema ?? null },
        stored.application.dbSchema ?? null
      )
    : { bundle: umbenannt };
  if ('schemaRewrite' in uebersetzt && uebersetzt.schemaRewrite?.blocked.length) {
    logger.warn(
      { appId, ...uebersetzt.schemaRewrite },
      'Bundle restore: SQL still names the source schema and could not be rewritten safely'
    );
  }
  let bundle = uebersetzt.bundle;
  // Structure first (ADR 0212): the collections of the bundle are reconciled via the DDL service —
  // as a diff in one transaction, never by deleting and recreating the table. If that would
  // cost values (field removed, type mismatch) and is not confirmed, the return aborts here
  // before anything is touched. Collections the bundle does not know stay with their data.
  await applyCollectionSchemas(appId, bundleSchemas(bundle), {
    ...opts,
    ...(bundle.savedQueries ? { savedQueries: bundle.savedQueries } : {}),
    // A bundle is a whole state — including its protection (ADR 0320); loosening fails on existing data.
    protection: 'replace',
    // An older state cannot know a rule added since, nor its field (ADR 0642): it goes as a loss.
    haltloseRegeln: 'drop',
    actor: { username, via: 'bundle' },
  });

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // What hangs on the rows about to be deleted and does not belong to the bundle (ADR 0451): personal
    // layouts always, permissions and variable values in a delivery — read in the same pass.
    const layouts = await sichereLayouts(client, appId);
    const rechte = opts.auslieferung ? await sichereRechte(client, appId) : null;
    let behalteneVariablen: string[] | undefined;
    if (opts.auslieferung) {
      const neu = variablenFuerAuslieferung(
        bundle.variables ?? [],
        await aktuelleVariablen(client, appId),
        opts.auslieferung.vorige ? (opts.auslieferung.vorige.variables ?? []) : null,
        BESTANDTEIL_BETREIBER_VARIABLEN
      );
      bundle = { ...bundle, variables: neu.variablen };
      behalteneVariablen = neu.behalten;
    }

    // Update the app row's name/meta from the snapshot — keep slug + id (the app's identity).
    await client.query('UPDATE app.application SET name = $1, meta = $2 WHERE id = $3', [
      bundle.application.name,
      JSON.stringify(bundle.application.meta ?? {}),
      appId,
    ]);

    let verbindungen: Awaited<ReturnType<typeof sichereVerbindungen>>;
    if (opts.inPlace) {
      // In place (ADR 0456) every connector the bundle still knows stays with its
      // identifier. The connected account (ADR 0442) is still detached and reattached via the same path as on
      // replacement: only so does `pruefeUebertrageneVerbindungen` check the binding against the
      // new version, and a connector the bundle no longer knows ends with a revocation.
      verbindungen = await sichereVerbindungen(client, appId);
      await loeseVerbindungen(client, appId);
    } else {
      // Wipe the config the bundle owns; their children cascade. Records/version-history/roles stay
      // (`insertBundleContents` only reconciles app roles — their members hang on them).
      await client.query('DELETE FROM app.application_page WHERE app_id = $1', [appId]);
      await client.query('DELETE FROM app.application_action WHERE app_id = $1', [appId]);
      await client.query('DELETE FROM app.application_report WHERE app_id = $1', [appId]);
      await client.query('DELETE FROM app.application_connector WHERE app_id = $1', [appId]);
      // Connected accounts (ADR 0442) hang on the connectors via cascade — secure them beforehand, afterwards attach to
      // the connector of the same name if it carries the same binding (finding M3).
      verbindungen = await sichereVerbindungen(client, appId);
      await client.query('DELETE FROM app.application_http_connector WHERE app_id = $1', [appId]);
      await client.query('DELETE FROM app.application_variable WHERE app_id = $1', [appId]);
      await client.query('DELETE FROM app.application_fragment WHERE app_id = $1', [appId]);
    }

    // A foreign version gets the switch-offs of a file import (internal network, connected account,
    // instance secret, operations/headers, code) — computed in the same transaction.
    const deactivated =
      herkunft === 'fremd'
        ? planImportDeactivations(bundle, 'file', await loadGlobalSecretKeys(client))
        : [];
    if (deactivated.some((d) => d.kind === 'page_icon')) bundle = ohneUnbekannteSeitenIcons(bundle);
    const angeglichen = await insertBundleContents(client, appId, bundle, username, deactivated, {
      verweisePruefen: herkunft !== 'eigen',
      lautDatei: herkunft === 'fremd',
      ...(opts.inPlace ? { inPlace: opts.inPlace } : {}),
    });
    const uebertragen = await uebertrageVerbindungen(client, appId, verbindungen);
    const erhalten: ErhaltBericht = {
      layouts: await stelleLayoutsWiederHer(client, appId, layouts),
      ...(rechte ? { rechte: await stelleRechteWiederHer(client, appId, rechte) } : {}),
      ...(behalteneVariablen ? { variablen: behalteneVariablen } : {}),
      ...angeglichen,
    };

    await client.query('COMMIT');
    // What the restore ended is revoked at the provider after the commit (network does not belong
    // in the transaction) and logged.
    await widerrufeBeendete(uebertragen.beendet, username);
    // Does the restored version match the binding recorded on connecting? Otherwise it ends too.
    const geprueft = await pruefeUebertrageneVerbindungen(uebertragen.uebertragen, username);
    return {
      oauthKeptConnected: geprueft.behalten,
      oauthEnded: [...uebertragen.beendet.map((b) => b.name), ...geprueft.beendet],
      deactivated,
      erhalten,
    };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}
