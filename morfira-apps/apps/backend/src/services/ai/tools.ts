import type { BildKanal } from './bild-an-modell.js';
import { pool, queryReadOnly } from '../../db/pool.js';
import { aktuellerNachweis } from './cost-bearer.js';
import { wartendeLaeufeSichern } from '../workflows/wartepunkte.js';
import { localizedText } from '../localized-text.js';
import {
  feldSicht,
  gekuerzt,
  gespeicherteAbfragen,
  bedeutungVomAssistenten,
  ohneBedeutung,
  vertraulicheFelder,
  zeitpunktFelder,
  type FeldSicht,
} from './app-sicht.js';
import { zeilenInOrtszeit, zeitpunktInOrtszeit } from '../records/locale-coerce.js';
import { collectionMetaFields, type CollectionMetaRaw } from '../records/collection-meta.js';
import { feldProfil } from '../records/collection-profile.js';
import { AppError } from '../../middleware/error-handler.js';
import { assertReadOnly } from '../connectors/guards.js';
import { audit } from '../audit-service.js';
import {
  buildSolverPrompt,
  createSolverModelSchema,
  CRUD_FORMS,
  crudPageRequestSchema,
  dataSourceSchema,
  pageHelpSchema,
  pageTitleSchema,
} from '@morfira/zod-schemas';
import { registeredDataSourceTypes } from '../data-sources/registry.js';
import { applyCollectionSchema } from '../records/ddl.js';
import {
  countRecordsByCollection,
  listCollectionTables,
  recordSource,
  resolveCollectionTable,
} from '../records/collection-table.js';
import { loadCollectionSchema } from '../records/record-store.js';
import { RecordValidationError } from '../records/record-schema.js';

import { inferSchemaForApp } from '../records/schema-infer-sources.js';
import { parseSkillManifest, installSkill, listSkillSeams } from '../skills/index.js';
import { suggestAiStepReplacements, stepsFromGraphConfig } from './replacement-advisor.js';
import { findUsages, USAGE_KINDS, type UsageKind } from '../usage-search.js';
import { findHelpDoc, helpLanguage, searchHelpDocs } from '../help.js';
import { getSolverModel, upsertSolverModel } from '../solver/models.js';
import { getRunDetail } from '../monitoring-service.js';
import { runAction } from '../actions/engine.js';
import { buildSystemContextTree } from '../context.js';
import { applyAppVariables } from '../app-variables.js';
import { loadPage } from '../page-service.js';
import { validateBuiltApp } from './builder-validate.js';
import { getOpsStatus } from '../ops/status.js';
import { generateCrudPage, proposeCrudPage, replaceCrudPage } from '../crud-generator-persist.js';
import { spracheVon, text } from '../texte/index.js';
import { importApp } from '../app-transfer.js';
import { buildTemplatePreview } from '../template-preview.js';
import { DIAGNOSTIC_TOOLS } from './tools-diagnostics.js';
import { vorlageAlsAppBuendel } from '../vorlage-anlegen.js';
import { DATEN_TOOLS, aktionsUebersicht } from './tools-daten.js';
import { CONNECTOR_LESE_TOOLS } from './tools-connector-lesen.js';
import { AUFBAU_TOOLS, layoutSicht, listPagesSicht } from './tools-aufbau.js';
import { RECHTE_TOOLS } from './tools-rechte.js';
import { BLICK_TOOLS } from './tools-blick.js';
import { OPERATION_TOOLS } from './tools-operationen.js';
import { VORLAGEN_TOOLS } from './tools-vorlagen.js';
import { indexKopf } from '../http-connectors/openapi-katalog.js';
import { rechteUebersicht } from '../seitenrecht/rechte.js';
import { capJson, reqAppId } from './tools-helfer.js';
import { actionSqlFindings, savedActionSql } from './action-sql-findings.js';
import { anfrageSprache, verlangeBestaetigung, type Bestaetigungsanfrage } from './bestaetigung.js';
import { verlangeFreiePostBestaetigung } from './quell-bestaetigung.js';
import { kanonisch } from './kanonisch.js';
import { behalteUngenanntes, weggefallen, type TabelleVorher } from './neu-definieren.js';
import { assertPollTriggerResolvable, pollTriggerProblems } from '../workflows/abfrage/verweise.js';
import { writeVersionSnapshot } from '../config-versioning.js';
import {
  CREATE_PAGE_MENUE_HINWEIS,
  MENUE_ICON_NOTE,
  menueIconHinweise,
} from './menue-icon-hinweis.js';
import {
  datenmodellHinweise,
  felderJeTabelle,
  keyFieldsByTable,
  gruppiereOberflaeche,
  OBERFLAECHE_NOTE,
  seitenHinweise,
} from './oberflaechen-hinweis.js';
import {
  collectionModels,
  collectPageProblems,
  collectFlowProblems,
  collectSelfLockingWrites,
  collectHttpRequestOverrideProblems,
  pfadAnBasis,
  collectReportProblems,
  collectDesignProblems,
  checkAppearanceContrast,
  resolveAppearance,
  optikGeneration,
  type SeitenTitelMeta,
  findIcons,
  isKnownIcon,
  OPTIK_GENERATION_AKTUELL,
  OPTIK_GENERATIONEN,
  STILE,
  renameRefInElements,
  renameRefInRules,
  huellenPfadeKorrigieren,
  containerZeilenbedarf,
  aufgabeZeilenbedarf,
  formFieldsOnCreate,
  formularArt,
  formularZeilenbedarf,
  formularZeilenbedarfAuto,
  kindKennungen,
  type Appearance,
  type BuilderProblem,
  type DesignLayouts,
  type KnownCollection,
  type PageProblemElement,
  type SchemaFieldRef,
  configHinweisText,
  unbekannteConfigFelder,
  pruefeTabellenAktionen,
  TABELLEN_BUILTINS,
  taskFieldsOf,
  type TaskField,
  type TaskNode,
} from '@morfira/builder-shared';
import type { ConfigSchemaField, LocalizableText, UiRule } from '@morfira/types';
import { descriptorFromOpenApi } from '../http-connectors/index.js';
import { aktivierungsBefund } from '../http-connectors/aktivierung.js';
import { hatVerbindung, nachConnectorAenderung } from '../http-connectors/oauth2-user-verbinden.js';
import { listSecrets } from '../secrets/service.js';
import { placeElement } from './layout-defaults.js';
import { mergeElementConfig } from './element-config-merge.js';
import { formateBeimBauen } from './formate-beim-bauen.js';
import {
  eingabeRichtigstellen,
  ergebnisVervollstaendigen,
  korrekturGrundlage,
} from './bau-korrekturen.js';
import { layoutBefunde } from './layout-befunde.js';
import {
  composePageLayout,
  isSectionKind,
  kopfNachVorn,
  SECTION_KINDS,
  movedBelowSplit,
  type PageSection,
} from './layout-composer.js';
import { PAGE_ARCHETYPES, findPageArchetype } from './page-archetypes.js';
import { getBranding } from '../instance-settings.js';
import { THEME_PRESETS, findThemePreset } from './theme-presets.js';
import {
  actionConfigSchema,
  actionStepSchema,
  normalizeActionConfig,
  workflowConfigSchema,
  workflowPollTriggerSchema,
  httpConnectorConfigSchema,
  appThemeSchema,
  collectionSchemaSchema,
  collectionSchemaIssues,
  recordFieldSchema,
  inferSchemaRequestSchema,
  actionNodeSchema,
  reportBlockSchema,
  reportConfigSchema,
  setAppVariablesSchema,
  type CollectionSchemaInput,
  type RunActionInput,
} from '@morfira/zod-schemas';
import type { LlmToolDef } from './providers/types.js';
import {
  assertConnectorCallsResolvable,
  assertKeineNeuenMethodenUeberschreiber,
  assertOperationSourcesResolvable,
  connectorCallProblems,
  operationSourceProblems,
  quellenDerElemente,
} from '../http-connectors/operation-refs.js';
import { connectorCallLookupFuerApp } from '../http-connectors/operation-stufe.js';
import { imWerkzeug } from '../http-connectors/aufruf-protokoll.js';
import {
  aktionsWirkung,
  aufrufText,
  ausloeserOhneMenschen,
  bindungsProblem,
  connectorSichtProblem,
  gespeicherteBindung,
  ohneMenschenErreichbar,
  workflowWirkung,
  wirkungSatz,
  wirkungText,
} from './agenten-automatik.js';
import { agentStand, eingeschaltet } from '../workflows/automatik-herkunft.js';
import {
  agentenQuellenSatz,
  assertBerichtsQuellenFuerAgent,
  pruefeQuelleFuerAgent,
  type AgentenQuellenGrund,
} from '../http-connectors/agenten-quellen.js';
import type { JwtPayload } from '../../middleware/auth.js';

/** Records per collection in the shape of the former `GROUP BY` query (ADR 0211). */
async function recordCountRows(appId: number): Promise<{ rows: Array<Record<string, unknown>> }> {
  const counts = await countRecordsByCollection(pool, appId);
  return { rows: [...counts].map(([collection, records]) => ({ collection, records })) };
}

// Spacing for generated step-graph node positions (canvas pixels): depth → y, branch column → x.
// Kept well above node size so the editor never renders steps stacked on top of each other.
/** The app whose connectors a workflow step sees: its target app, otherwise only instance-wide ones. */
const workflowStepApp = (node: Record<string, unknown>): number | null =>
  typeof node['targetAppId'] === 'number' ? node['targetAppId'] : null;

const ROW_GAP = 110;
const COL_GAP = 220;

/** Entry of the follow-up question when an enabled automation would get new steps (ADR 0448). */
const NEUE_SCHRITTE_TAT = 'Keeping this switched-on automation running with the new steps';

/** Who/what the agent acts on behalf of. The agent is admin-operated (the route is admin-only). */
export interface AgentToolContext {
  appId: number | null;
  username: string;
  /**
   * The run in which this tool works (ADR 0120). Every audit entry carries it along so that the
   * action trail becomes attributable — without duplicating it. If it is missing (log not
   * writable), the audit stays as before.
   */
  runId?: number | null;
  /**
   * Binds the run to **exactly this** app (ADR 0129, spike V6).
   *
   * Without it the `appId` parameter wins over the context: an agent that sends `appId: 205`
   * works in app 205 — even if the run was started in app 203. In runs 23–26 this
   * happened twelve times (`get_app_overview` with 1, 2, 3, 4, 5), reading and without intent; the
   * named apps did not exist. Had they existed, the access would have gone through — the agent
   * runs with an admin's permissions.
   *
   * For a test bench that runs runs in a throwaway app of the operations instance, this is the
   * decisive boundary: when it is set, a differing `appId` is **rejected** instead of being
   * silently followed.
   */
  lockedAppId?: number | undefined;
  /**
   * The last message the **human** wrote in this run — raw, without UI context and
   * diagnostics bundle (ADR 0169). Consent to a delete tool hangs on it alone; if it is
   * missing, nothing is deleted.
   */
  humanMessage?: string | undefined;
  /** Open requests for consent of this run — the agent loop attaches them to the response. */
  confirmations?: Bestaetigungsanfrage[] | undefined;
  /**
   * `mcp`: a foreign agent via MCP building (ADR 0427) — **no human in the conversation**. A follow-up
   * question with code can never be answered here; the message says so honestly (follow-up acceptance to ADR 0446).
   */
  kanal?: 'mcp' | undefined;
  /**
   * The session of the human who started the run (ADR 0396). `look_at_page` opens a page
   * **as them**, with a token of two minutes — not with permissions the run would not otherwise have.
   * If it is missing (test bench, tests), the tool reports "not available".
   */
  sitzung?: Sitzung | undefined;
  /**
   * The image path of a build run (ADR 0490): `look_at_page` puts photos in, the agent loop attaches
   * them to the tool result. If it is missing (MCP, skill runtime, tests), there is no image.
   */
  bildKanal?: BildKanal | undefined;
  /**
   * The language of the person the run works for (Mehrsprachigkeit AP9) — the server's texts to them
   * (confirmation requests) are written in it, while everything the model reads stays English. If it
   * is missing, the instance's language applies (`anfrageSprache`).
   */
  sprache?: string | undefined;
}

/** What a session token carries about the human — without ID, expiry and revocation time. */
export type Sitzung = Pick<
  JwtPayload,
  'userId' | 'username' | 'displayName' | 'domain' | 'roles' | 'isAdmin' | 'isSuperAdmin'
>;

export interface AgentTool {
  definition: LlmToolDef;
  handler: (input: Record<string, unknown>, ctx: AgentToolContext) => Promise<string>;
  /**
   * The result carries content that the admin did not write — records, webhook bodies,
   * step outputs, responses of third-party services, browser errors (ADR 0169). The agent loop
   * then wraps it as `untrusted_data`.
   */
  untrustedOutput?: true;
}

/** Like `reqAppId`, but for reading tools that can also do without an app. */
function optAppId(input: Record<string, unknown>, ctx: AgentToolContext): number | null {
  if (ctx.lockedAppId != null) return reqAppId(input, ctx);
  return typeof input['appId'] === 'number' && input['appId'] !== 0
    ? (input['appId'] as number)
    : ctx.appId;
}

/**
 * The note when a work surface (`fit: "viewport"`) becomes a scrolling page (demo finding
 * EA3, ADR 0500 G6). It said "This call did not pass fit" — even when the call expressly
 * demanded `scroll`, as in M2c in the acceptance round: there `fill` was dropped at the same time, and the
 * list then stood in a box of fixed height (7 of 12 rows) without anyone looking. The
 * note now names what happened, and the loss of the fill.
 */
export function fitHinweis(fitAngegeben: boolean, fuelltNoch: boolean): string {
  const was = fitAngegeben
    ? 'This call switched it to fit "scroll", so the page now scrolls as a whole.'
    : 'This call did not pass fit, so the page now scrolls as a whole.';
  const fuellung = fuelltNoch
    ? ''
    : ' No section has fill: true any more — the main list no longer grows with the screen: it keeps a fixed height and scrolls inside it while the page scrolls too, so fewer rows are visible than before. On a list page that is usually WORSE.';
  return (
    `This page WAS a workspace (fit "viewport": nothing scrolled, the main list filled the screen). ${was}${fuellung}` +
    ' If that was not intended, call layout_page again with fit "viewport" and fill: true on the main list section — and keep the side column short enough for the screen.'
  );
}

/**
 * Checks an element type **before** an element is created with it (finding B10, ADR 0123).
 *
 * `add_element` so far required only that `elementType` is not empty. An agent that invented `api-card`
 * or `action` got no feedback — the element was saved and renders at runtime as "Unbekannter Typ"
 * (unknown type). In twelve runs 35 elements arose this way, six of them with an invented type.
 *
 * Valid is what has a `config_schema` (the built stock) **or** is declared as a runtime type
 * (ADR 0003). Both are in the database — the same source from which `list_element_types`
 * builds its answer. A typed-in list would be wrong as soon as a type is added.
 *
 * The message names **similar** names first: whoever invents `api-card` usually means `detail-card`,
 * and a list of 60 types helps less than three matching ones.
 */
async function assertValidElementType(elementType: string): Promise<void> {
  const res = await pool.query<{ typ: string }>(
    `SELECT replace(scope, 'element.', '') AS typ FROM app.config_schema WHERE scope LIKE 'element.%'
     UNION SELECT type_key AS typ FROM app.element_type_manifest`
  );
  const bekannt = res.rows.map((r) => r.typ);
  if (bekannt.includes(elementType)) return;

  // "api-card" → "detail-card", "card": shared word parts beat alphabetical proximity.
  const teile = elementType.split(/[-_]/).filter((t) => t.length > 2);
  const nah = bekannt.filter((t) => teile.some((teil) => t.includes(teil))).slice(0, 5);
  const hinweis = nah.length > 0 ? `Did you mean: ${nah.join(', ')}? ` : '';
  throw new AppError(
    400,
    'VALIDATION_ERROR',
    `Unknown element type "${elementType}". ${hinweis}` +
      `Call list_element_types for the full list — do not invent types.`
  );
}

/**
 * Checks a data source **before** it is saved (finding B6, ADR 0122).
 *
 * `add_element` and `update_element` wrote it unchecked into the database, although their
 * description promises "Validated" — the input structure was checked, not its content. An
 * agent that invented `type: "connector"` got no feedback; the element stayed silently empty at
 * runtime, and nobody could see why.
 *
 * The message names the **valid types from the registry**, not a second-hand list:
 * only this way does the agent correct itself in the same run instead of guessing — and only this way does it stay correct
 * when a new source type is added.
 */
function assertValidDataSource(ds: Record<string, unknown> | undefined): void {
  if (!ds) return;

  // First the **field names** (ADR 0124). Zod is not `strict`: an unknown field is silently
  // discarded when parsing, `safeParse` reports success — but the original is stored together with the
  // field. That is exactly how `filter: "record_key = …"` got through: valid are
  // `filters` and `where`, and the source afterwards delivered all rows unfiltered.
  const bekannt = Object.keys(dataSourceSchema.shape);
  const fremd = Object.keys(ds).filter((k) => !bekannt.includes(k));
  if (fremd.length > 0) {
    const nah = bekannt.filter((k) => fremd.some((f) => k.startsWith(f) || f.startsWith(k)));
    if (Array.isArray(ds['filter'])) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'dataSource has unknown field "filter". A LIST of conditions is `where`; a simple ' +
          'column→value map is `filters` (object).'
      );
    }
    // ADR 0129, test bench runs 30/31: "Did you mean: filters?" named the right **name** —
    // and the next turn wrote `filters: [...]` instead of `{…}`. Two steps for the same thing.
    // Whoever suggests a name should also name its shape; the suggestion otherwise costs as
    // much budget as it saves.
    const hinweis = nah.length > 0 ? `Did you mean: ${nah.map(mitForm).join(', ')}? ` : '';
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      `dataSource has unknown field(s): ${fremd.join(', ')}. ${hinweis}` +
        `Valid fields: ${bekannt.sort().join(', ')}.`
    );
  }

  const parsed = dataSourceSchema.safeParse(ds);
  if (parsed.success) return;
  const erste = parsed.error.issues[0];
  const wo = erste?.path.join('.') || 'dataSource';
  const typen = registeredDataSourceTypes().sort().join(', ');
  // A signpost for the one name nobody guesses (ADR 0125): an HTTP source is called `api`.
  // "http" suggests itself to an agent and is not similar enough to `api` for a suggestion —
  // twice in a row the same task failed exactly because of that.
  const wink =
    wo === 'type'
      ? ' For an HTTP/REST source use type "api" (with httpConnectorId or endpoint).'
      : '';
  throw new AppError(
    400,
    'VALIDATION_ERROR',
    `dataSource is invalid at "${wo}": ${erste?.message ?? 'unknown'}. Valid types: ${typen}.${wink}`
  );
}

/**
 * Checks that a given HTTP connector **exists** in this app (ADR 0128).
 *
 * Run 26 wrote `httpConnectorId: 1` — the ID does not exist; TMDb is 73 in this app.
 * The way there is recognizable in the log: its first call `get_app_overview({appId: 1})`
 * failed with "App not found", after that it found the app via `list_apps` — **but never asked the
 * overview again**. And that is where the connector list is (ADR 0125). It carried the 1 from its
 * guessing attempt along.
 *
 * It was saved without complaint, and the card stayed empty at runtime: the same "silently wrong"
 * that ADR 0124, 0126 and 0127 have already closed in other places. The message names the
 * existing connectors **with name and ID** — the agent should be able to correct itself in the same
 * run instead of guessing a second time.
 */
async function assertHttpConnectorExists(
  ds: Record<string, unknown> | undefined,
  appId: number | null
): Promise<void> {
  const id = ds?.['httpConnectorId'];
  if (typeof id !== 'number' || appId == null) return;
  const res = await pool.query<{ id: number; name: string }>(
    'SELECT id, name FROM app.application_http_connector WHERE app_id = $1 ORDER BY name',
    [appId]
  );
  if (res.rows.some((r) => r.id === id)) return;
  const vorhanden =
    res.rows.length > 0
      ? res.rows.map((r) => `${r.name} (${r.id})`).join(', ')
      : 'none — create one with scaffold_http_connector';
  throw new AppError(
    400,
    'VALIDATION_ERROR',
    `httpConnectorId ${id} does not exist in this app. Available: ${vorhanden}. ` +
      'Get the ids from get_app_overview — never guess them.'
  );
}

/**
 * Checks the row and header actions of a table **before** they are saved (finding BA19).
 *
 * The assistant invented a bulk-delete key for `headerActions`; the build tool saved it, and the
 * button never appeared — the browser offers only registered standard actions. Same "silently
 * wrong" as with the connector id above, same answer: reject and name what is valid
 * (`TABELLEN_BUILTINS`, the one list shared with the browser) — for `actionId` the existing actions
 * with name and id.
 */
async function assertTabellenAktionen(
  elementType: string,
  config: Record<string, unknown> | null | undefined,
  appId: number
): Promise<void> {
  if (elementType !== 'table') return;
  const { probleme, actionIds } = pruefeTabellenAktionen(config?.['options']);
  const erstes = probleme[0];
  if (erstes) {
    const wo = `options.${erstes.liste}[${erstes.index}]`;
    if (erstes.art === 'action_id_ungueltig') {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        `${wo}.actionId must be the numeric id of an action of this app, got ${JSON.stringify(erstes.actionId)}. Call list_actions for the ids.`
      );
    }
    const gueltig = erstes.erlaubt.join(', ');
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      erstes.art === 'builtin_unbekannt'
        ? `${wo}.builtin "${erstes.builtin}" is not a standard table action. Valid in ${erstes.liste}: ${gueltig}. Do not invent builtins — for other logic use an actionId (list_actions / create_action).`
        : `${wo}.builtin "${erstes.builtin}" does not belong in ${erstes.liste} (it is offered at: ${(TABELLEN_BUILTINS[erstes.builtin] ?? []).join(', ')}). Valid in ${erstes.liste}: ${gueltig}.` +
            (erstes.liste === 'headerActions'
              ? ' Bulk delete of the selected rows: { "type": "run_action", "builtin": "record_delete_selected", "bulk": true }.'
              : '')
    );
  }
  if (actionIds.length === 0) return;
  const res = await pool.query<{ id: number; name: string }>(
    'SELECT id, name FROM app.application_action WHERE app_id = $1 ORDER BY id',
    [appId]
  );
  const vorhanden = new Set(res.rows.map((r) => r.id));
  const fehlend = actionIds.filter((id) => !vorhanden.has(id));
  if (fehlend.length === 0) return;
  const liste =
    res.rows.length > 0
      ? res.rows
          .slice(0, 10)
          .map((r) => `${r.name} (${r.id})`)
          .join(', ') + (res.rows.length > 10 ? ', …' : '')
      : 'none';
  throw new AppError(
    400,
    'VALIDATION_ERROR',
    `Table action actionId ${fehlend.join(', ')} does not exist in this app. Existing actions: ${liste}. ` +
      'Call list_actions for the full list — never guess ids.'
  );
}

/**
 * Resolves the one name mix-up that arises from the **task text** (ADR 0129).
 *
 * A task says "filtered on `record_key = …`" — and the agent writes `filter`. The field is
 * called `filters`. In test bench runs 31–34 this happened **four times**, each time a
 * lost step with a budget of fourteen; the message named the right name, but
 * the error cost the turn anyway.
 *
 * **Why tolerance and not rejection** (the boundary from ADR 0124/0126/0127): a `filter` that is
 * an **object** can only mean `filters` — there is no second field of this shape. If it is
 * a **list**, `where` would be meant, and that is a guess: then it stays with the rejection, which
 * now names `where`.
 */
function loeseNamensAliase(
  ds: Record<string, unknown> | undefined
): Record<string, unknown> | undefined {
  if (!ds || !('filter' in ds) || 'filters' in ds) return ds;
  const wert = ds['filter'];
  if (Array.isArray(wert) || wert === null || typeof wert !== 'object') return ds;
  const rest = { ...ds };
  delete rest['filter'];
  return { ...rest, filters: wert };
}

/**
 * A field name with its shape, read from the Zod schema — `filters (object)`.
 *
 * From the schema, not from a maintained list: a second list goes stale as soon as someone adds a
 * field, and nobody notices.
 */
function mitForm(feld: string): string {
  // `filters` is a ZodOptional around a ZodRecord: without unwrapping, the help reported "optional",
  // which tells nobody whether an object or a list is expected — exactly the open question.
  type ZodDef = { _def?: { typeName?: string; innerType?: ZodDef } };
  let def = (dataSourceSchema.shape as Record<string, ZodDef>)[feld];
  for (let i = 0; i < 8 && def?._def?.innerType; i++) def = def._def.innerType;
  const form = {
    ZodRecord: 'object',
    ZodObject: 'object',
    ZodArray: 'array',
    ZodString: 'string',
    ZodNumber: 'number',
    ZodBoolean: 'boolean',
  }[def?._def?.typeName ?? ''];
  return form ? `${feld} (${form})` : feld;
}

/**
 * The menu icon from the input of `create_page`/`generate_crud_page` (ADR 0480, 0491): checked as in
 * `set_navigation` before anything is written — an unknown name showed nothing (D9). Empty if
 * none came; none is guessed.
 */
function menueIconAusEingabe(input: Record<string, unknown>): string {
  const icon = typeof input['icon'] === 'string' ? input['icon'].trim() : '';
  if (icon && !isKnownIcon(icon)) {
    const vorschlag = findIcons(icon.split(':').pop() ?? icon, 8);
    throw new AppError(
      400,
      'BAD_REQUEST',
      `unknown icon "${icon}" — icons are "boxicons:<name>"${vorschlag.length > 0 ? `, e.g. ${vorschlag.join(', ')}` : ' (e.g. boxicons:bx-home)'}.`
    );
  }
  return icon;
}

/** The grid that `composePageLayout` builds (row height and gap in px). */
const RASTER = { rowHeight: 60, gap: 8 };

/**
 * Height per `record-form` of the page from its fields (EL7): the ones the create form shows
 * (`formFieldsOnCreate`, ADR 0641) — configured and completed from the table's schema, otherwise the
 * whole schema, in both cases without auto fields. When editing, auto fields
 * are added; then the form scrolls inside, instead of every entry
 * form carrying an empty area. Without a table or schema it stays with the default.
 */
async function formularHoehen(
  appId: number,
  rows: ReadonlyArray<{
    id: number;
    element_type: string;
    config: unknown;
    data_source?: unknown;
  }>,
  seitenSlug?: string,
  generation = 1
): Promise<Map<number, number>> {
  const out = new Map<number, number>();
  for (const r of rows) {
    if (r.element_type === 'workflow-interaction' && seitenSlug) {
      const felder = await aufgabenFelderDerSeite(seitenSlug);
      if (felder) out.set(r.id, aufgabeZeilenbedarf(felder, RASTER));
      continue;
    }
    if (r.element_type !== 'record-form') continue;
    const c = (r.config ?? {}) as Record<string, unknown>;
    const schema =
      typeof c['collection'] === 'string' && c['collection'] !== ''
        ? await loadCollectionSchema(pool, appId, c['collection']).catch(() => null)
        : null;
    const sichtbar = formFieldsOnCreate<SchemaFieldRef>(c, r.data_source, schema ?? undefined).map(
      (f) => ({ ...f, type: f.type ?? '' })
    );
    if (sichtbar.length === 0) continue;
    const titel = typeof c['title'] === 'string' && c['title'].trim() !== '';
    // The same rule as the form (ADR 0485/0491): without `layout`, from generation 2 on it is by itself
    // two-column — up to here the height calculated every form without `grid` as single-column.
    const art = formularArt(c['layout'], generation);
    if (art === 'auto') {
      out.set(r.id, formularZeilenbedarfAuto(sichtbar, c['groups'], RASTER, titel));
      continue;
    }
    const spalten = art === 'raster' ? Number(c['gridCols'] ?? 2) || 2 : 1;
    out.set(r.id, formularZeilenbedarf(sichtbar, spalten, RASTER, titel));
  }
  return out;
}

/**
 * The contract fields of the tasks that point to this page (`pageSlug`, ADR 0416) — with several,
 * the longest list. `null` if no active task names the page: then the default stays.
 * Workflows belong to no app; a same-named slug of another app costs at most height.
 */
async function aufgabenFelderDerSeite(slug: string): Promise<TaskField[] | null> {
  const { rows } = await pool.query<{ node: TaskNode }>(
    `SELECT n AS node
       FROM app.workflow w, jsonb_array_elements(w.config->'nodes') n
      WHERE w.is_active AND n->>'type' = 'user_interaction' AND n->>'pageSlug' = $1`,
    [slug]
  );
  let laengste: TaskField[] | null = null;
  for (const r of rows) {
    const felder = taskFieldsOf(r.node);
    if (!laengste || felder.length > laengste.length) laengste = felder;
  }
  return laengste;
}

/**
 * Which child IDs this call **adds** — removed ones do not matter here.
 *
 * All three shapes, not only `children`: tabs carry their children in `tabs[].children`, the
 * assistant in `steps[].children`. Until 2026-10-30 this place read only `children` — on the page
 * "Bücher" (app "Listen") every field of the second tab therefore stood open a second time under
 * the tabs, and the button "Buch speichern" (save book) ran twice on every Enter.
 */
function kinderDifferenz(vorher: unknown, nachher: unknown): number[] {
  const alt = new Set(kindKennungen(vorher));
  return kindKennungen(nachher).filter((id) => !alt.has(id));
}

/**
 * Takes elements out of **all** breakpoint layouts of a page (ADR 0129, L11).
 *
 * All three, not only `default`: an element that is still on the page on the phone and in the dialog
 * on the desktop would be an error that nobody looks for.
 */
async function entferneAusLayout(pageId: number, elementIds: number[]): Promise<void> {
  await pool.query(
    `UPDATE app.application_page_layout
        SET layout = jsonb_set(layout, '{items}', COALESCE((
              SELECT jsonb_agg(i) FROM jsonb_array_elements(layout->'items') i
               WHERE NOT ((i->>'elementId')::int = ANY($2::int[]))
            ), '[]'::jsonb)),
            updated_at = NOW()
      WHERE page_id = $1`,
    [pageId, elementIds]
  );
}

/**
 * Checks the element config for the one structure that three types share and that an agent
 * reliably guesses wrong: `children` (ADR 0124).
 *
 * `container`, `form` and `dialog` expect **element IDs** there. In the `config_schema` the type
 * is only "json" — the structure cannot be expressed there, so nobody catches it. An agent
 * wrote `[{ "ref": "detail_card_3" }]`, it was saved, and the dialog stayed empty at runtime:
 * `ElementChild` looks for a number and finds an object.
 *
 * Deliberately **only this one structure**, not the whole config: a generic check against
 * `config_schema` would raise false alarms on nested and deliberately open fields —
 * and a guard with false alarms gets switched off.
 */
function assertValidElementConfig(config: Record<string, unknown> | undefined): void {
  // The data source stands **next to** the config, not in it (ADR 0126). An agent once built it
  // completely right in content — and put it in `config`. The element arose without a
  // data source, and no check fired: it looks at the parameter that did not exist.
  if (config && 'dataSource' in config) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'dataSource belongs NEXT TO config, not inside it: ' +
        '{ elementType, config: { … }, dataSource: { … } }.'
    );
  }
  const children = config?.['children'];
  if (children === undefined || children === null) return;
  const ok =
    Array.isArray(children) && children.every((c) => typeof c === 'number' && Number.isInteger(c));
  if (ok) return;
  throw new AppError(
    400,
    'VALIDATION_ERROR',
    'config.children must be an array of element IDs (numbers), e.g. [42, 43] — ' +
      'not refs or objects. Call list_page_elements to get the ids.'
  );
}

/**
 * Notes on unknown config fields (ADR 0389) — as `warnings` on the tool response, not as a
 * rejection: saving continues, but the assistant learns that the field has no effect.
 */
async function configWarnungen(
  elementType: string,
  config: Record<string, unknown> | undefined
): Promise<string[]> {
  if (!config) return [];
  // A note must never topple saving — if the schema query fails, there is none.
  try {
    const res = await pool.query<{ field_key: string }>(
      'SELECT field_key FROM app.config_schema WHERE scope = $1',
      [`element.${elementType}`]
    );
    return unbekannteConfigFelder(
      elementType,
      config,
      (res?.rows ?? []).map((r) => r.field_key)
    ).map(configHinweisText);
  } catch {
    return [];
  }
}

/** Platform tables that `query_database` does not read — and the tool that shows them. */
const PLATFORM_TABLE_TOOLS: Array<[RegExp, string]> = [
  [/\bapplication_page(_element|_layout|_ui_rule)?\b/i, 'list_pages / list_page_elements'],
  [/\bconfig_schema\b/i, 'get_config_help / list_element_types / search_help'],
  [/\bhelp_doc\b/i, 'search_help / get_config_help'],
  [/\bapplication_report\b/i, 'list_reports / get_report'],
  [/\bapplication_(collection|record_schema)\b/i, 'list_collections / describe_collection'],
  [/\bapplication_action\b/i, 'list_actions / get_action'],
  [/\bapplication_workflow\b/i, 'list_workflows / get_workflow'],
  [/\baudit_log\b/i, 'get_audit'],
  [/\bapplication\b/i, 'get_app_overview / list_apps'],
];

/**
 * Note when `query_database` fails on a platform table (pure, finding D4): the tables
 * are not in the app role's search path or are blocked; every query failed, and the
 * assistant felt its way along via information_schema. Only for "does not exist" (42P01) or
 * "no permission" (42501) — other errors stay as they are.
 */
export function platformTableHint(sql: string, err: unknown): string | null {
  const code = (err as { code?: unknown } | null)?.code;
  if (code !== '42P01' && code !== '42501') return null;
  const werkzeuge = [
    ...new Set(PLATFORM_TABLE_TOOLS.filter(([re]) => re.test(sql)).map(([, t]) => t)),
  ];
  if (werkzeuge.length === 0) return null;
  return `query_database reads the app's DATA only — platform tables are not readable here. Use ${werkzeuge.join('; ')} instead (search_help finds config examples).`;
}

/** The step types of an action as the schema knows them (`actionStepSchema`). */
const ACTION_STEP_TYPES: readonly string[] = actionStepSchema.options.map(
  (o) => o.shape.type.value as string
);
/** Obvious names that do not exist — with the right one (finding D18: `sql` instead of `query`). */
const STEP_TYPE_SYNONYMS: Record<string, string> = {
  sql: 'query',
  select: 'query',
  sql_query: 'query',
  insert: 'upsert_record',
  update_record: 'upsert_record',
  http: 'http_request',
  email: 'send_email',
  if: 'condition',
  loop: 'for_each',
};

/**
 * Unknown step types of an action as **one** readable message (pure). Zod reported only
 * `invalid_union_discriminator`, and each of the five SQL actions in the roofer run failed
 * on it first (D18). Now the right name and the list of valid types are in it.
 */
export function actionStepTypeProblem(nodes: Array<Record<string, unknown>>): string | null {
  const falsch = [
    ...new Set(
      nodes
        .map((n) => n['type'])
        .filter((t): t is string => typeof t === 'string' && t !== 'start')
        .filter((t) => !ACTION_STEP_TYPES.includes(t))
    ),
  ];
  if (falsch.length === 0) return null;
  const teile = falsch.map((t) =>
    STEP_TYPE_SYNONYMS[t] ? `"${t}" (use "${STEP_TYPE_SYNONYMS[t]}")` : `"${t}"`
  );
  return `Unknown step type ${teile.join(', ')}. Valid action step types: ${ACTION_STEP_TYPES.join(', ')}.`;
}

/**
 * `generate_crud_page` with `replacePageId` (finding D12): regenerate the content of an existing page.
 * The old elements are dropped — hence the same consent as for deleting (ADR 0169).
 * Several pages = several codes, which the human can confirm in **one** message.
 */
async function ersetzeCrudSeite(
  input: Record<string, unknown>,
  ctx: AgentToolContext,
  appId: number,
  collection: string
): Promise<string> {
  const pageId = input['replacePageId'];
  if (typeof pageId !== 'number' || !Number.isInteger(pageId)) {
    throw new AppError(400, 'BAD_REQUEST', 'replacePageId must be a page id (number)');
  }
  if (input['slug'] !== undefined) {
    throw new AppError(400, 'BAD_REQUEST', 'replacePageId keeps the page slug — omit slug');
  }
  const parsed = crudPageRequestSchema.safeParse({
    ...(input['form'] !== undefined ? { form: input['form'] } : {}),
    ...(input['title'] !== undefined ? { title: input['title'] } : {}),
  });
  if (!parsed.success) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      `Invalid input: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`
    );
  }
  const cur = await pool.query<{ slug: string; title: unknown; elemente: number }>(
    `SELECT p.slug, p.meta->'title' AS title,
            (SELECT count(*)::int FROM app.application_page_element e WHERE e.page_id = p.id) AS elemente
       FROM app.application_page p WHERE p.id = $1 AND p.app_id = $2`,
    [pageId, appId]
  );
  const seite = cur.rows[0];
  if (!seite) throw new AppError(404, 'PAGE_NOT_FOUND', 'Page not found in this app');
  const form = parsed.data.form ?? 'list';
  const offen = verlangeBestaetigung(ctx, {
    werkzeug: 'generate_crud_page',
    appId,
    ziel: `replace:${pageId}:${collection}:${form}`,
    beschreibung: text(
      anfrageSprache(ctx),
      seite.elemente === 1 ? 'bau.seiteNeuErzeugenEins' : 'bau.seiteNeuErzeugenMehrere',
      {
        titel: localizedText(seite.title) || seite.slug,
        slug: seite.slug,
        n: seite.elemente,
        collection,
      }
    ),
  });
  if (offen) return offen;
  // The generated texts (empty text, form title) in the builder's language (Mehrsprachigkeit AP5).
  const ersetzt = await replaceCrudPage(appId, pageId, collection, {
    ...parsed.data,
    sprache: await spracheVon(ctx.username),
  });
  await audit({
    appId,
    username: ctx.username,
    runId: ctx.runId ?? null,
    action: 'update',
    objectType: 'application_page',
    objectId: pageId,
    before: { elements: ersetzt.replacedElements },
    after: { crudFor: collection, slug: ersetzt.slug, form: ersetzt.form, replaced: true },
  });
  return JSON.stringify({ replaced: true, ...ersetzt });
}

/** Postgres unique-constraint violation (SQLSTATE 23505) — e.g. a duplicate slug/ref name. */
function isUniqueViolation(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: string }).code === '23505';
}

/**
 * Builds the node/edge graph for action and workflow configs from an ordered step list:
 * linear start → s0 → s1 …; a step from `verzweigungen` branches via its outputs
 * (condition 'true'/'false', approval 'approved'/'rejected', user_interaction 'released'/'rejected' …),
 * with then/else into branches, without them it continues at the yes output (ADR 0418); the steps
 * after it continue after the branch taken (meeting point as after if/else). The agent supplies only
 * step bodies; IDs/edges/positions arise here (depth → y, branch column → x, with real spacing so
 * that the editor stacks nothing). Shared by create_action/update_action and
 * create_workflow/update_workflow (ADR 0085) — validation against the respective config schema
 * stays with the caller.
 */
/**
 * The outputs of the branching steps as the engines know them (`graph-run.ts`
 * `BRANCHING_TYPES`): `[yes, no]`. A step from this table **never** attaches the next one to
 * `out` — the engine follows only the decision's output for it, an `out` edge would lead nowhere
 * (ADR 0418).
 */
export const AKTION_VERZWEIGUNGEN: Readonly<Record<string, readonly [string, string]>> = {
  condition: ['true', 'false'],
};
export const WORKFLOW_VERZWEIGUNGEN: Readonly<Record<string, readonly [string, string]>> = {
  condition: ['true', 'false'],
  ai_condition: ['true', 'false'],
  council: ['consensus', 'dissent'],
  // Core's agent (ADR 0510): done or an approval is waiting.
  agent: ['done', 'pending'],
  approval: ['approved', 'rejected'],
  user_interaction: ['released', 'rejected'],
};
/** Wait points of a human: without branches the rejection ends the run (ADR 0418). */
const MENSCHEN_WARTEPUNKTE = new Set(['approval', 'user_interaction']);

/**
 * Branching steps with **several** outputs that carry no yes/no branches (`then`/`else`):
 * `switch` (one output per case and the fallback) and — only in actions — `try` (`success`/`error`).
 * The engine follows only the output that the step reports for them (`graph-run.ts`
 * `BRANCHING_TYPES`); the next step therefore attaches to **every** output so that it runs after
 * every case. Until 2026-11-13 it attached to `out` — and never ran (reproduced with `create_workflow`).
 */
function mehrwegAusgaenge(step: Record<string, unknown>): string[] | null {
  if (step['type'] === 'switch') {
    const faelle = Array.isArray(step['cases'])
      ? (step['cases'] as Array<{ handle?: unknown }>)
          .map((c) => c?.handle)
          .filter((h): h is string => typeof h === 'string' && h !== '')
      : [];
    const rueckfall =
      typeof step['defaultHandle'] === 'string' && step['defaultHandle'] !== ''
        ? step['defaultHandle']
        : 'default';
    return [...new Set([...faelle, rueckfall])];
  }
  if (step['type'] === 'try') return ['success', 'error'];
  return null;
}

function buildStepGraph(
  steps: Array<Record<string, unknown>>,
  verzweigungen: Readonly<Record<string, readonly [string, string]>>
): {
  nodes: Array<Record<string, unknown>>;
  edges: Array<Record<string, unknown>>;
  /** Corrected paths past the response envelope of a retrieval — for the tool's result. */
  pfadBerichtigt: string[];
} {
  const nodes: Array<Record<string, unknown>> = [
    { type: 'start', id: 'start', position: { x: 0, y: 0 } },
  ];
  const edges: Array<Record<string, unknown>> = [];
  let counter = 0;
  /** An open end of the chain: from here the edge to the next step departs. */
  type Ende = { id: string; handle: string };
  // After a branching it continues as after an if/else: the next step attaches to the ends of
  // **both** branches (a branch without steps ends at the branching's own handle). Until
  // 2026-10-30 a branching step ended the chain, and everything after it dropped out **silently** —
  // on the page "Bücher" the adoption of the book data including the error message, while the tool
  // reported `updated: true`. The engine runs the meeting point once (`walkGraph`, `visited`).
  const addSteps = (
    list: Array<Record<string, unknown>>,
    offen: Ende[],
    depth: number,
    col: number
  ): { offen: Ende[]; depth: number } => {
    let enden = offen;
    let d = depth;
    for (const raw of list) {
      const {
        then: thenSteps,
        else: elseSteps,
        ...step
      } = raw as {
        then?: Array<Record<string, unknown>>;
        else?: Array<Record<string, unknown>>;
      } & Record<string, unknown>;
      const id = `n${counter++}`;
      nodes.push({ ...step, id, position: { x: col * COL_GAP, y: d * ROW_GAP } });
      for (const ende of enden) {
        edges.push({
          id: `e${edges.length}`,
          source: ende.id,
          target: id,
          sourceHandle: ende.handle,
        });
      }
      const mehrweg = mehrwegAusgaenge(step);
      if (mehrweg) {
        enden = mehrweg.map((handle) => ({ id, handle }));
        d += 1;
        continue;
      }
      const branches = verzweigungen[step['type'] as string];
      if (branches && !Array.isArray(thenSteps) && !Array.isArray(elseSteps)) {
        // Branching step without branches (ADR 0418): the next step attaches to the yes output;
        // to the no output only if the step does not end there — a rejection ends the run
        // (an offer that was "returned" does not go out anyway), a condition with
        // `onFalse: "stop"` likewise. Before, it attached to `out`, which the engine never follows.
        const neinEndet =
          MENSCHEN_WARTEPUNKTE.has(step['type'] as string) || step['onFalse'] === 'stop';
        enden = [{ id, handle: branches[0] }, ...(neinEndet ? [] : [{ id, handle: branches[1] }])];
        d += 1;
        continue;
      }
      if (branches && (Array.isArray(thenSteps) || Array.isArray(elseSteps))) {
        const ja = Array.isArray(thenSteps)
          ? addSteps(thenSteps, [{ id, handle: branches[0] }], d + 1, col - 1)
          : { offen: [{ id, handle: branches[0] }], depth: d };
        // `onFalse: "stop"` expressly without an else branch: the no case ends here, as it says.
        const neinEndet = !Array.isArray(elseSteps) && step['onFalse'] === 'stop';
        const nein = Array.isArray(elseSteps)
          ? addSteps(elseSteps, [{ id, handle: branches[1] }], d + 1, col + 1)
          : { offen: neinEndet ? [] : [{ id, handle: branches[1] }], depth: d };
        enden = [...ja.offen, ...nein.offen];
        d = Math.max(ja.depth, nein.depth, d + 1);
        continue;
      }
      enden = [{ id, handle: 'out' }];
      d += 1;
    }
    return { offen: enden, depth: d };
  };
  addSteps(steps, [{ id: 'start', handle: 'out' }], 1, 0);
  // `${vars.lookup.totalItems}` behind a retrieval never finds anything — the body is meant
  // (`….body.totalItems`). Unambiguous, so corrected and named in the result (page "Bücher").
  const huelle = huellenPfadeKorrigieren(nodes as Array<{ id: string; type: string }>);
  const pfadBerichtigt = [
    ...new Set(huelle.funde.map((f) => `${f.nodeId}: ${f.vorher} → ${f.nachher}`)),
  ];
  return { nodes: huelle.nodes as Array<Record<string, unknown>>, edges, pfadBerichtigt };
}

/**
 * What the tool corrected in envelope paths — as part of its result, so that the agent
 * learns it and reports nothing wrong to the user.
 */
function pfadHinweis(pfadBerichtigt: readonly string[]): Record<string, unknown> {
  if (pfadBerichtigt.length === 0) return {};
  return {
    pathsCorrected: pfadBerichtigt,
    note:
      "An http_request's resultKey holds an ENVELOPE { status, ok, headers, body } — the API's JSON is " +
      'under .body. These paths skipped .body and could never resolve; they were corrected. Write ' +
      '${vars.<key>.body.<field>} from now on.',
  };
}

/** A plain (non-array) object input, or null when absent/wrong-shaped. */
function optObject(input: Record<string, unknown>, key: string): Record<string, unknown> | null {
  const v = input[key];
  return v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
}

/**
 * Full replacement of an app's variable set via the same path as the admin PUT (validated
 * set, version snapshot in the same transaction, audit) — `set_variable`/`delete_variable`
 * each change ONE entry, but through the same gate (B8, ADR 0087). `mutate` returns the new set
 * plus the tool result; validation (UPPER_SNAKE keys, reserved keys, duplicates) is done by
 * the same Zod gate as the endpoint.
 */
async function replaceVariableSet(
  input: Record<string, unknown>,
  ctx: AgentToolContext,
  mutate: (variables: Array<{ key: string; value: string; description?: string }>) =>
    | {
        next: Array<{ key: string; value: string; description?: string }>;
        result: Record<string, unknown>;
      }
    // Do not execute yet (ADR 0169): the tool waits for the human's consent.
    | { pending: string }
): Promise<string> {
  const appId = reqAppId(input, ctx);
  const cur = await pool.query<{ key: string; value: string; description: string | null }>(
    'SELECT key, value, description FROM app.application_variable WHERE app_id = $1 ORDER BY sort_order, key',
    [appId]
  );
  const variables = cur.rows.map((v) => ({
    key: v.key,
    value: v.value,
    ...(v.description ? { description: v.description } : {}),
  }));
  const geplant = mutate(variables);
  if ('pending' in geplant) return geplant.pending;
  const { next, result } = geplant;
  const parsed = setAppVariablesSchema.safeParse({ variables: next });
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    throw new AppError(
      400,
      'BAD_REQUEST',
      `Invalid variable set: ${issue ? issue.message : 'validation failed'}`
    );
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('DELETE FROM app.application_variable WHERE app_id = $1', [appId]);
    for (let i = 0; i < parsed.data.variables.length; i++) {
      const v = parsed.data.variables[i]!;
      await client.query(
        `INSERT INTO app.application_variable (app_id, key, value, description, sort_order, created_by)
         VALUES ($1, $2, $3, $4, $5, $6)`,
        [appId, v.key, v.value, v.description ?? null, i, ctx.username]
      );
    }
    // G4: snapshot of the whole variable set in the same transaction (like the admin PUT).
    await writeVersionSnapshot(
      client,
      'variables',
      appId,
      { variables: parsed.data.variables },
      ctx.username
    );
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
  await audit({
    appId,
    username: ctx.username,
    runId: ctx.runId ?? null,
    action: 'update',
    objectType: 'application_variable',
    objectId: appId,
    after: result,
  });
  return JSON.stringify(result);
}

/**
 * What every delete tool says about consent (ADR 0169) — worded once so that the four
 * descriptions do not drift apart.
 */
const CONFIRMATION_NOTE =
  "Needs the HUMAN's confirmation: the first call deletes nothing — the server appends a " +
  "confirmation request with a code to your reply; only when the user's NEXT message quotes that " +
  'code does calling this tool again execute it (with the SAME input — the code covers exactly ' +
  'that set). Several pending codes may be quoted together in one message. You cannot confirm ' +
  "on the user's behalf.";

/** At most this many objects per delete call — the request must stay readable for the human. */
const MAX_LOESCH_IDS = 25;

/**
 * The ids of a delete call, sorted and without duplicates: `<feld>` alone, the list `<feld>s`, or
 * both together (BA21). Before, every element cost its own code — eight codes for one tidy-up.
 */
function loeschIds(input: Record<string, unknown>, feld: 'elementId' | 'pageId'): number[] {
  const listenFeld = `${feld}s`;
  const ganz = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v > 0;
  const ids: number[] = [];
  const einzeln = input[feld];
  if (einzeln !== undefined && einzeln !== null) {
    if (!ganz(einzeln)) throw new AppError(400, 'BAD_REQUEST', `${feld} must be a number`);
    ids.push(einzeln);
  }
  const liste = input[listenFeld];
  if (liste !== undefined && liste !== null) {
    if (
      !Array.isArray(liste) ||
      liste.length === 0 ||
      liste.length > MAX_LOESCH_IDS ||
      !liste.every(ganz)
    ) {
      throw new AppError(
        400,
        'BAD_REQUEST',
        `${listenFeld} must be an array of 1–${MAX_LOESCH_IDS} numeric ids`
      );
    }
    ids.push(...liste);
  }
  if (ids.length === 0) {
    throw new AppError(
      400,
      'BAD_REQUEST',
      `${feld} (number) or ${listenFeld} (array of numbers) is required`
    );
  }
  const eindeutig = [...new Set(ids)].sort((a, b) => a - b);
  if (eindeutig.length > MAX_LOESCH_IDS) {
    throw new AppError(400, 'BAD_REQUEST', `At most ${MAX_LOESCH_IDS} ids per call`);
  }
  return eindeutig;
}

/** Input schema of the parameter contract for create_action/update_action (ADR 0252). */
const ACTION_CONTRACT_PROPS = {
  params: {
    type: 'array',
    description:
      'Parameter contract: the ${params.*} this action expects, e.g. [{ "key": "recordKey", "label": "Antrag", "type": "text", "required": true }]. type: text|number|boolean|date. A param that is the key of a record may add "reference": { "collection": "kunden", "display": "name" } — then a proposing assistant may name the record and the server resolves the key. Declare it for every action a user or the assistant calls with params — run_action checks calls against it.',
    items: { type: 'object' },
  },
  requireConfirmation: {
    type: 'boolean',
    description:
      'true = always ask the human before the assistant runs this action, even if its steps only touch records. Can only be switched ON here; only an admin in the action editor can switch it off.',
  },
} as const;

/**
 * Contract and confirmation requirement from the tool input (ADR 0252). `requireConfirmation: false`
 * is rejected: only the human in the editor relaxes the requirement — otherwise an instruction in
 * a record could release it first and then have the action executed unasked.
 */
function contractInput(input: Record<string, unknown>): {
  params?: unknown;
  requireConfirmation?: true;
} {
  if (input['requireConfirmation'] === false) {
    throw new AppError(
      403,
      'FORBIDDEN',
      'requireConfirmation can only be switched on by the assistant — an admin switches it off in the action editor'
    );
  }
  return {
    ...(Array.isArray(input['params']) ? { params: input['params'] } : {}),
    ...(input['requireConfirmation'] === true ? { requireConfirmation: true as const } : {}),
  };
}

/** Keys that a field in the data model may carry — everything else would be silently lost with Zod. */
const FELD_SCHLUESSEL = new Set(Object.keys(recordFieldSchema.shape));

/**
 * Input errors of `define_collection` that Zod does not report (finding D2): unknown field keys
 * (Zod discards them silently) and a reference target on a field that is not a reference (it would stay a
 * text field with an ineffective setting). Pure; messages in English like every tool response.
 */
export function defineCollectionInputProblems(fields: unknown): string[] {
  if (!Array.isArray(fields)) return [];
  const problems: string[] = [];
  for (const raw of fields) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const field = raw as Record<string, unknown>;
    const name = typeof field['name'] === 'string' ? field['name'] : '?';
    const unknown = Object.keys(field).filter((k) => !FELD_SCHLUESSEL.has(k));
    if (unknown.length > 0) {
      const hint = unknown.includes('references') ? ' (did you mean "reference"?)' : '';
      problems.push(
        `field '${name}': unknown key(s) ${unknown.map((k) => `"${k}"`).join(', ')}${hint} — allowed: ${[...FELD_SCHLUESSEL].join(', ')}.`
      );
    }
    if (field['reference'] !== undefined && field['type'] !== 'reference') {
      problems.push(
        `field '${name}': "reference" only works with type "reference" (got "${String(field['type'])}") — use type "reference" for a link to another collection.`
      );
    }
  }
  return problems;
}

export const AGENT_TOOLS: AgentTool[] = [
  {
    definition: {
      name: 'list_apps',
      description:
        'List the apps on this instance (id, name, slug, pages). Call this FIRST whenever the ' +
        'user names an app in words ("the Test app") instead of giving its numeric id — every ' +
        'other tool needs the id. Never guess ids by calling get_app_overview with 1, 2, 3. ' +
        'THEN call get_app_overview with the id you found: it carries the pages, collections and ' +
        'HTTP connectors (with their ids) that later calls need. Apps marked `partOfMorfira` come ' +
        'with the software (e.g. the AI administration): read and explain them, never build there. ' +
        'Read-only.',
      input_schema: { type: 'object', properties: {} },
    },
    // ADR 0127, finding B16: without this tool the agent was left with trial and error — in run 23
    // nine of sixteen steps went on `get_app_overview` with appId 1,2,3,4,5. The app
    // sought was 203.
    handler: async (_input, ctx) => {
      // If the run is bound to an app (ADR 0129), the list shows **only that one**. Otherwise
      // the agent searches among all apps for the named page, misses and runs into the
      // binding: in test bench run 32 that cost two of fourteen steps and ended with
      // "locked to app 231; it cannot touch app 204". Whoever may work on only one app should
      // also see only that one — that is no concealment but the honest information about
      // its room to maneuver.
      const res = await pool.query<{
        id: number;
        name: string;
        slug: string;
        pages: number;
        system_key: string | null;
      }>(
        `SELECT a.id, a.name, a.slug, count(p.id)::int AS pages, a.system_key
           FROM app.application a
           LEFT JOIN app.application_page p ON p.app_id = a.id
          WHERE a.is_active = true AND ($1::int IS NULL OR a.id = $1)
          GROUP BY a.id, a.name, a.slug, a.system_key
          ORDER BY a.name`,
        [ctx.lockedAppId ?? null]
      );
      // marked as built-in parts of Morfira (ADR 0450/0452): the agent should be able to find and
      // explain them, but know that it does not build there — the tools block that anyway.
      return JSON.stringify(
        (res.rows ?? []).map(({ system_key, ...app }) =>
          system_key ? { ...app, partOfMorfira: system_key } : app
        )
      );
    },
  },
  {
    definition: {
      name: 'list_pages',
      description:
        "List an app's pages in MENU order (id, slug, title, depth, parentId, sortOrder; icon, showInMenu: false, collapseMode, isActive: false and isStartPage only when set). depth 0 = top level, a page with parentId sits in that page's menu group. Change the menu with set_navigation.",
      input_schema: { type: 'object', properties: { appId: { type: 'number' } } },
    },
    handler: async (input, ctx) => {
      const appId = reqAppId(input, ctx);
      // Menu tree, icons and start page (finding D26) — before, only id/slug/title in sort_order.
      return JSON.stringify(await listPagesSicht(appId));
    },
  },
  {
    definition: {
      name: 'list_element_types',
      description: 'List the configurable element types available on the platform.',
      input_schema: { type: 'object', properties: {} },
    },
    handler: async () => {
      const res = await pool.query(
        "SELECT DISTINCT scope FROM app.config_schema WHERE scope LIKE 'element.%' ORDER BY scope"
      );
      return JSON.stringify(res.rows.map((r) => (r['scope'] as string).replace('element.', '')));
    },
  },
  {
    definition: {
      name: 'get_config_help',
      description:
        'Get everything known about a builder type in one call: the raw config fields (from ' +
        'config_schema, elements only) plus the curated help doc (overview, constraints, valid ' +
        "examples, pitfalls). Scope is '<category>.<type>' with category element | action_step | " +
        "workflow_step | report_block | design | branche — e.g. 'element.kpi', 'action_step.send_email'. " +
        "The design category holds the DESIGN GUIDES for building good pages: 'design.seiten-anatomie', " +
        "'design.element-wahl', 'design.feinschliff' (finishing checklist), 'design.sprache-und-microcopy', 'design.theme-und-farbe'. " +
        "The branche category holds TRADE GUIDES (what the trade's terms mean for the data model): " +
        "'branche.lebensmittel' (shop, bakery: best-before vs. use-by, allergens, HACCP, case sizes), " +
        "'branche.handwerk' (trades: § 35a labour share, time-and-material, measurement), " +
        "'branche.planungsbuero' (architects/engineers: HOAI phases, plan index, interim invoices).",
      input_schema: {
        type: 'object',
        properties: {
          scope: { type: 'string', description: "e.g. 'element.kpi' or 'workflow_step.approval'" },
        },
        required: ['scope'],
      },
    },
    handler: async (input, ctx) => {
      const scope = String(input['scope'] ?? '');
      if (!scope) throw new AppError(400, 'BAD_REQUEST', 'scope is required');
      // One source, two views (ADR 0060): config_schema supplies the machine-readable fields
      // (only element.* scopes have any), app.help_doc the curated help — steps/blocks
      // carry their parameters exclusively there. The help comes in the language of the person the
      // agent works for (AP6), else in the other one.
      const dot = scope.indexOf('.');
      const category = dot > 0 ? scope.slice(0, dot) : '';
      const typeKey = dot > 0 ? scope.slice(dot + 1) : '';
      const [fields, sprache] = await Promise.all([
        pool.query(
          'SELECT field_key, definition FROM app.config_schema WHERE scope = $1 ORDER BY sort_order',
          [scope]
        ),
        spracheVon(ctx.username),
      ]);
      const help = await findHelpDoc(category, typeKey, helpLanguage(sprache));
      const doc = help ? { title: help.title, content_md: help.content_md, lang: help.lang } : null;
      if (fields.rows.length === 0 && !doc) {
        // An empty `{ fields: [], doc: null }` read like "exists, without fields" — the
        // assistant queried `action_step.fail` and went on building as if the step existed (demo
        // finding L7). Now the answer says that it does not exist, and what exists in the category.
        const bekannt = await pool.query<{ type_key: string }>(
          'SELECT DISTINCT type_key FROM app.help_doc WHERE category = $1 ORDER BY type_key',
          [category]
        );
        return JSON.stringify({
          unknownScope: scope,
          hint:
            bekannt.rows.length > 0
              ? `"${scope}" does not exist. Known in "${category}": ${bekannt.rows.map((r) => r.type_key).join(', ')}.`
              : `"${scope}" does not exist. Scopes look like "element.table", "action_step.reject", "workflow_step.notify", "report_block.table".`,
        });
      }
      return JSON.stringify({ fields: fields.rows, doc });
    },
  },
  {
    untrustedOutput: true,
    definition: {
      name: 'query_database',
      description:
        "Run a READ-ONLY SQL query (SELECT/WITH only) against the app's DATA (its collection tables and views). Returns up to 20 rows. The platform's own tables (pages, elements, layouts, config_schema, reports, actions, audit log) are NOT readable here — use list_pages, list_page_elements, get_config_help/search_help, list_reports/get_report, list_actions/get_action, get_audit instead.",
      input_schema: {
        type: 'object',
        properties: { sql: { type: 'string', description: 'A single SELECT/WITH statement' } },
        required: ['sql'],
      },
    },
    handler: async (input, ctx) => {
      const sql = String(input['sql'] ?? '');
      assertReadOnly(sql); // cheap first gate — SELECT/WITH only
      // Hard boundary: a READ ONLY transaction makes Postgres reject data-modifying CTEs
      // (`WITH x AS (DELETE …) SELECT …`) that the keyword check above lets through — and the
      // role of the app in context (ADR 0216) limits what it can see; without app: `app_reader`.
      try {
        const res = await queryReadOnly(sql, [], 5000, { appId: ctx.appId });
        // Timestamps in local time with offset (ADR 0408) — a `Z` value looked shifted by an hour.
        const rows = zeilenInOrtszeit(res.rows.slice(0, 20) as Array<Record<string, unknown>>);
        return JSON.stringify({ rowCount: res.rowCount, rows });
      } catch (err) {
        // Finding D4: the assistant searched for sample configs in platform tables, failed on
        // "does not exist"/"permission denied" and felt its way along via information_schema.
        const hinweis = platformTableHint(sql, err);
        if (hinweis) throw new AppError(400, 'BAD_REQUEST', hinweis);
        throw err;
      }
    },
  },
  {
    definition: {
      name: 'create_page',
      description:
        'Create a new page in an app. A new page appears in the app menu — give it an `icon` ("boxicons:<name>", e.g. "boxicons:bx-home"; unknown names are rejected with suggestions); without one the result carries a hint. Mirrors the validated admin page-create endpoint (audit-logged). A validated write tool.',
      input_schema: {
        type: 'object',
        properties: {
          appId: { type: 'number' },
          slug: { type: 'string', description: 'URL slug, e.g. "dashboard"' },
          title: { type: 'string', description: 'Page title' },
          icon: {
            type: 'string',
            description:
              'Menu icon "boxicons:<name>", e.g. "boxicons:bx-calendar" — pick one that fits the page.',
          },
        },
        required: ['slug', 'title'],
      },
    },
    handler: async (input, ctx) => {
      const appId = reqAppId(input, ctx);
      const slug = String(input['slug'] ?? '').trim();
      const title = seitenText(input['title'], 'title');
      if (!slug || !title) throw new AppError(400, 'BAD_REQUEST', 'slug and title are required');
      // Menu icon (ADR 0480): checked as in set_navigation — an unknown name showed nothing (D9).
      const icon = menueIconAusEingabe(input);

      const res = await pool.query<{ id: number }>(
        'INSERT INTO app.application_page (app_id, slug, meta) VALUES ($1, $2, $3) RETURNING id',
        [appId, slug, JSON.stringify(icon ? { title, icon } : { title })]
      );
      const id = res.rows[0]!.id;
      await audit({
        appId,
        username: ctx.username,
        runId: ctx.runId ?? null,
        action: 'create',
        objectType: 'application_page',
        objectId: id,
        after: icon ? { slug, title, icon } : { slug, title },
      });
      // No guessing (ADR 0480): without an icon only the note how to find and set one.
      return JSON.stringify({
        created: true,
        pageId: id,
        slug,
        ...(icon ? {} : { menuIcon: CREATE_PAGE_MENUE_HINWEIS }),
      });
    },
  },
  {
    definition: {
      name: 'add_element',
      description:
        'Add a configured element to a page and place it on the page layout — use this after create_page to populate a page (the NL→App build path). Placement is automatic and type-aware: tables/boards get full-width rows, small metrics (kpi, status, progress, sparkline, computed) are quarter tiles that pack side by side, forms are centered — so the ORDER of add_element calls is the visual order, top to bottom. `config` is the element config (e.g. { collection } for record-form — its inputs GENERATE from the collection schema, do not copy a fields list; or {} for table); `dataSource` is optional (e.g. { type: "record", collection: "besucher" } for a table, or { type: "api", httpConnectorId: <id from get_app_overview>, endpoint: "/search", queryParams: { q: "${page.elements.x.value}" }, rootPath: "results" } for an HTTP source). A renderable page needs each element on its layout — this tool handles that. TO PUT AN ELEMENT INSIDE A CONTAINER: add it normally, then call update_element on the CONTAINER — dialog/card: config.children = [<existing ids…>, <new id>]; tabs: config.tabs = [{ label, children: [ids…] }, …] (each tab its own children list); wizard: config.steps[].children. Children are element IDs on the container, NOT a layout_page section; becoming a child takes the element off the page layout automatically. TABLE COLUMNS over a record dataSource that you give WITHOUT a formatter get the format of their field from the data model (select → badge, money/percent from the unit, date, yes/no); the result lists them under `formatsFromDataModel`, with notes on what the data model lacks (e.g. select codes without labels). An SQL source gets no formats — set `formatter` yourself there. Validated write tool (audit-logged).',
      input_schema: {
        type: 'object',
        properties: {
          pageId: { type: 'number' },
          elementType: {
            type: 'string',
            description:
              'e.g. "table", "record-form", "page-header", "tabs" — which one: design.element-wahl',
          },
          config: { type: 'object', description: 'Element config object.' },
          dataSource: { type: 'object', description: 'Optional data source object.' },
          refName: {
            type: 'string',
            description:
              'Optional ref name (letters, digits, _; unique on the page), e.g. "isbn_scan" — set it here instead of renaming afterwards with update_element. Default: <type>_<n>.',
          },
        },
        required: ['pageId', 'elementType'],
      },
    },
    handler: async (input, ctx) => {
      const appId = reqAppId(input, ctx);
      const pageId = typeof input['pageId'] === 'number' ? (input['pageId'] as number) : NaN;
      const elementType = String(input['elementType'] ?? '').trim();
      if (!Number.isInteger(pageId) || !elementType) {
        throw new AppError(400, 'BAD_REQUEST', 'pageId (number) and elementType are required');
      }
      await assertValidElementType(elementType);
      assertValidElementConfig(optObject(input, 'config') ?? undefined);
      // Page must belong to the agent's app — no cross-app writes.
      const pageRes = await pool.query(
        'SELECT id FROM app.application_page WHERE id = $1 AND app_id = $2',
        [pageId, appId]
      );
      if (pageRes.rows.length === 0)
        throw new AppError(404, 'PAGE_NOT_FOUND', 'Page not found in this app');

      const eingabeConfig =
        input['config'] && typeof input['config'] === 'object' && !Array.isArray(input['config'])
          ? (input['config'] as Record<string, unknown>)
          : {};
      const dataSource =
        input['dataSource'] &&
        typeof input['dataSource'] === 'object' &&
        !Array.isArray(input['dataSource'])
          ? (input['dataSource'] as Record<string, unknown>)
          : null;
      const dataSourceNorm = loeseNamensAliase(dataSource ?? undefined);
      assertValidDataSource(dataSourceNorm);
      await assertHttpConnectorExists(dataSourceNorm, appId);
      // An operation as a source: present and reading only (ADR 0443) — as in the page editor.
      await assertOperationSourcesResolvable(
        quellenDerElemente([
          { element_type: elementType, config: eingabeConfig, data_source: dataSourceNorm },
        ]),
        appId
      );
      // Standard actions and action ids of a table must exist (BA19) — else the button never shows.
      await assertTabellenAktionen(elementType, eingabeConfig, appId);
      // A free source that sends via POST only with the human (second round N4).
      const postOffen = verlangeFreiePostBestaetigung(ctx, appId, 'add_element', [
        dataSourceNorm,
        eingabeConfig,
      ]);
      if (postOffen) return postOffen;
      // Unambiguous errors the tool corrects itself (ADR 0500, follow-up G1–G3): a format
      // that does not exist, the own shortcode in jump targets, a prerequisite from the schema.
      const grundlage = await korrekturGrundlage(appId, elementType);
      const eingabe = eingabeRichtigstellen(eingabeConfig, grundlage.appSlug);
      // Format from the data model (ADR 0477): columns without `formatter` over a `record` source
      // receive their field's format — saved like any other statement, reported below.
      const { config: mitFormaten, meldung: formatMeldung } = await formateBeimBauen({
        appId,
        elementType,
        config: eingabe.config,
        dataSource: dataSourceNorm,
      });
      const vollstaendig = ergebnisVervollstaendigen(mitFormaten, grundlage.schema);
      const config = vollstaendig.config;
      const adjusted = [...eingabe.adjusted, ...vollstaendig.adjusted];

      const countRes = await pool.query<{ n: string }>(
        'SELECT count(*) AS n FROM app.application_page_element WHERE page_id = $1',
        [pageId]
      );
      const sortOrder = Number(countRes.rows[0]?.n ?? 0);

      // ADR 0374: the name right at creation — in the CDs test 10 of 36 calls were only renames.
      const refName =
        typeof input['refName'] === 'string' && input['refName'].trim()
          ? input['refName'].trim()
          : `${elementType.replace(/-/g, '_')}_${sortOrder}`;
      pruefeRefName(refName);
      let elRes: { rows: Array<{ id: number }> };
      try {
        elRes = await pool.query<{ id: number }>(
          `INSERT INTO app.application_page_element
             (app_id, page_id, element_type, ref_name, config, data_source, sort_order, is_active)
           VALUES ($1, $2, $3, $4, $5, $6, $7, true) RETURNING id`,
          [
            appId,
            pageId,
            elementType,
            refName,
            JSON.stringify(config),
            dataSourceNorm ? JSON.stringify(dataSourceNorm) : null,
            sortOrder,
          ]
        );
      } catch (err) {
        if (isUniqueViolation(err)) {
          throw new AppError(409, 'CONFLICT', `ref name "${refName}" already exists on this page`);
        }
        throw err;
      }
      const elementId = elRes.rows[0]!.id;

      // A page renders only elements that sit on its layout — place a slot sized by element type
      // (tables full width, KPI tiles pack side by side, forms centered; pure + tested in
      // layout-defaults.ts). The add order therefore IS the visual order, top to bottom.
      const layRes = await pool.query<{ layout: Record<string, unknown> }>(
        "SELECT layout FROM app.application_page_layout WHERE page_id = $1 AND breakpoint = 'default'",
        [pageId]
      );
      if (layRes.rows.length > 0) {
        const layout = (layRes.rows[0]?.layout ?? {}) as Record<string, unknown>;
        const items = Array.isArray(layout['items'])
          ? (layout['items'] as Array<Record<string, unknown>>)
          : [];
        const nextLayout = {
          ...layout,
          items: [...items, { elementId, ...placeElement(items, elementType) }],
        };
        await pool.query(
          "UPDATE app.application_page_layout SET layout = $1, updated_at = now() WHERE page_id = $2 AND breakpoint = 'default'",
          [JSON.stringify(nextLayout), pageId]
        );
      } else {
        const layout = {
          version: 3,
          gridCols: 12,
          rowHeight: 60,
          gap: 8,
          items: [{ elementId, ...placeElement([], elementType) }],
        };
        await pool.query(
          "INSERT INTO app.application_page_layout (app_id, page_id, breakpoint, layout) VALUES ($1, $2, 'default', $3)",
          [appId, pageId, JSON.stringify(layout)]
        );
      }

      await audit({
        appId,
        username: ctx.username,
        runId: ctx.runId ?? null,
        action: 'create',
        objectType: 'application_page_element',
        objectId: elementId,
        after: { elementType, pageId },
      });
      const warnings = await configWarnungen(elementType, eingabe.config);
      return JSON.stringify({
        created: true,
        elementId,
        elementType,
        refName,
        ...(formatMeldung ? { formatsFromDataModel: formatMeldung } : {}),
        ...(adjusted.length > 0 ? { adjusted } : {}),
        ...(warnings.length > 0 ? { warnings } : {}),
      });
    },
  },
  {
    definition: {
      name: 'layout_page',
      description: `Arrange ALL elements of a page into a clean, responsive layout by describing its STRUCTURE — never coordinates. Pass \`sections\` in visual order (top to bottom), each { kind, elementIds }. Kinds: "page-header" (top section for the page-header element — layout_page always moves that element here), "kpi-row" (metric tiles packed side by side; a metric-group takes the whole row), "filter-bar" (compact input row), "split" (2-3 equal columns side by side, e.g. a chart pair), "main" (primary content — when the NEXT section is "side", both render as an 8+4 split with the detail column on the right), "side" (detail column, only directly after main — 4 of 12 columns: a record-form, detail card or history fits; a table/board/calendar is too wide and is placed full-width below the split, the result says so), "form" (centered column; on the tablet full width when a full-width list stands on the page), "full" (full-width stack, a form in it takes the full width too), "lists" (several lists stacked full-width, EACH AS TALL AS ITS ROWS: an empty list stays small, a full one grows up to about twelve rows and then scrolls inside; options.pageSize 5–10 each; only on scrolling pages — but prefer ONE tabs element in "full" with a count per tab; stack lists only when they must be read together). Children of a container (dialog/card: listed in its config.children; tabs: config.tabs[].children; wizard: config.steps[].children) do NOT belong here — the container places them; listing one is an error. Elements you leave out are appended in a "full" section at the bottom (the response says which) — so you do NOT have to enumerate the whole page perfectly; the tool replaces the layout for desktop, tablet AND mobile atomically (tablet/mobile derive automatically: tiles 2 per row, side drops under main, mobile stacks everything). The response lists \`designProblems\` — the same design linter check_app runs, each with a \`fix\` in section terms; empty means the layout is clean, do not re-layout it to be sure. Name the \`archetype\` (page type) you are building and follow its pattern:\n${PAGE_ARCHETYPES.map(
        (a) =>
          `- "${a.key}": ${a.hint} [sections ${a.sections.join(' → ')}${a.fill ? `; fill: ${a.fill}` : '; scrolls'}${a.fit ? `; fit: "${a.fit}"` : ''}]`
      ).join(
        '\n'
      )}\nFILLING THE SCREEN: mark the ONE section whose element is the page's main list/board/calendar with \`fill: true\` — it then grows to the bottom of the screen (its height becomes a minimum, the table scrolls inside); sections after it stay pinned at the bottom, so put at most a slim footer there. Set \`fit: "viewport"\` only for workspace pages that must never scroll (the page types marked fit above) and only together with a fill section; mobile always scrolls. Validated write tool (audit-logged).`,
      input_schema: {
        type: 'object',
        properties: {
          appId: { type: 'number' },
          pageId: { type: 'number' },
          archetype: {
            type: 'string',
            description: `Optional pattern name: ${PAGE_ARCHETYPES.map((a) => a.key).join(' | ')}`,
          },
          fit: {
            type: 'string',
            enum: ['scroll', 'viewport'],
            description:
              'Page height: "scroll" (default) grows with the content; "viewport" = workspace that never scrolls — needs a section with fill: true.',
          },
          sections: {
            type: 'array',
            description: 'Page structure in visual order.',
            items: {
              type: 'object',
              properties: {
                kind: { type: 'string', description: SECTION_KINDS.join(' | ') },
                elementIds: { type: 'array', items: { type: 'number' } },
                fill: {
                  type: 'boolean',
                  description:
                    'true = the elements of this section fill the remaining screen height (typically the main table/board).',
                },
              },
              required: ['kind', 'elementIds'],
            },
          },
        },
        required: ['pageId', 'sections'],
      },
    },
    handler: async (input, ctx) => {
      const appId = reqAppId(input, ctx);
      const pageId = typeof input['pageId'] === 'number' ? (input['pageId'] as number) : NaN;
      if (!Number.isInteger(pageId))
        throw new AppError(400, 'BAD_REQUEST', 'pageId (number) is required');
      const rawSections = input['sections'];
      if (!Array.isArray(rawSections) || rawSections.length === 0) {
        throw new AppError(400, 'BAD_REQUEST', 'sections (non-empty array) is required');
      }
      const archetypeKey =
        typeof input['archetype'] === 'string' ? (input['archetype'] as string) : null;
      const fitRaw = input['fit'];
      if (fitRaw !== undefined && fitRaw !== 'scroll' && fitRaw !== 'viewport') {
        throw new AppError(400, 'BAD_REQUEST', 'fit must be "scroll" or "viewport"');
      }
      const fit: 'scroll' | 'viewport' = fitRaw === 'viewport' ? 'viewport' : 'scroll';
      if (archetypeKey && !findPageArchetype(archetypeKey)) {
        throw new AppError(
          400,
          'BAD_REQUEST',
          `Unknown archetype "${archetypeKey}" — use one of: ${PAGE_ARCHETYPES.map((a) => a.key).join(', ')}`
        );
      }

      // `fit_vorher`: the tool replaces the layout entirely — a work surface whose `fit` the
      // call does not name silently becomes a scrolling page (demo finding EA3). It is read here
      // so that the answer can say so.
      // `meta` and `theme`: page title and look generation for the design linter (ADR 0486).
      const pageRes = await pool.query<{
        id: number;
        slug: string;
        fit_vorher?: string | null;
        meta?: Record<string, unknown> | null;
        theme?: { generation?: unknown } | null;
      }>(
        `SELECT id, slug, meta,
                (SELECT l.layout->>'fit' FROM app.application_page_layout l
                  WHERE l.page_id = app.application_page.id AND l.breakpoint = 'default') AS fit_vorher,
                (SELECT a.meta->'theme' FROM app.application a
                  WHERE a.id = app.application_page.app_id) AS theme
           FROM app.application_page WHERE id = $1 AND app_id = $2`,
        [pageId, appId]
      );
      if (pageRes.rows.length === 0)
        throw new AppError(404, 'PAGE_NOT_FOUND', 'Page not found in this app');

      const elRes = await pool.query<{
        id: number;
        element_type: string;
        ref_name: string | null;
        config: Record<string, unknown> | null;
        data_source: unknown;
      }>(
        'SELECT id, element_type, ref_name, config, data_source FROM app.application_page_element WHERE page_id = $1 AND is_active = true',
        [pageId]
      );

      // ADR 0129, L11 — second part. `update_element` takes an element out of the layout as soon as it
      // becomes a child of a container. A later `layout_page` call put it right back:
      // it demands **all** active elements and adds forgotten ones (ADR 0127). In test bench run
      // 31 the card was thus there twice again — in the dialog and open on the page.
      //
      // Children of a container do not belong on the page layout: the container places them.
      // Here they are neither mandatory nor allowed.
      // All three shapes (`children`, `tabs[].children`, `steps[].children`): if this place knew only
      // `children`, it appended the fields of a tab again at the bottom as "forgotten" — the agent
      // cleared them away in six calls, and the tool put them back every time.
      const kinder = new Set<number>(elRes.rows.flatMap((r) => kindKennungen(r.config)));
      const typeById = new Map(
        elRes.rows.filter((r) => !kinder.has(r.id)).map((r) => [r.id, r.element_type])
      );

      // Resolve sections against the real page: every id must exist, appear exactly once, and
      // no active element may be left out — a page renders only what sits on its layout.
      const seen = new Set<number>();
      const sections: PageSection[] = rawSections.map((raw, idx) => {
        const sec = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
        const kind = sec['kind'];
        if (!isSectionKind(kind)) {
          throw new AppError(
            400,
            'BAD_REQUEST',
            `sections[${idx}].kind must be one of: ${SECTION_KINDS.join(', ')}`
          );
        }
        const ids = Array.isArray(sec['elementIds']) ? sec['elementIds'] : [];
        const elements = ids.map((id) => {
          const elementId = typeof id === 'number' ? id : NaN;
          const elementType = typeById.get(elementId);
          if (!elementType) {
            const hinweis = kinder.has(elementId)
              ? ` Element ${elementId} is a child of a container — the container places it, it does not go on the page layout.`
              : '';
            throw new AppError(
              400,
              'BAD_REQUEST',
              `Unknown element id ${String(id)} on this page.${hinweis}`
            );
          }
          if (seen.has(elementId))
            throw new AppError(400, 'BAD_REQUEST', `Element ${elementId} is placed more than once`);
          seen.add(elementId);
          return { elementId, elementType };
        });
        return sec['fill'] === true ? { kind, elements, fill: true } : { kind, elements };
      });
      // A work surface without a filling section would be ineffective — better to say right away how
      // to do it correctly than to save a page that the design linter then complains about.
      if (fit === 'viewport' && !sections.some((s) => s.fill)) {
        throw new AppError(
          400,
          'BAD_REQUEST',
          'fit "viewport" needs a section with fill: true (the main table/board) — otherwise nothing fills the screen.'
        );
      }
      // Lists by content (EL7) grow only on a scrolling page; on a work surface the grid
      // divides the height, and they would get stuck at their small minimum height.
      if (fit === 'viewport' && sections.some((s) => s.kind === 'lists')) {
        throw new AppError(
          400,
          'BAD_REQUEST',
          'A "lists" section grows with its rows and only works on a scrolling page — drop fit "viewport", or use "full" with fill: true for one main list.'
        );
      }
      // ADR 0127, finding B17: up to here the tool was all-or-nothing — whoever forgot an element
      // had the whole call rejected. In run 24 eight attempts in a row failed on **the same**
      // forgotten text element; the agent burned its budget on a list that the tool itself
      // knows. So it adds them: forgotten elements come as a section of their own at the end, and
      // the answer says that it happened.
      const nachgetragen = [...typeById.keys()].filter((id) => !seen.has(id));
      if (nachgetragen.length > 0) {
        sections.push({
          kind: 'full',
          elements: nachgetragen.map((id) => ({
            elementId: id,
            elementType: typeById.get(id) as string,
          })),
        });
      }

      // A tab so tall that its tallest tab stands without an inner scroll edge: the default
      // of six rows cut off year, owner, location and the save button on the page "Bücher" —
      // and the agent, which sees no heights, reported "everything visible".
      const hoehenElemente = new Map(
        elRes.rows.map((r) => [r.id, { id: r.id, type: r.element_type, config: r.config }])
      );
      const formHoehen = await formularHoehen(
        appId,
        elRes.rows,
        pageRes.rows[0]!.slug,
        optikGeneration(pageRes.rows[0]!.theme)
      );
      // The page header belongs at the top (ADR 0482) — even if it came in another section
      // or was forgotten and just appended at the bottom. The answer names it.
      const { sections: geordnet, verschoben: zumKopf } = kopfNachVorn(sections);
      sections.splice(0, sections.length, ...geordnet);
      const mitHoehe = sections.map((s) => ({
        ...s,
        elements: s.elements.map((e) => {
          const hoehe = formHoehen.get(e.elementId);
          if (hoehe !== undefined) return { ...e, hoehe };
          const el = hoehenElemente.get(e.elementId);
          const bedarf = el ? containerZeilenbedarf(el, hoehenElemente, RASTER) : null;
          return bedarf !== null ? { ...e, minH: bedarf } : e;
        }),
      }));
      const layouts = composePageLayout(mitHoehe, { fit });
      const darunter = movedBelowSplit(sections);
      // Demo finding A9: the linter runs here, not only in `check_app` — otherwise the assistant called
      // `layout_page` once more for every finding.
      const befunde = layoutBefunde(
        pageRes.rows[0]!.slug,
        elRes.rows.map((r) => ({
          id: r.id,
          type: r.element_type,
          ref: r.ref_name,
          config: r.config,
        })),
        layouts as unknown as DesignLayouts,
        {
          generation: optikGeneration(pageRes.rows[0]!.theme),
          seitenMeta: (pageRes.rows[0]!.meta ?? {}) as SeitenTitelMeta,
        }
      );
      for (const breakpoint of ['default', 'tablet', 'mobile'] as const) {
        await pool.query(
          `INSERT INTO app.application_page_layout (app_id, page_id, layout, breakpoint, updated_at)
           VALUES ($1, $2, $3, $4, NOW())
           ON CONFLICT (page_id, breakpoint)
           DO UPDATE SET layout = EXCLUDED.layout, updated_at = NOW()`,
          [appId, pageId, JSON.stringify(layouts[breakpoint]), breakpoint]
        );
      }

      await audit({
        appId,
        username: ctx.username,
        runId: ctx.runId ?? null,
        action: 'update',
        objectType: 'application_page_layout',
        objectId: pageId,
        after: {
          archetype: archetypeKey,
          sections: sections.map((s) => ({
            kind: s.kind,
            elements: s.elements.length,
            ...(s.fill ? { fill: true } : {}),
          })),
          ...(fit === 'viewport' ? { fit } : {}),
        },
      });
      return JSON.stringify({
        updated: true,
        pageId,
        breakpoints: ['default', 'tablet', 'mobile'],
        items: layouts.default.items.length,
        // Only name it if there is something to name — and then in a way that the next turn can
        // pick it up instead of repeating the whole call.
        ...(nachgetragen.length > 0
          ? {
              appendedAtEnd: nachgetragen,
              note: `${nachgetragen.length} element(s) you did not place were appended in a "full" section at the bottom. Call layout_page again with them in the right place if that is wrong — the layout is already saved.`,
            }
          : {}),
        ...(zumKopf.length > 0
          ? {
              movedToHeader: zumKopf,
              headerNote:
                'A page-header element always opens the page: it was moved to the top "page-header" section. Nothing to do.',
            }
          : {}),
        ...(pageRes.rows[0]!.fit_vorher === 'viewport' && fit !== 'viewport'
          ? {
              fitChanged: { before: 'viewport', now: 'scroll' },
              fitNote: fitHinweis(
                fitRaw !== undefined,
                sections.some((s) => s.fill)
              ),
            }
          : {}),
        // Finding D13: without a reason the assistant tried fit/fill variants that change nothing.
        ...(darunter.length > 0
          ? {
              movedBelowSplit: darunter.map((d) => d.elementId),
              splitNote: darunter
                .map(
                  (d) =>
                    `Element ${d.elementId} (${d.elementType}) needs at least ${d.minW} of 12 columns but its column is ${d.columnW} wide, so it sits full-width BELOW the split on desktop. fit/fill do not change that — put it in its own section ("full") or give the column a narrower element.`
                )
                .join(' '),
            }
          : {}),
        // Empty means: the design linter has nothing on this layout — `check_app` reports the same.
        designProblems: befunde,
        ...(befunde.length > 0
          ? {
              designNote:
                'The layout is saved. These come from the same design linter check_app uses. Fix them with ONE more layout_page call following each "fix" — or leave them if the page is meant that way. Do not loop.',
            }
          : {}),
      });
    },
  },
  {
    definition: {
      name: 'create_action',
      description:
        'Create a server Action (a small workflow) for the app — e.g. a status transition for an approval. Do NOT create actions for plain record operations on a table (delete/duplicate row, save an edited cell, add a row): those are BUILT-IN standard actions chosen directly in the table config via a `builtin` key (see get_config_help for element.table) — reserve actions for real logic (status transitions, branching, notifications, external calls). Pass `name` and `steps`: an ordered list of step objects run top to bottom. The key step is { "type": "upsert_record", "collection": "<name>", "recordKey": "${params.recordKey}", "data": { "status": "approved" } } — it writes/patches a record (use recordKey "${params.recordKey}" to update the record a table row-action passes in). For BRANCHING, use a condition step with then/else: { "type": "condition", "left": "${params.betrag}", "operator": "<=", "right": "1000", "then": [<steps if true>], "else": [<steps if false>] } (operators ==,!=,>,<,>=,<=). A then/else branch may run SEVERAL steps in order (e.g. [<upsert_record>, <notify>]), and branches may nest. Steps listed AFTER a condition run after whichever branch ran (like code after an if/else) — a branch without steps simply continues there. Another useful step is { "type": "notify", "level": "success"|"warning"|"info"|"error", "title": "...", "body": "..." } which persists a notification (e.g. to inform someone of the outcome). To say NO to the user (a business rule fails: value over a limit, wrong status, a draft already exists), put { "type": "reject", "message": "<text for the user>", "field": "<optional form field>" } in the branch: it rolls everything back and ends the run as REJECTED — the form shows the message and keeps the inputs, the toast is a warning, not an error. NEVER abort with a deliberately failing SQL cast (SELECT \'…\'::int) and never "reject" with notify(error) + a normal end (the form would report success and clear its fields). To call OUT to an external system, use { "type": "http_request", "method": "POST", "url": "https://…", "headers": { "Content-Type": "application/json" }, "body": "{…}", "resultKey": "resp" } — always set Content-Type application/json for a JSON body; the body is a token-resolved string (e.g. forward fields with "${params.*}"/"${vars.*}"). The resultKey holds an ENVELOPE { status, ok, headers, body } — the parsed JSON of the API is under .body: read "${vars.resp.body.items.0.title}", "${vars.resp.body.totalItems}", and check "${vars.resp.ok}" / "${vars.resp.status}" (a GET to a REST connector: { "type": "http_request", "method": "GET", "httpConnectorId": <id>, "url": "/path?q=${params.x}", "resultKey": "resp" }; add "expectOk": true to make the run FAIL on a 4xx/5xx instead of continuing). A value that is exactly ONE placeholder for a whole record or list — "${vars.resp.body.items}" — is passed on as that record/list, not as text: set_variable (gives for_each its flat variable), a bodyJson leaf, the whole dataJson, js_transform input. Mixed with other text it is text. The app can also use AI itself: an ai_generate step asks the LLM and stores the trimmed reply in "${vars.<resultKey>}" for a LATER step (e.g. upsert_record data { "kategorie": "${vars.kat}" }). Write a STRICT, complete prompt with the real choices — never leave a placeholder. For classification use exactly: { "type": "ai_generate", "prompt": "Reply with EXACTLY ONE of these words and nothing else: IT, Reise, Material, Sonstiges. Text: ${params.beschreibung}", "resultKey": "kat", "maxTokens": 5, "temperature": 0 } (replace the word list with the categories the use case needs). Returns the actionId. Wire it as a table row-action via add_element: config.options.rowActions = [{ "type": "run_action", "label": "Approve", "actionId": <id>, "params": { "recordKey": "${row.record_key}", "betrag": "${row.betrag}" } }] — pass every field the action conditions on as a param. Set `webhook: true` when the action is meant to run on an inbound HTTP POST (no button): you get NO token — an agent never receives one; a human generates it in the action editor (Webhook trigger) and hands the address to the sending system, so tell the user. The POST body is available to the steps as "${vars.<field>}". A webhook handler that creates-and-classifies should branch FIRST and do ONE upsert_record per branch that inserts the whole record (all ${vars.*} fields PLUS the final status, no recordKey = insert) — do NOT insert the record and then set its status in a separate later upsert_record (without a recordKey that makes a second, orphan record). Validated write tool (audit-logged).',
      input_schema: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          description: { type: 'string' },
          steps: {
            type: 'array',
            description:
              'Ordered step objects, e.g. [{ "type": "upsert_record", "collection": "antraege", "recordKey": "${params.recordKey}", "data": { "status": "genehmigt" } }]',
            items: { type: 'object' },
          },
          webhook: {
            type: 'boolean',
            description:
              'Mark the action as meant for an inbound HTTP POST. No token is created or returned — a human generates it in the action editor.',
          },
          ...ACTION_CONTRACT_PROPS,
        },
        required: ['name', 'steps'],
      },
    },
    handler: async (input, ctx) => {
      const appId = reqAppId(input, ctx);
      const name = String(input['name'] ?? '').trim();
      const steps = Array.isArray(input['steps'])
        ? (input['steps'] as Array<Record<string, unknown>>)
        : [];
      if (!name || steps.length === 0) {
        throw new AppError(400, 'BAD_REQUEST', 'name and a non-empty steps array are required');
      }

      // Generate the step graph (shared builder, branching only via condition then/else).
      const { nodes, edges, pfadBerichtigt } = buildStepGraph(steps, AKTION_VERZWEIGUNGEN);
      const typFehler = actionStepTypeProblem(nodes);
      if (typFehler) throw new AppError(400, 'BAD_REQUEST', typFehler);

      const parsed = actionConfigSchema.safeParse({ nodes, edges, ...contractInput(input) });
      if (!parsed.success) {
        throw new AppError(400, 'BAD_REQUEST', `Invalid action steps: ${parsed.error.message}`);
      }
      // A `connector_call` to a missing operation is not saved (ADR 0440).
      await assertConnectorCallsResolvable(parsed.data, () => appId);
      assertKeineNeuenMethodenUeberschreiber(parsed.data);
      // Bound to an app: only connectors it may see — also `http_request` (correction round B).
      if (ctx.lockedAppId != null) {
        const problem = await connectorSichtProblem(appId, parsed.data);
        if (problem) throw new AppError(403, 'FORBIDDEN', `Action not created: ${problem}.`);
      }

      // **An agent never gets a webhook token** (ADR 0448, correction round A): with the token it could have
      // triggered the action itself without a human — including the follow-up workflows listening to it.
      // The token is generated by a human in the administration (action editor → webhook trigger); until
      // then the action runs only on click.
      const webhookGewuenscht = input['webhook'] === true;
      const stand = agentStand('create_action', ctx.runId, ctx.username);
      const res = await pool.query<{ id: number }>(
        `INSERT INTO app.application_action (app_id, name, description, config, created_by, verantwortlich,
                                             agent_stand, eingeschaltet)
         VALUES ($1, $2, $3, $4, $5, $5, $6, $7) RETURNING id`,
        [
          appId,
          name,
          (input['description'] as string | undefined) ?? null,
          JSON.stringify(parsed.data),
          ctx.username,
          JSON.stringify(stand),
          JSON.stringify(eingeschaltet(stand.agent, 'agent')),
        ]
      );
      const id = res.rows[0]!.id;
      await audit({
        appId,
        username: ctx.username,
        runId: ctx.runId ?? null,
        action: 'create',
        objectType: 'application_action',
        objectId: id,
        after: { name, ...(webhookGewuenscht ? { webhook: 'requested' } : {}) },
      });
      return JSON.stringify({
        created: true,
        actionId: id,
        name,
        ...(webhookGewuenscht
          ? {
              webhookToken: null,
              note:
                'No webhook token: an agent never receives one. The action runs on click until a human ' +
                'generates the token in the action editor (Webhook trigger) — tell the user to do that ' +
                'and to hand the address to the sending system.',
            }
          : {}),
        ...pfadHinweis(pfadBerichtigt),
        ...(await savedActionSql(appId, parsed.data)),
      });
    },
  },
  {
    definition: {
      name: 'create_workflow',
      description:
        'Create a global, cross-app Workflow that runs AUTOMATICALLY when an event fires — decoupled from the apps (the apps need not know about it). Pass `name`, `steps` (ordered workflow steps run top to bottom), and optionally `triggerEvent` + `filterAppId` to subscribe it to an event. Workflow steps target a specific app via `targetAppId`, e.g. { "type": "upsert_record", "targetAppId": <appId>, "collection": "protokoll", "data": { "ereignis": "…", "quell_app": "${vars.appId}" } } (or "notify"/"invoke_action" with targetAppId). Useful events: "action:completed"/"action:failed" (payload { appId, actionId, runId }), "webhook:received" ({ appId, actionId, bodyVerified, body, bodyBytes, headers } — body is the parsed inbound JSON/form body, null above 256 KB; headers only content-type plus those the action lists in config.webhook.forwardHeaders), "resource:uploaded"; the payload is available to the steps as "${vars.<field>}". `filterAppId` restricts the trigger to events from one source app. For a HUMAN approval that PAUSES the workflow until someone decides (BPM wait), use an approval step with then/else: { "type": "approval", "message": "…", "then": [<steps if approved>], "else": [<steps if rejected>] } — the run waits until resumed with approved/rejected. Without then/else, the next steps run only if approved; a rejection ends the run. For a TASK where a person sees data, fills in fields or attaches a file, use user_interaction with a contract: { "type": "user_interaction", "message": "Angebot ${vars.nr} prüfen", "assignTo": { "kind": "group", "value": "<Fachrolle>" }, "pageSlug": "<page with a workflow-interaction element>", "outputKey": "pruefung", "fields": [ { "key": "kunde", "mode": "show", "from": "angebot.kunde" }, { "key": "rabatt", "mode": "fill", "type": "number", "required": true, "max": 15 }, { "key": "aufmass", "mode": "fill", "type": "file" } ] } — modes show/edit/fill, types text|textarea|number|date|select|checkbox|file|rows; the result is ${vars.pruefung.rabatt}; then/else branch on released/rejected (without them: continue on released, end on rejected). Options on approval/user_interaction: requireComment ("reject"|"always"), commentKey, dueHours (+ reminder), notStarter (four eyes). Any step may carry logText — a line users see in the run protocol. set_subject { targetAppId, collection, recordKey } binds the run to a record. A page with the element task-list ("Meine Aufgaben") shows everything waiting for the viewer. (Trigger such a workflow manually with vars, e.g. the recordKey to act on.) Read the design guide "Aufgaben im Workflow" (search_help) first. POLL TRIGGER (no public address needed): pass `pollTrigger` instead of triggerEvent — { "appId": <app of the connector>, "httpConnectorId": <id>, "operation": "<key of a READ operation>", "params": { … }, "intervalSeconds": 300 (min 60), "delivery": "item"|"batch", "firstRun": "from_now"|"all", "maxItems": 100, "state": { "kind": "timestamp", "field": "fields.updated", "param": "<operation parameter that receives the marker>", "idField": "key", "overlapSeconds": 120 } | { "kind": "delta", "deltaPath": "@odata.deltaLink" } | { "kind": "seen_ids", "idField": "id" } }. Each new element starts one run with ${vars.item} (batch: ${vars.items}); delivery is AT LEAST ONCE — the steps must tolerate the same element twice. A workflow with a poll trigger is created SWITCHED OFF; only a human switches it on (update_workflow isActive: true asks the human for confirmation). Read the guide "abfrage-trigger" (search_help). RUNS WITHOUT A HUMAN: a workflow with an event or poll trigger that ACTS OUTSIDE (http_request, send_email, notify, a connector operation that writes or deletes, AI steps, SQL writes, approval/user tasks, invoke_workflow, parallel, or a sub-action that does any of this — the same rule as the risk level of actions) is created SWITCHED OFF; only a human switches it on. One that only reads and writes records is created switched on. In a run locked to one app, every targetAppId and the filterAppId must be that app. Validated write tool (audit-logged).',
      input_schema: {
        type: 'object',
        properties: {
          name: { type: 'string' },
          steps: {
            type: 'array',
            description: 'Ordered workflow step objects; each targets an app via targetAppId.',
            items: { type: 'object' },
          },
          triggerEvent: {
            type: 'string',
            description: 'Subscribe the workflow to this event, e.g. "action:completed".',
          },
          filterAppId: {
            type: 'number',
            description: 'Only trigger for events from this source app.',
          },
          pollTrigger: {
            type: 'object',
            description:
              'Poll trigger declaration (see description) — the workflow is created switched off.',
          },
        },
        required: ['name', 'steps'],
      },
    },
    handler: async (input, ctx) => {
      const name = String(input['name'] ?? '').trim();
      const steps = Array.isArray(input['steps'])
        ? (input['steps'] as Array<Record<string, unknown>>)
        : [];
      if (!name || steps.length === 0) {
        throw new AppError(400, 'BAD_REQUEST', 'name and a non-empty steps array are required');
      }

      // Generate the step graph (shared builder; condition AND approval branch — approval via
      // the 'approved'/'rejected' handles on which the human decision resumes).
      const { nodes, edges, pfadBerichtigt } = buildStepGraph(steps, WORKFLOW_VERZWEIGUNGEN);

      const parsed = workflowConfigSchema.safeParse({ nodes, edges });
      if (!parsed.success) {
        throw new AppError(400, 'BAD_REQUEST', `Invalid workflow steps: ${parsed.error.message}`);
      }
      await assertConnectorCallsResolvable(parsed.data, workflowStepApp);
      assertKeineNeuenMethodenUeberschreiber(parsed.data);

      const triggerEvent =
        typeof input['triggerEvent'] === 'string' ? (input['triggerEvent'] as string) : null;
      // Query trigger (ADR 0445): the assistant may declare it, only a human may switch it on — the
      // workflow is created switched off.
      let poll: ReturnType<typeof workflowPollTriggerSchema.parse> | null = null;
      if (input['pollTrigger'] !== undefined) {
        if (triggerEvent) {
          throw new AppError(400, 'BAD_REQUEST', 'pass either triggerEvent or pollTrigger');
        }
        const p = workflowPollTriggerSchema.safeParse(input['pollTrigger']);
        if (!p.success) {
          throw new AppError(400, 'BAD_REQUEST', `Invalid pollTrigger: ${p.error.message}`);
        }
        await assertPollTriggerResolvable('poll', p.data);
        poll = p.data;
      }
      const filterAppId =
        typeof input['filterAppId'] === 'number' ? (input['filterAppId'] as number) : null;
      // A workflow is instance-wide: a run bound to an app (MCP building) creates only one
      // that lies entirely in this app (ADR 0448 § 4).
      if (ctx.lockedAppId != null) {
        const problem =
          bindungsProblem(ctx.lockedAppId, {
            config: parsed.data,
            aboApps: triggerEvent ? [filterAppId] : [],
            pollApp: poll ? (poll.appId ?? null) : null,
            poll: poll !== null,
          }) ??
          (await connectorSichtProblem(
            ctx.lockedAppId,
            parsed.data,
            poll ? [poll.httpConnectorId] : []
          ));
        if (problem) throw new AppError(403, 'FORBIDDEN', `Workflow not created: ${problem}.`);
      }
      // If it runs without a human (event, polling on a timer) and acts outward, it is created
      // switched off — only a human switches it on (ADR 0448). Polling on a timer always (ADR 0445).
      const triggerType = poll ? 'poll' : triggerEvent ? 'event' : 'manual';
      const wirkung = ausloeserOhneMenschen(triggerType)
        ? await workflowWirkung(parsed.data)
        : null;
      const aktiv = poll === null && !wirkung?.aussen;
      const stand = agentStand('create_workflow', ctx.runId, ctx.username);
      const res = await pool.query<{ id: number }>(
        `INSERT INTO app.workflow (name, description, trigger_type, trigger_config, config, created_by, verantwortlich, is_active,
                                   agent_stand, eingeschaltet)
         VALUES ($1, $2, $3, $4, $5, $6, $6, $7, $8, $9) RETURNING id`,
        [
          name,
          null,
          triggerType,
          JSON.stringify(poll ?? {}),
          JSON.stringify(parsed.data),
          ctx.username,
          aktiv,
          JSON.stringify(stand),
          aktiv ? JSON.stringify(eingeschaltet(stand.agent, 'agent')) : null,
        ]
      );
      const id = res.rows[0]!.id;
      if (triggerEvent) {
        await pool.query(
          `INSERT INTO app.workflow_subscription (workflow_id, event_pattern, filter_config) VALUES ($1, $2, $3)`,
          [id, triggerEvent, JSON.stringify(filterAppId ? { appId: filterAppId } : {})]
        );
      }
      await audit({
        appId: null,
        username: ctx.username,
        runId: ctx.runId ?? null,
        action: 'create',
        objectType: 'workflow',
        objectId: id,
        after: {
          name,
          isActive: aktiv,
          ...(triggerEvent ? { triggerEvent } : {}),
          ...(poll ? { poll: true } : {}),
        },
      });
      const einschalten =
        ctx.kanal === 'mcp'
          ? 'Only a human switches it on, in the workflow editor of Morfira — not over this access. Tell the user.'
          : 'Only a human switches it on: in the workflow editor, or by confirming update_workflow isActive: true (the server asks the human for a code).';
      return JSON.stringify({
        created: true,
        workflowId: id,
        name,
        isActive: aktiv,
        ...(triggerEvent ? { triggerEvent } : {}),
        ...(poll
          ? {
              note: `The poll trigger is declared but switched OFF. ${einschalten} Delivery is at least once.`,
            }
          : wirkung?.aussen
            ? {
                note:
                  `Created SWITCHED OFF: it runs without a human (event trigger) and acts outside ` +
                  `(${wirkungText(wirkung)}). ${einschalten}`,
              }
            : {}),
        ...pfadHinweis(pfadBerichtigt),
      });
    },
  },
  // ── App overview & targeted inspection (read tools) ───────────────────────────
  // The agent should know the CURRENT state of the app before it builds/changes. get_app_overview gives in
  // ONE call the compact overall view; the list_*/describe_* tools drill down specifically. All
  // are read-only and app-scoped (ctx.appId), no data foreign to the app.
  {
    // Third-party data: labels of a connector's operations (ADR 0444, correction M2) — they can come from a foreign API description.
    untrustedOutput: true,
    definition: {
      name: 'get_app_overview',
      description:
        'Get a compact, COMPREHENSIVE overview of the current app in ONE call: its metadata incl. the **app description** (read it — it often defines codes, units and business terms such as how a metric is computed), pages (with description, end-user help and the elements on each), data collections (record counts + declared fields with label, select options and reference targets), **savedQueries** (named views you can SELECT from by name in query_database — prefer them when one matches the question, they encode the agreed calculation), actions, the global workflows that touch it (with description), database connectors, **httpConnectors (with the id you need for dataSource.httpConnectorId)**, variable keys and reports. Call this FIRST to understand what already exists before creating or changing anything.',
      input_schema: {
        type: 'object',
        properties: {
          appId: { type: 'number' },
          fullHelp: {
            type: 'array',
            items: { type: 'string' },
            description:
              'Page slugs whose end-user help comes back WHOLE — otherwise help is cut at 600 characters (marked "[truncated …]"). Use it before rewriting a help text.',
          },
        },
      },
    },
    handler: async (input, ctx) => {
      const appId = reqAppId(input, ctx);
      // The whole help of the named pages (ADR 0635): before, a help text over 600 characters was
      // only ever seen cut, and the assistant had to ask the user for the rest of its own app.
      const ganzeHilfe = new Set(
        Array.isArray(input['fullHelp']) ? input['fullHelp'].map((x) => String(x)) : []
      );
      const [
        appRes,
        pagesRes,
        elemsRes,
        collRes,
        schemaRes,
        actRes,
        wfRes,
        subRes,
        connRes,
        httpConnRes,
        varRes,
        reportRes,
        abfragen,
      ] = await Promise.all([
        // ADR 0244: the app description — in the baseline it carried the definitions on which
        // four of five answers failed, and no tool read it.
        pool.query(
          "SELECT id, slug, name, is_public, db_schema, meta->>'description' AS description FROM app.application WHERE id = $1",
          [appId]
        ),
        pool.query(
          // Title, description and help may be `$i18n` nodes (ADR 0026) — localized below.
          "SELECT id, slug, meta->'title' AS title, meta->'description' AS description, meta->'help' AS help FROM app.application_page WHERE app_id = $1 ORDER BY sort_order",
          [appId]
        ),
        pool.query(
          'SELECT page_id, element_type, ref_name FROM app.application_page_element WHERE app_id = $1 AND is_active = true ORDER BY page_id, sort_order',
          [appId]
        ),
        // ADR 0211: one real table per collection — counting happens there.
        recordCountRows(appId),
        pool.query(
          'SELECT collection, fields, meta FROM app.application_record_schema WHERE app_id = $1',
          [appId]
        ),
        pool.query(
          'SELECT id, name, description, webhook_token_hash IS NOT NULL AS webhook, is_active FROM app.application_action WHERE app_id = $1 ORDER BY name',
          [appId]
        ),
        pool.query(
          'SELECT id, name, description, trigger_type, config FROM app.workflow ORDER BY name'
        ),
        pool.query(
          'SELECT workflow_id, event_pattern, filter_config FROM app.workflow_subscription'
        ),
        pool.query(
          'SELECT id, name, type FROM app.application_connector WHERE app_id = $1 ORDER BY name',
          [appId]
        ),
        // HTTP connectors with their **ID** (ADR 0125): `dataSource.httpConnectorId` requires
        // a number, and up to here not a single tool showed it — an agent could only
        // guess it. That is exactly what happened: `httpConnectorId: "TMDb"`, the name from the task.
        // Plus the instance-wide ones (`app_id IS NULL`) that are released for this app (ADR 0222) —
        // without release the runtime rejects them, so the agent does not offer them in the first place.
        pool.query(
          `SELECT c.id, c.name, c.config->>'baseUrl' AS base_url,
                  COALESCE(c.config->'auth'->>'kind', 'none') AS auth_kind, (c.app_id IS NULL) AS global,
                  c.config->'operations' AS operations
             FROM app.application_http_connector c
            WHERE (c.app_id = $1 OR (c.app_id IS NULL AND EXISTS (
                     SELECT 1 FROM app.application_connector_grant g
                      WHERE g.app_id = $1 AND g.http_connector_id = c.id)))
              AND c.is_active = true
            ORDER BY c.name`,
          [appId]
        ),
        pool.query(
          'SELECT key FROM app.application_variable WHERE app_id = $1 ORDER BY sort_order, key',
          [appId]
        ),
        pool.query(
          'SELECT name FROM app.application_report WHERE app_id = $1 AND is_active = true ORDER BY name',
          [appId]
        ),
        gespeicherteAbfragen(appId),
      ]);
      const app = appRes.rows[0] as Record<string, unknown> | undefined;
      if (!app) throw new AppError(404, 'NOT_FOUND', 'App not found');

      const elementsByPage = new Map<number, Array<{ type: string; ref: string | null }>>();
      for (const e of elemsRes.rows) {
        const pid = e['page_id'] as number;
        const list = elementsByPage.get(pid) ?? [];
        list.push({
          type: e['element_type'] as string,
          ref: (e['ref_name'] as string | null) ?? null,
        });
        elementsByPage.set(pid, list);
      }

      // Collections: union of those holding records and those with a declared schema (a schema may
      // exist before any record is written).
      const fieldsByCollection = new Map<string, FeldSicht[]>();
      const metaByCollection = new Map<string, ReturnType<typeof collectionMetaFields>>();
      for (const s of schemaRes.rows) {
        fieldsByCollection.set(s['collection'] as string, feldSicht(s['fields']));
        metaByCollection.set(
          s['collection'] as string,
          collectionMetaFields(s['meta'] as CollectionMetaRaw)
        );
      }
      const recordCounts = new Map<string, number>();
      for (const c of collRes.rows)
        recordCounts.set(c['collection'] as string, c['records'] as number);
      const collectionNames = [
        ...new Set([...recordCounts.keys(), ...fieldsByCollection.keys()]),
      ].sort();

      // A global workflow "touches" this app if any step targets it or its trigger is filtered to it.
      const subsByWf = new Map<number, number[]>();
      for (const sub of subRes.rows) {
        const fc = (sub['filter_config'] ?? {}) as { appId?: number };
        const list = subsByWf.get(sub['workflow_id'] as number) ?? [];
        if (typeof fc.appId === 'number') list.push(fc.appId);
        subsByWf.set(sub['workflow_id'] as number, list);
      }
      const workflows = wfRes.rows
        .map((w) => {
          const cfg = (w['config'] ?? {}) as { nodes?: Array<{ targetAppId?: number }> };
          const targetsApp =
            Array.isArray(cfg.nodes) && cfg.nodes.some((n) => n.targetAppId === appId);
          const filteredToApp = (subsByWf.get(w['id'] as number) ?? []).includes(appId);
          const beschreibung = gekuerzt(w['description'], 300);
          return {
            id: w['id'] as number,
            name: w['name'] as string,
            ...(beschreibung ? { description: beschreibung } : {}),
            trigger: w['trigger_type'] as string,
            touchesThisApp: targetsApp || filteredToApp,
          };
        })
        .filter((w) => w.touchesThisApp);

      const appBeschreibung = gekuerzt(app['description'], 4000);
      return JSON.stringify({
        app: {
          id: app['id'],
          slug: app['slug'],
          name: app['name'],
          ...(appBeschreibung ? { description: appBeschreibung } : {}),
          isPublic: app['is_public'],
          // ADR 0211: every collection is the table <dbSchema>.<collection> — for SQL steps.
          dbSchema: app['db_schema'],
        },
        pages: pagesRes.rows.map((p) => {
          const beschreibung = gekuerzt(localizedText(p['description']), 300);
          const hilfeText = localizedText(p['help']);
          const hilfe = ganzeHilfe.has(String(p['slug']))
            ? hilfeText.trim() || undefined
            : gekuerzt(hilfeText, 600)?.replace(
                /\[truncated, (\d+) characters\]$/,
                `[truncated, $1 characters — fullHelp: ["${String(p['slug'])}"] returns it whole]`
              );
          return {
            id: p['id'],
            slug: p['slug'],
            title: localizedText(p['title']) || p['slug'],
            ...(beschreibung ? { description: beschreibung } : {}),
            ...(hilfe ? { help: hilfe } : {}),
            elements: elementsByPage.get(p['id'] as number) ?? [],
          };
        }),
        collections: collectionNames.map((name) => ({
          collection: name,
          ...metaByCollection.get(name),
          records: recordCounts.get(name) ?? 0,
          fields: fieldsByCollection.get(name) ?? [],
        })),
        // ADR 0244: views in the app's schema — `SELECT … FROM <name>` in query_database.
        savedQueries: abfragen,
        actions: actRes.rows,
        workflows,
        connectors: connRes.rows,
        // Per connector its operations, briefly (ADR 0444): key, label, effect — the
        // whole operation is supplied by list_connector_operations.
        httpConnectors: httpConnRes.rows.map((c: Record<string, unknown>) => {
          const { operations, ...rest } = c;
          const ops = Array.isArray(operations)
            ? (operations as Array<{ key?: unknown; label?: unknown; effect?: unknown }>)
                .filter((o) => typeof o?.key === 'string')
                .map((o) => ({ key: o.key, label: o.label, effect: o.effect }))
            : [];
          return ops.length > 0 ? { ...rest, operations: ops } : rest;
        }),
        variables: varRes.rows.map((v) => v['key']),
        reports: reportRes.rows.map((r) => r['name']),
      });
    },
  },
  {
    definition: {
      name: 'list_collections',
      description:
        "List the app's data collections (record-store) with their record count and declared fields (if a schema exists). Use describe_collection to inspect one in detail.",
      input_schema: { type: 'object', properties: { appId: { type: 'number' } } },
    },
    handler: async (input, ctx) => {
      const appId = reqAppId(input, ctx);
      const [collRes, schemaRes] = await Promise.all([
        // ADR 0211: one real table per collection — counting happens there.
        recordCountRows(appId),
        pool.query(
          'SELECT collection, fields FROM app.application_record_schema WHERE app_id = $1',
          [appId]
        ),
      ]);
      const fieldsByCollection = new Map<string, FeldSicht[]>();
      for (const s of schemaRes.rows) {
        fieldsByCollection.set(s['collection'] as string, feldSicht(s['fields']));
      }
      const recordCounts = new Map<string, number>();
      for (const c of collRes.rows)
        recordCounts.set(c['collection'] as string, c['records'] as number);
      const names = [...new Set([...recordCounts.keys(), ...fieldsByCollection.keys()])].sort();
      return JSON.stringify(
        names.map((name) => ({
          collection: name,
          records: recordCounts.get(name) ?? 0,
          fields: fieldsByCollection.get(name) ?? [],
        }))
      );
    },
  },
  {
    untrustedOutput: true,
    definition: {
      name: 'describe_collection',
      description:
        'Describe one record-store collection: its description and declared schema fields (with label, select options, reference targets and the maintained MEANING of a field: description, synonyms, valueMeanings — e.g. what a status code stands for —, unit, sensitivity) PLUS the field keys actually present in a sample of records, the record count, a PROFILE (how many records fill each field; for select fields the count per value) and up to 3 sample records. Values of fields marked sensitive are never shown.',
      input_schema: {
        type: 'object',
        properties: {
          appId: { type: 'number' },
          collection: { type: 'string' },
        },
        required: ['collection'],
      },
    },
    handler: async (input, ctx) => {
      const appId = reqAppId(input, ctx);
      const collection = String(input['collection'] ?? '').trim();
      if (!collection) throw new AppError(400, 'BAD_REQUEST', 'collection is required');
      const table = await resolveCollectionTable(pool, appId, collection);
      const [schemaRes, sampleRes, countRes] = await Promise.all([
        pool.query(
          'SELECT fields, key_field, meta FROM app.application_record_schema WHERE app_id = $1 AND collection = $2',
          [appId, collection]
        ),
        table
          ? pool.query<{ data: Record<string, unknown> }>(
              `SELECT data FROM ${recordSource(table)} r ORDER BY updated_at DESC LIMIT 3`
            )
          : { rows: [] as Array<{ data: Record<string, unknown> }> },
        table
          ? pool.query<{ n: string }>(`SELECT count(*) AS n FROM ${table.ident}`)
          : { rows: [{ n: '0' }] },
      ]);
      // Infer the real field set from the sample (union of object keys) — covers collections that
      // have no declared schema (the agent still learns what fields exist).
      const observed = new Set<string>();
      for (const row of sampleRes.rows) {
        for (const k of Object.keys(row.data ?? {})) observed.add(k);
      }
      const schemaRow = schemaRes.rows[0] as
        | { fields?: unknown; key_field?: string | null; meta?: CollectionMetaRaw }
        | undefined;
      // E8 (ADR 0245): values of confidential fields never leave the instance — not even as an example.
      const vertraulich = vertraulicheFelder(schemaRow?.fields);
      const zeitfelder = zeitpunktFelder(schemaRow?.fields);
      const sample = sampleRes.rows.map((r) => {
        const zeile = { ...(r.data ?? {}) };
        for (const k of vertraulich) if (k in zeile) zeile[k] = '[vertraulich]';
        // Timestamps in local time with offset (ADR 0408), as with query_database.
        for (const k of zeitfelder) {
          const d = typeof zeile[k] === 'string' ? new Date(zeile[k]) : null;
          if (d && !Number.isNaN(d.getTime())) zeile[k] = zeitpunktInOrtszeit(d);
        }
        return zeile;
      });
      return JSON.stringify({
        collection,
        ...collectionMetaFields(schemaRow?.meta),
        records: Number(countRes.rows[0]?.n ?? 0),
        declaredFields: schemaRow ? feldSicht(schemaRow.fields) : [],
        keyField: schemaRow?.key_field ?? null,
        observedFields: [...observed].sort(),
        // Facts, no interpretation (E3): applies immediately, without approval.
        ...(table && schemaRow ? { profile: await feldProfil(table, schemaRow.fields) } : {}),
        sample,
      });
    },
  },
  {
    untrustedOutput: true,
    definition: {
      name: 'infer_collection_schema',
      description:
        'PROPOSE a collection schema from real data instead of guessing field names — read-only, writes nothing. Three sources: source "collection" derives the fields from the records ALREADY stored in an (untyped) collection — use this to retrofit a schema onto existing data; source "table" reads the columns of a table in the platform DB or a connector (pass "table", optionally "dbSchema"/"connectorId") — use this when the app mirrors an existing database table; source "file" parses uploaded file text ("format" csv|json|xlsx + "content"; xlsx is base64) — only usable when the content is actually available to you. Returns { fields, keyFieldCandidate?, notes, sampledRows }: `fields` is ready to hand to define_collection, `keyFieldCandidate` is a SUGGESTION (not set), and `notes` flag what needs a human decision (localized numbers/dates left as text, values that do not fit the type, a column that is entirely empty). Read the notes before calling define_collection — the proposal is a draft, not a verdict.',
      input_schema: {
        type: 'object',
        properties: {
          appId: { type: 'number' },
          source: { type: 'string', description: 'One of: collection | table | file' },
          collection: {
            type: 'string',
            description: 'source=collection: the collection to derive from',
          },
          table: { type: 'string', description: 'source=table: table name' },
          dbSchema: {
            type: 'string',
            description: 'source=table: optional DB schema of the table',
          },
          connectorId: { type: 'number', description: 'source=table: optional external connector' },
          format: { type: 'string', description: 'source=file: csv | json | xlsx' },
          content: { type: 'string', description: 'source=file: the file text (xlsx base64)' },
        },
        required: ['source'],
      },
    },
    handler: async (input, ctx) => {
      const appId = reqAppId(input, ctx);
      const parsed = inferSchemaRequestSchema.safeParse(input);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        throw new AppError(
          400,
          'BAD_REQUEST',
          `invalid inference request: ${issue ? `${issue.path.join('.') || 'source'}: ${issue.message}` : 'validation failed'}`
        );
      }
      return JSON.stringify(await inferSchemaForApp(appId, parsed.data));
    },
  },
  {
    definition: {
      name: 'define_collection',
      description:
        'Declare the typed SCHEMA of a data collection — the app\'s data model. (Field MEANINGS — description, synonyms, valueMeanings, sensitivity — are maintained by a human in the data-model editor; they are kept as they are and cannot be set here. `unit` is the exception: set it on number fields — "€", "%", "Stunden", "km" — and forms show it in the field while table columns derive money/percent/number formats from it; omitted, a field keeps its unit.) Call this BEFORE building a record-form or a table on a new collection: without a schema the record store accepts anything, the server validates nothing, and the auto-CRUD generator cannot run. Fields are [{ name, type, label?, required?, unique?, default?, options?, auto?, min?, max?, maxLength?, unit? }] with type one of text|number|boolean|date|datetime|select|reference ("select" needs "options": the allowed values; "reference" links to a record of another collection and needs "reference": { "collection": "<target>", "display"?: "<target field shown to people, e.g. name>" } — the stored value is the record_key of the target record). `auto` makes the database assign the value on create — a running number: { "kind": "sequence", "format"?: "R-{YYYY}-{0000}" (text fields only; {YYYY}/{YY}/{MM} and exactly one {0…0}), "reset"?: "never"|"yearly"|"monthly", "start"?: 1, "gapless"?: false, "assignOn"?: { "field": "status", "values": ["gestellt"] } } — assignOn = assign only when that field takes one of the values (a draft stays without number; not for the keyField); never send a value for such a field yourself, and keep `auto` when re-defining (describe_collection shows it). Value LIMITS are enforced by the database on every write path: `min`/`max` for number (a number, e.g. a percentage 0–100), date ("YYYY-MM-DD") and datetime (ISO timestamp); `maxLength` for text (characters). Use them instead of validating in pages or actions; existing records outside new limits make the call fail with their count. `keyField` promotes one data field to the record\'s natural key (e.g. an invoice number) — omit it and records get a generated uuid key. Field NAMES are identifiers: lowercase, no spaces, no dashes (e.g. "kunden_nr") because they appear in tokens like "${row.kunden_nr}"; put the human wording in `label`. This REPLACES the collection\'s field list — when changing an existing one, call describe_collection first and pass ALL fields with everything it shows for them (label, required, unique, options, min/max …), or the omitted ones are gone. Omitted `default`, `keyField` and `uniqueGroups` stay as they are; remove them explicitly with `default: null`, `keyField: ""`, `uniqueGroups: []`. The result lists under `removed` what the table no longer has: read it, and repair or report what the user did not ask for. `lock` and `retention` also stay when omitted; while records are locked or kept they can only be tightened. BUSINESS RULES belong here too, not in pages or actions — the database enforces them on every write path (forms, actions, imports, you): `rules` for conditional required fields and cross-field checks (a date calculates in whole days: "erste_behandlung <= ausgestellt_am + 28" — no helper field for a deadline), `transitions` for a status chain, `appendOnly` for logs that must never change, `groupRules` for rules across ROWS (only once, never overlapping, at most n — e.g. a therapist never booked twice, a prescription billed only once). Like lock, omitted `rules`/`transitions`/`appendOnly`/`groupRules` stay as they are; pass `rules: []`, `transitions: {}` or `groupRules: []` to remove them. Validated write tool (audit-logged).',
      input_schema: {
        type: 'object',
        properties: {
          appId: { type: 'number' },
          collection: {
            type: 'string',
            description: 'Collection name, lowercase identifier — e.g. "besucher"',
          },
          fields: {
            type: 'array',
            description:
              'Complete field list, e.g. [{ "name": "titel", "type": "text", "required": true }, { "name": "status", "type": "select", "options": ["offen", "genehmigt"] }]',
            items: { type: 'object' },
          },
          keyField: {
            type: 'string',
            description:
              'Optional: name of the field serving as the natural record key. Omitted on an existing table, it stays as it is; "" removes it.',
          },
          uniqueGroups: {
            type: 'array',
            description:
              'Optional: combinations of fields that may occur only once together, e.g. [{ "fields": ["mitarbeiter", "datum", "auftrag"] }] = one time entry per employee, day and job. Empty values count as equal. Omitted, the existing ones stay; [] removes them. A single unique field stays "unique": true on the field. Existing duplicates make the call fail with their count.',
            items: { type: 'object' },
          },
          lock: {
            type: 'object',
            description:
              'Optional: LOCK records once a status is reached (invoices, delivery notes): { "field": "status", "values": ["final", "sent", "cancelled"], "editable"?: ["sent_at"] }. A locked record only changes `field` among `values` (final → sent → cancelled) and the `editable` fields; it cannot be deleted. Corrections are a new record (cancellation), never an edit. `field` must be a select (values from its options), text or boolean field ("true").',
          },
          parentLock: {
            type: 'object',
            description:
              'Optional: LOCK WITH THE PARENT — { "via": "rechnung" } on the LINES of a lockable record (invoice positions, delivery-note lines): while the record the reference field `via` points to is locked by ITS `lock`, rows here cannot be added, changed or deleted. Use it instead of copying the parent status into the lines — a new line starts with its initial value, so a lock on the line itself never stops appending to a final invoice. `via` must be a reference field of this table. Omitted, it stays as it is.',
          },
          retention: {
            type: 'object',
            description:
              'Optional: RETENTION obligation { "years": 8 } — records stay until the end of the calendar year "year created + years" (German tax law: invoices 8, books 10). With a lock it applies to locked records only (drafts may be deleted). No delete path gets past it.',
          },
          rules: {
            type: 'array',
            description:
              'Optional: RULES every record must satisfy, as formulas over the fields: [{ "name": "massnahme_bei_ueberschreitung", "when"?: "temperatur > 7", "check": "NOT(ISBLANK(massnahme))", "message": "Bei mehr als 7 °C gehört eine Maßnahme dazu.", "fields"?: ["massnahme"] }]. A rule is broken only when `check` is explicitly FALSE while `when` holds (empty values break nothing — "ende >= beginn" applies once both are set). Conditional required field = when + "NOT(ISBLANK(field))". Cross-field: "ende >= beginn", "stunden <= 10". Quarter hours: "MOD(stunden * 4; 1) = 0". Language: field names, numbers (1,5 or 1.5), "text", = <> < <= > >=, + - * / ^, & (join text), IF(c; a; b), AND(…), OR(…), NOT(x), ISBLANK(x), ROUND(x; 2), ABS(x), MOD(a; b), CONCAT(…), TRUE/FALSE — German names (WENN, UND, ODER, NICHT, ISTLEER, RUNDEN, REST) work too; arguments are separated by ";". Text compares without case; a date compares with a date or "YYYY-MM-DD". `message` is shown to the user at `fields` (default: the fields in `check`) — write it in the language of the user. Existing records that break a new rule make the call fail with their count.',
            items: { type: 'object' },
          },
          transitions: {
            type: 'object',
            description:
              'Optional: STATUS CHAINS per select field — which value may change into which: { "status": { "": ["offen"], "offen": ["bestellt", "storniert"], "bestellt": ["eingetroffen", "storniert"], "eingetroffen": ["abgeholt"] } }. Use a chain only when the task describes an ORDER of steps whose skipping must be refused — to freeze a record once it reaches a status, use `lock` instead. The key "" lists the values a record may START with: set it ONLY when the task says how a record must begin, because it also refuses creating or importing records that are already further along (an invoice already "bezahlt", a plan already "versandt"); omit it to allow any start. A value without an entry is final ("abgeholt", "storniert"). A set value cannot be cleared. Every value must be an option of the field. Status buttons (actions) still do the change — the chain makes the database refuse any other path.',
          },
          appendOnly: {
            type: 'boolean',
            description:
              'Optional: true = APPEND ONLY — records can be created but never changed or deleted (HACCP temperature logs, inspection records, measurements). A correction is a new record. With `retention` a record may go once the retention period ends. While records exist it cannot be switched off.',
          },
          groupRules: {
            type: 'array',
            description:
              'Optional: RULES ACROSS ROWS — what a rule on one record cannot see. Rows with equal values in `groupBy` form a group; only rows where `when` is true count; a row with an empty group field, start or end does not count. Kinds: { "name": "therapeut_frei", "kind": "no_overlap", "groupBy": ["therapeut"], "start": "beginn", "end": "ende", "when": "status <> \\"abgesagt\\"", "message": "Der Therapeut hat zu dieser Zeit schon einen Termin." } = periods of a group never overlap (start/end both datetime — the next may begin when the previous ends — or both date, a day counts whole); add a second rule with groupBy ["raum"] for rooms. { "name": "einmal_abrechnen", "kind": "unique", "groupBy": ["verordnung", "art"], "when": "status <> \\"storniert\\"", "message": "…" } = only ONE row per group (after a cancellation a new one is allowed). { "name": "nicht_mehr_als_verordnet", "kind": "max_count", "groupBy": ["verordnung"], "max": { "via": "verordnung", "field": "anzahl" }, "message": "…" } = at most n rows per group — a fixed number or a number field of the record the reference field `via` points to (define that table first). The database enforces them on EVERY write path, also against two users at the same moment — never re-build them as checks in actions. Existing rows that break a new rule make the call fail with their count.',
            items: { type: 'object' },
          },
        },
        rowAccess: {
          type: 'object',
          description:
            'Optional: WHO SEES WHICH ROWS — { "see": { "own": { "field": "mitarbeiter" }, "roles": ["buero"] } }. Each person sees only the rows whose `own.field` points at them: a reference to the app\'s people table (meta.persons, set_app_persons) or a text field holding the login. The named app roles see every row; the app\'s managers, instance admins, workflows and schedules always do. The DATABASE enforces it on every path — pages, search, selection lists, history, authored SQL. A filter with ${user.*} in a data source only shapes one element and is NO boundary: for "each employee sees only their own times" use this. INHERIT: { "see": { "inherit": { "field": "projekt" } } } = a row is visible when the row its reference points at is (tasks of a project; the other table needs a rule of its own, no cycles). CHANGE apart from SEE: { "see": {}, "change": { "own": { "field": "mitarbeiter" }, "roles": ["leitung"] } } = everyone sees every row, only the own rows (and the named roles every row) can be created, changed, deleted — a holiday plan. { "see": {} } removes it; if missing, the previous state stays.',
        },
        required: ['collection', 'fields'],
      },
    },
    handler: async (input, ctx) => {
      const appId = reqAppId(input, ctx);
      const collection = String(input['collection'] ?? '').trim();
      if (!collection) throw new AppError(400, 'BAD_REQUEST', 'collection is required');

      // Before Zod: Zod silently discards unknown keys — `references: {…}` instead of `reference`
      // saved a text field and reported `saved: true` (finding D2). The editor never produces either.
      const eingabeFehler = defineCollectionInputProblems(input['fields']);
      if (eingabeFehler.length > 0) {
        throw new AppError(400, 'BAD_REQUEST', eingabeFehler.join(' '));
      }
      // Same validation as the admin endpoint — the agent gets no weaker gate than a human editor.
      const parsed = collectionSchemaSchema.safeParse({
        fields: input['fields'],
        ...(typeof input['keyField'] === 'string' && input['keyField']
          ? { keyField: input['keyField'] }
          : {}),
        // Unique combinations (ADR 0302): named, they replace the previous ones entirely; if missing, those
        // stay (`behalteUngenanntes`, ADR 0642).
        ...(Array.isArray(input['uniqueGroups']) ? { uniqueGroups: input['uniqueGroups'] } : {}),
        // Lock/retention (ADR 0320): if missing, the DDL service keeps the previous ones
        // (`protection: 'keep'`) — the assistant can set protection but never remove it.
        ...(input['lock'] && typeof input['lock'] === 'object' ? { lock: input['lock'] } : {}),
        ...(input['retention'] && typeof input['retention'] === 'object'
          ? { retention: input['retention'] }
          : {}),
        // Locked together with the parent record (ADR 0501): if missing, the previous state stays.
        ...(input['parentLock'] && typeof input['parentLock'] === 'object'
          ? { parentLock: input['parentLock'] }
          : {}),
        // Rules, status chains, append only (ADR 0405/0406): if missing, the previous state stays.
        ...(Array.isArray(input['rules']) ? { rules: input['rules'] } : {}),
        // Who sees which rows (ADR 0625): if missing, the previous state stays (`keepRowAccess`).
        ...(input['rowAccess'] && typeof input['rowAccess'] === 'object'
          ? { rowAccess: input['rowAccess'] }
          : {}),
        ...(input['transitions'] && typeof input['transitions'] === 'object'
          ? { transitions: input['transitions'] }
          : {}),
        ...(typeof input['appendOnly'] === 'boolean' ? { appendOnly: input['appendOnly'] } : {}),
        // Rules across several rows (ADR 0412): if missing, the previous state stays.
        ...(Array.isArray(input['groupRules']) ? { groupRules: input['groupRules'] } : {}),
      });
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        throw new AppError(
          400,
          'BAD_REQUEST',
          `invalid schema: ${issue ? `${issue.path.join('.') || 'fields'}: ${issue.message}` : 'validation failed'}`
        );
      }
      // The assistant does not set meaning (ADR 0245): an interpretation that a language model words
      // applies only after approval by a human (E3) — and that is saving in the editor. The
      // statements are dropped here; the DDL service then keeps the previous meaning per field.
      // Exception unit (ADR 0496): a statement about the value that format and form read.
      //
      // Semantic checks from the same source as the draft editor (`collectionSchemaIssues`)
      // — what is shown red there is rejected here. Since ADR 0211 an unclean field name
      // is part of it (it becomes a column name, O4); warnings stay advisory. Before any DB access.
      const pruefe = (s: CollectionSchemaInput) => {
        const blocking = collectionSchemaIssues(ohneBedeutung(s)).filter(
          (i) => i.severity === 'error'
        );
        if (blocking.length > 0) {
          throw new AppError(400, 'BAD_REQUEST', blocking.map((i) => i.message).join(' '));
        }
      };
      pruefe(parsed.data);

      const before = await pool.query<{
        fields: unknown;
        key_field?: string | null;
        meta?: CollectionMetaRaw;
      }>(
        'SELECT fields, key_field, meta FROM app.application_record_schema WHERE app_id = $1 AND collection = $2',
        [appId, collection]
      );
      const previous = before.rows[0];
      const gruppenVorher = collectionMetaFields(previous?.meta).uniqueGroups;
      const vorher: TabelleVorher | null = previous
        ? {
            fields: Array.isArray(previous.fields)
              ? (previous.fields as TabelleVorher['fields'])
              : [],
            ...(previous.key_field ? { keyField: previous.key_field } : {}),
            ...(gruppenVorher ? { uniqueGroups: gruppenVorher } : {}),
          }
        : null;
      // What the call does not name stays (ADR 0642): default, index, key field, unique combinations.
      const { schema: vollstaendig, kept } = behalteUngenanntes(parsed.data, input, vorher);
      // Kept and new have to fit together — e.g. a key field that is to get its number only later.
      if (kept.length > 0) pruefe(vollstaendig);
      const schema = bedeutungVomAssistenten(vollstaendig, previous?.fields);
      const removed = weggefallen(vorher, schema);

      // Saving the schema = creating or changing the table (ADR 0212). Without `confirmLoss`: an agent
      // never silently removes values — if it fails on that, it is told the number.
      // The log (before/after, AI run) is written by the DDL service itself.
      try {
        await applyCollectionSchema(appId, collection, schema, {
          actor: { username: ctx.username, via: 'agent', runId: ctx.runId ?? null },
        });
      } catch (err) {
        if (err instanceof RecordValidationError) {
          throw new AppError(400, 'BAD_REQUEST', err.errors.join(' '));
        }
        throw err;
      }
      const warnings = anfangsHinweise(schema);
      const hints = [...zeitraumHinweise(schema), ...(await elternSperreHinweise(appId, schema))];
      return JSON.stringify({
        saved: true,
        collection,
        replacedExisting: Boolean(previous),
        ...(kept.length > 0 ? { keptAlthoughOmitted: kept } : {}),
        // Named instead of silent (ADR 0642): the last text before the next turn is where it is read.
        ...(removed.length > 0
          ? {
              removed,
              removedNote:
                'The table had this before and has it no longer. If the user did not ask for that, call define_collection again WITH it; otherwise tell the user.',
            }
          : {}),
        fields: schema.fields.map((f) => f.name),
        ...(schema.keyField ? { keyField: schema.keyField } : {}),
        ...(schema.rules ? { rules: schema.rules.map((r) => r.name) } : {}),
        ...(schema.transitions ? { transitions: Object.keys(schema.transitions) } : {}),
        ...(schema.appendOnly !== undefined ? { appendOnly: schema.appendOnly } : {}),
        ...(schema.parentLock ? { parentLock: schema.parentLock } : {}),
        ...(schema.groupRules ? { groupRules: schema.groupRules.map((r) => r.name) } : {}),
        ...(warnings.length > 0 ? { warnings } : {}),
        ...(hints.length > 0 ? { hints } : {}),
      });
    },
  },
  {
    definition: {
      name: 'list_page_elements',
      description:
        "List the elements currently on a page (id, element type, ref name, config, data source) PLUS the page's UI rules (client-side interaction logic: show/hide, set values, navigate …) PLUS its grid LAYOUT per breakpoint (`layouts.default|tablet|mobile`: 12-column grid, one row = 60 px; each item { elementId, ref, type, x, y, w, h, fillY? }, sorted top-left to bottom-right; a breakpoint without its own layout uses default) — use it to see what a page already contains and how it is arranged before changing it, e.g. to mirror another page's arrangement. Pair the returned element id with update_element to edit one; change the rules with set_ui_rules, the arrangement with layout_page.",
      input_schema: {
        type: 'object',
        properties: { appId: { type: 'number' }, pageId: { type: 'number' } },
        required: ['pageId'],
      },
    },
    handler: async (input, ctx) => {
      const appId = reqAppId(input, ctx);
      const pageId = typeof input['pageId'] === 'number' ? (input['pageId'] as number) : NaN;
      if (!Number.isInteger(pageId))
        throw new AppError(400, 'BAD_REQUEST', 'pageId (number) is required');
      // App-scoped: only elements of a page that belongs to the agent's app. The UI rules travel
      // along — interaction logic was otherwise invisible to the agent, and a page rebuild tore
      // it apart unnoticed.
      const [res, rules, layouts] = await Promise.all([
        pool.query(
          `SELECT e.id, e.element_type, e.ref_name, e.config, e.data_source, e.sort_order, e.is_active
             FROM app.application_page_element e
             JOIN app.application_page p ON p.id = e.page_id
            WHERE e.page_id = $1 AND p.app_id = $2
            ORDER BY e.sort_order`,
          [pageId, appId]
        ),
        pool.query(
          `SELECT r.rule, r.sort_order
             FROM app.application_page_ui_rule r
             JOIN app.application_page p ON p.id = r.page_id
            WHERE r.page_id = $1 AND p.app_id = $2 AND r.is_active = true
            ORDER BY r.sort_order`,
          [pageId, appId]
        ),
        // The arrangement (finding D14): without it the assistant rebuilt "like on kunden" blindly and
        // searched via query_database in tables it may not read.
        pool.query<{ breakpoint: string; layout: unknown }>(
          `SELECT l.breakpoint, l.layout
             FROM app.application_page_layout l
             JOIN app.application_page p ON p.id = l.page_id
            WHERE l.page_id = $1 AND p.app_id = $2`,
          [pageId, appId]
        ),
      ]);
      return JSON.stringify({
        elements: res.rows,
        uiRules: rules.rows,
        layouts: layoutSicht(
          layouts.rows,
          res.rows as Array<{ id: number; element_type: string; ref_name: string | null }>
        ),
      });
    },
  },
  {
    definition: {
      name: 'list_actions',
      description:
        'List the app\'s server actions (id, name, description, whether it has a webhook trigger, active flag, the step types in its graph) plus what run_action needs (ADR 0252): `params` — the declared parameter contract — or, without one, `paramsUsed` (the ${params.*} its steps read); and `risk`: "autonomous" (only reads/writes records — runs at once, reversible) or "confirm" (deletes, side effects, SQL or marked by the admin — needs the human\'s code) with the reasons. Use suggest_ai_replacements for AI-step advice on a specific action.',
      input_schema: { type: 'object', properties: { appId: { type: 'number' } } },
    },
    handler: async (input, ctx) => {
      const appId = reqAppId(input, ctx);
      const res = await pool.query(
        'SELECT id, name, description, webhook_token_hash IS NOT NULL AS webhook, is_active, config FROM app.application_action WHERE app_id = $1 ORDER BY name',
        [appId]
      );
      const uebersicht = await aktionsUebersicht(appId);
      return JSON.stringify(
        res.rows.map((a) => {
          const cfg = (a['config'] ?? {}) as { nodes?: Array<{ type?: string }> };
          const stepTypes = Array.isArray(cfg.nodes)
            ? cfg.nodes.map((n) => n.type).filter((t): t is string => !!t && t !== 'start')
            : [];
          const u = uebersicht.get(a['id'] as number);
          return {
            id: a['id'],
            name: a['name'],
            description: a['description'],
            webhook: a['webhook'],
            active: a['is_active'],
            stepTypes,
            ...(u?.params?.length ? { params: u.params } : { paramsUsed: u?.paramsUsed ?? [] }),
            ...(u ? { risk: u.risk } : {}),
          };
        })
      );
    },
  },
  {
    definition: {
      name: 'list_workflows',
      description:
        'List global, cross-app workflows (id, name, trigger type, subscribed events, and whether they touch this app via a targetAppId step or an app-filtered trigger). Workflows are global — pass appId only to compute the touchesThisApp flag.',
      input_schema: { type: 'object', properties: { appId: { type: 'number' } } },
    },
    handler: async (input, ctx) => {
      const appId = optAppId(input, ctx);
      const [wfRes, subRes] = await Promise.all([
        pool.query('SELECT id, name, trigger_type, config FROM app.workflow ORDER BY name'),
        pool.query(
          'SELECT workflow_id, event_pattern, filter_config FROM app.workflow_subscription'
        ),
      ]);
      const subsByWf = new Map<number, Array<{ pattern: string; appFilter: number | null }>>();
      for (const sub of subRes.rows) {
        const fc = (sub['filter_config'] ?? {}) as { appId?: number };
        const list = subsByWf.get(sub['workflow_id'] as number) ?? [];
        list.push({
          pattern: sub['event_pattern'] as string,
          appFilter: typeof fc.appId === 'number' ? fc.appId : null,
        });
        subsByWf.set(sub['workflow_id'] as number, list);
      }
      return JSON.stringify(
        wfRes.rows.map((w) => {
          const cfg = (w['config'] ?? {}) as { nodes?: Array<{ targetAppId?: number }> };
          const subs = subsByWf.get(w['id'] as number) ?? [];
          const touchesThisApp =
            appId != null &&
            ((Array.isArray(cfg.nodes) && cfg.nodes.some((n) => n.targetAppId === appId)) ||
              subs.some((s) => s.appFilter === appId));
          return {
            id: w['id'],
            name: w['name'],
            trigger: w['trigger_type'],
            events: subs.map((s) => s.pattern),
            touchesThisApp,
          };
        })
      );
    },
  },
  // ── Reading what update_* presupposes (ADR 0244, gap L10) ─────────────────────
  // update_action/update_workflow replace the whole graph — but no tool showed it:
  // list_actions names only step types, list_workflows not even that, and the way out via
  // query_database ends with per-app roles at their own schema (app.workflow lies outside).
  {
    definition: {
      name: 'list_saved_queries',
      description:
        "List the app's saved queries (named views in the app's database schema) with their description AND SQL. A saved query encodes an agreed calculation (e.g. revenue without cancellations) — when one matches a data question, SELECT from it by name in query_database instead of re-deriving the logic.",
      input_schema: { type: 'object', properties: { appId: { type: 'number' } } },
    },
    handler: async (input, ctx) => {
      const appId = reqAppId(input, ctx);
      return JSON.stringify(await gespeicherteAbfragen(appId, true));
    },
  },
  {
    definition: {
      name: 'get_action',
      description:
        'Read ONE server action in full: name, description, active flag and its complete step graph (config with nodes and edges). Read it before update_action — update_action replaces the graph.',
      input_schema: {
        type: 'object',
        properties: { appId: { type: 'number' }, actionId: { type: 'number' } },
        required: ['actionId'],
      },
    },
    handler: async (input, ctx) => {
      const appId = reqAppId(input, ctx);
      const actionId = Number(input['actionId']);
      if (!Number.isInteger(actionId))
        throw new AppError(400, 'BAD_REQUEST', 'actionId is required');
      const res = await pool.query(
        'SELECT id, name, description, is_active, config FROM app.application_action WHERE id = $1 AND app_id = $2',
        [actionId, appId]
      );
      const a = res.rows[0] as Record<string, unknown> | undefined;
      if (!a) throw new AppError(404, 'NOT_FOUND', `Action ${actionId} not found in this app`);
      return JSON.stringify({
        id: a['id'],
        name: a['name'],
        description: a['description'],
        active: a['is_active'],
        config: a['config'],
      });
    },
  },
  {
    definition: {
      name: 'get_workflow',
      description:
        'Read ONE global workflow in full: name, description, trigger type, subscribed events and its complete step graph (config). Read it before update_workflow — update_workflow replaces the graph.',
      input_schema: {
        type: 'object',
        properties: { workflowId: { type: 'number' } },
        required: ['workflowId'],
      },
    },
    handler: async (input) => {
      const workflowId = Number(input['workflowId']);
      if (!Number.isInteger(workflowId))
        throw new AppError(400, 'BAD_REQUEST', 'workflowId is required');
      const [wfRes, subRes] = await Promise.all([
        pool.query(
          'SELECT id, name, description, trigger_type, config FROM app.workflow WHERE id = $1',
          [workflowId]
        ),
        pool.query('SELECT event_pattern FROM app.workflow_subscription WHERE workflow_id = $1', [
          workflowId,
        ]),
      ]);
      const w = wfRes.rows[0] as Record<string, unknown> | undefined;
      if (!w) throw new AppError(404, 'NOT_FOUND', `Workflow ${workflowId} not found`);
      return JSON.stringify({
        id: w['id'],
        name: w['name'],
        description: w['description'],
        trigger: w['trigger_type'],
        events: subRes.rows.map((r) => r['event_pattern']),
        config: w['config'],
      });
    },
  },
  // ── Changing existing things (validated, audit-logged edit tools) ─────────────
  // So that the agent can not only extend an app but also REBUILD it. Like the create tools
  // these are no raw writes: app-scoped (no write access foreign to the app), parameterized, with
  // before/after audit. Config edits MERGE flat into the existing config (change one key
  // without supplying the whole config anew).
  {
    definition: {
      name: 'update_element',
      description:
        'Edit an EXISTING page element (found via list_page_elements / get_app_overview). `config` is MERGED into the current config: top-level keys shallow, and `options` key by key — send ONLY the options you change, every other option (rowActions, columns, …) stays and is listed back as `keptOptions`. A value replaces the old one whole (arrays are never mixed). Pass null to REMOVE a key, e.g. `{"options":{"fill":null}}`. `dataSource` REPLACES the data source when given (pass null to clear it). `refName` renames the element. Table `columns` replace the old list whole, BUT a column you resend without `formatter` keeps its current format (listed as `keptFormats`; `"formatter": null` removes it), and a column this call ADDS (a field not in the table before) gets its format from the data model like in add_element; existing columns are never reformatted. Validated, app-scoped, audit-logged.',
      input_schema: {
        type: 'object',
        properties: {
          appId: { type: 'number' },
          elementId: { type: 'number' },
          config: {
            type: 'object',
            description:
              'Partial config object, merged into the current config (`options` key by key; null removes a key).',
          },
          dataSource: { type: 'object', description: 'Replaces the data source (null clears it).' },
          refName: {
            type: 'string',
            description: 'Optional new ref name (must be unique on the page).',
          },
        },
        required: ['elementId'],
      },
    },
    handler: async (input, ctx) => {
      const appId = reqAppId(input, ctx);
      const elementId =
        typeof input['elementId'] === 'number' ? (input['elementId'] as number) : NaN;
      if (!Number.isInteger(elementId)) {
        throw new AppError(400, 'BAD_REQUEST', 'elementId (number) is required');
      }
      const cur = await pool.query<{
        config: Record<string, unknown>;
        data_source: Record<string, unknown> | null;
        ref_name: string | null;
        page_id: number;
        element_type: string;
      }>(
        'SELECT config, data_source, ref_name, page_id, element_type FROM app.application_page_element WHERE id = $1 AND app_id = $2',
        [elementId, appId]
      );
      const before = cur.rows[0];
      if (!before) throw new AppError(404, 'NOT_FOUND', 'Element not found in this app');

      const rohPatch = optObject(input, 'config');
      // Unambiguous errors the tool corrects itself (ADR 0500) — only in the patch, never in existing data.
      const grundlage = rohPatch
        ? await korrekturGrundlage(appId, before.element_type)
        : { appSlug: null, schema: [] };
      const eingabe = rohPatch ? eingabeRichtigstellen(rohPatch, grundlage.appSlug) : null;
      const patch = eingabe ? eingabe.config : rohPatch;
      // `options` key by key, otherwise every patch replaces all options (ADR 0404).
      const merged = patch ? mergeElementConfig(before.config, patch) : undefined;
      const zusammengefuehrt = merged ? merged.config : before.config;
      // Distinguish "omitted" (keep) from explicit null (clear) for the data source.
      const nextDataSource =
        'dataSource' in input ? optObject(input, 'dataSource') : before.data_source;
      // Check only what this call sets: an existing element with an old, invalid source should
      // stay editable — otherwise it could no longer be repaired.
      const nextDataSourceNorm =
        'dataSource' in input ? loeseNamensAliase(nextDataSource ?? undefined) : nextDataSource;
      if ('dataSource' in input) {
        assertValidDataSource(nextDataSourceNorm ?? undefined);
        await assertHttpConnectorExists(nextDataSourceNorm ?? undefined, appId);
        // Only what this call sets (as above): an operation as a source, reading only (ADR 0443).
        await assertOperationSourcesResolvable(
          quellenDerElemente([{ data_source: nextDataSourceNorm ?? null }]),
          appId
        );
      }
      // Free source via POST: only what this call newly sets or changes (second round N4).
      const postOffen = verlangeFreiePostBestaetigung(
        ctx,
        appId,
        'update_element',
        [nextDataSourceNorm, zusammengefuehrt],
        [before.data_source, before.config]
      );
      if (postOffen) return postOffen;
      // Also sources in the config (children, options): only what this patch sets — the existing data
      // stays editable (ADR 0443, acceptance K1).
      if (patch) {
        await assertOperationSourcesResolvable(
          quellenDerElemente([
            { element_type: before.element_type, ref_name: before.ref_name, config: patch },
          ]),
          appId
        );
      }
      // Table actions (BA19): only the lists this patch sets — they replace the old ones whole.
      await assertTabellenAktionen(before.element_type, patch, appId);
      // Check the **merged** config: a patch that sets `children` must be noticed even if
      // the rest comes from existing data.
      assertValidElementConfig(zusammengefuehrt as Record<string, unknown>);
      const nextRef =
        typeof input['refName'] === 'string' ? (input['refName'] as string) : before.ref_name;
      if (typeof input['refName'] === 'string') pruefeRefName(nextRef as string);
      // Format from the data model (ADR 0477) — only for columns that this call ADDS NEW.
      // An existing table gets no format added by an uninvolved update_element.
      const {
        config: mitFormaten,
        meldung: formatMeldung,
        behalten: keptFormats,
      } = await formateBeimBauen({
        appId,
        elementType: before.element_type,
        config: zusammengefuehrt as Record<string, unknown>,
        dataSource: nextDataSourceNorm,
        vorher: before.config?.['columns'] ?? [],
      });
      const vollstaendig = patch
        ? ergebnisVervollstaendigen(mitFormaten, grundlage.schema, patch)
        : { config: mitFormaten, adjusted: [] };
      const nextConfig = vollstaendig.config;
      const adjusted = [...(eingabe?.adjusted ?? []), ...vollstaendig.adjusted];

      try {
        await pool.query(
          `UPDATE app.application_page_element
              SET config = $1, data_source = $2, ref_name = $3, updated_at = now()
            WHERE id = $4 AND app_id = $5`,
          [
            JSON.stringify(nextConfig),
            nextDataSourceNorm ? JSON.stringify(nextDataSourceNorm) : null,
            nextRef,
            elementId,
            appId,
          ]
        );
      } catch (err) {
        if (isUniqueViolation(err)) {
          throw new AppError(409, 'CONFLICT', `ref name "${nextRef}" already exists on this page`);
        }
        throw err;
      }

      // ADR 0129, finding L11: whoever makes an element a **child of a container** wants to see it
      // there — not additionally on the page. But `add_element` puts every new element on the
      // layout, and nobody takes it off again: in runs 26–29 the detail card stood
      // there twice four times, once in the dialog and once open on the page. By hand this had to be
      // cleaned up every time. No model can avoid that — there is no tool for it.
      //
      // Hence here: an element that is just becoming a child leaves the page layout. Only
      // added children (not removed ones) and only the layouts of this page.
      const neueKinder = kinderDifferenz(before.config, nextConfig);
      if (neueKinder.length > 0) {
        await entferneAusLayout(before.page_id, neueKinder);
      }

      await audit({
        appId,
        username: ctx.username,
        runId: ctx.runId ?? null,
        action: 'update',
        objectType: 'application_page_element',
        objectId: elementId,
        before: { config: before.config, dataSource: before.data_source, refName: before.ref_name },
        after: { config: nextConfig, dataSource: nextDataSourceNorm, refName: nextRef },
        ...(neueKinder.length > 0
          ? { note: `taken off the layout: ${neueKinder.join(', ')}` }
          : {}),
      });

      // Ref renaming also updates page-local references (V4, ADR 0087) — the same pure
      // helpers as the editor follow-up (ADR 0059), the same boundary: only the own page.
      // App-wide hits (other pages, actions, workflows, reports) are named, never
      // silently rewritten — they lie outside the page save context.
      if (nextRef !== before.ref_name && before.ref_name) {
        const oldRef = before.ref_name;
        const [othersRes, rulesRes] = await Promise.all([
          pool.query<{ id: number; config: Record<string, unknown>; data_source: unknown }>(
            'SELECT id, config, data_source FROM app.application_page_element WHERE page_id = $1 AND id <> $2',
            [before.page_id, elementId]
          ),
          pool.query<{ id: number; rule: UiRule }>(
            'SELECT id, rule FROM app.application_page_ui_rule WHERE page_id = $1 ORDER BY sort_order',
            [before.page_id]
          ),
        ]);
        const { patches, count: tokenCount } = renameRefInElements(
          othersRes.rows,
          oldRef,
          nextRef ?? ''
        );
        const originalRules = rulesRes.rows.map((r) => r.rule);
        const { rules: rewrittenRules, count: ruleCount } = renameRefInRules(
          originalRules,
          oldRef,
          nextRef ?? ''
        );

        if (patches.length > 0 || ruleCount > 0) {
          const client = await pool.connect();
          try {
            await client.query('BEGIN');
            for (const patch of patches) {
              await client.query(
                `UPDATE app.application_page_element
                    SET config = COALESCE($1, config), data_source = COALESCE($2, data_source), updated_at = now()
                  WHERE id = $3`,
                [
                  patch.config !== undefined ? JSON.stringify(patch.config) : null,
                  patch.dataSource !== undefined ? JSON.stringify(patch.dataSource) : null,
                  patch.id,
                ]
              );
            }
            for (let i = 0; i < rewrittenRules.length; i++) {
              if (rewrittenRules[i] !== originalRules[i]) {
                await client.query(
                  'UPDATE app.application_page_ui_rule SET rule = $1 WHERE id = $2',
                  [JSON.stringify(rewrittenRules[i]), rulesRes.rows[i]!.id]
                );
              }
            }
            await client.query('COMMIT');
          } catch (err) {
            await client.query('ROLLBACK');
            throw err;
          } finally {
            client.release();
          }
          await audit({
            appId,
            username: ctx.username,
            runId: ctx.runId ?? null,
            action: 'update',
            objectType: 'application_page_element',
            objectId: elementId,
            after: {
              refRenamed: {
                from: oldRef,
                to: nextRef,
                elements: patches.length,
                ruleTokens: ruleCount,
              },
            },
          });
        }

        // After the page-local rewriting: what points to the OLD name lies outside.
        const usages = await findUsages(appId, 'element', oldRef);
        return JSON.stringify({
          updated: true,
          elementId,
          refRename: {
            from: oldRef,
            to: nextRef,
            rewrittenElements: patches.length,
            rewrittenTokens: tokenCount,
            rewrittenRuleTokens: ruleCount,
          },
          ...(adjusted.length > 0 ? { adjusted } : {}),
          ...(usages.length > 0
            ? {
                warning: `${usages.length} reference(s) to the OLD ref "${oldRef}" remain OUTSIDE this page (actions/workflows/reports or other pages) and were NOT rewritten — update them explicitly, then verify with check_app.`,
                usages,
              }
            : {}),
        });
      }
      // Only what this call sets — legacy issues in existing data are not its business.
      const warnings = await configWarnungen(before.element_type, patch ?? undefined);
      return JSON.stringify({
        updated: true,
        elementId,
        ...(merged && merged.kept.length > 0 ? { keptOptions: merged.kept } : {}),
        ...(formatMeldung ? { formatsFromDataModel: formatMeldung } : {}),
        ...(keptFormats ? { keptFormats } : {}),
        ...(adjusted.length > 0 ? { adjusted } : {}),
        ...(warnings.length > 0 ? { warnings } : {}),
      });
    },
  },
  {
    definition: {
      name: 'update_page',
      description:
        'Edit an EXISTING page: `title` (sets meta.title), `slug`, and/or `help` — the END-USER help text for this page (Markdown, shown at runtime as "Help for this page" in the header help menu). WRITE the help for every page you build: one short paragraph on what the page is for and how to use it (the user\'s language). An empty string removes the help. Validated, app-scoped, audit-logged.',
      input_schema: {
        type: 'object',
        properties: {
          appId: { type: 'number' },
          pageId: { type: 'number' },
          title: { type: 'string' },
          slug: { type: 'string' },
          help: {
            type: 'string',
            description: 'End-user page help (Markdown, max 20000 chars; "" removes it).',
          },
        },
        required: ['pageId'],
      },
    },
    handler: async (input, ctx) => {
      const appId = reqAppId(input, ctx);
      const pageId = typeof input['pageId'] === 'number' ? (input['pageId'] as number) : NaN;
      if (!Number.isInteger(pageId))
        throw new AppError(400, 'BAD_REQUEST', 'pageId (number) is required');
      const title = seitenText(input['title'], 'title');
      const slug = typeof input['slug'] === 'string' ? (input['slug'] as string).trim() : null;
      // The same boundary as pagemetaSchema (20 000 per language) — the agent gets no further gate.
      const help = seitenText(input['help'], 'help');
      if (title === null && slug === null && help === null) {
        throw new AppError(400, 'BAD_REQUEST', 'Provide title, slug and/or help to change');
      }

      const cur = await pool.query<{ slug: string; meta: Record<string, unknown> }>(
        'SELECT slug, meta FROM app.application_page WHERE id = $1 AND app_id = $2',
        [pageId, appId]
      );
      const before = cur.rows[0];
      if (!before) throw new AppError(404, 'PAGE_NOT_FOUND', 'Page not found in this app');

      const nextMeta: Record<string, unknown> = { ...before.meta };
      if (title !== null) nextMeta['title'] = title;
      if (help !== null) {
        // An empty string deletes the help — "help: ''" in the meta would show the "?" button pointlessly.
        if (typeof help === 'string' && help.trim() === '') delete nextMeta['help'];
        else nextMeta['help'] = help;
      }
      const nextSlug = slug !== null ? slug : before.slug;
      try {
        await pool.query(
          'UPDATE app.application_page SET meta = $1, slug = $2, updated_at = NOW() WHERE id = $3 AND app_id = $4',
          [JSON.stringify(nextMeta), nextSlug, pageId, appId]
        );
      } catch (err) {
        if (isUniqueViolation(err)) {
          throw new AppError(409, 'CONFLICT', `slug "${nextSlug}" already exists in this app`);
        }
        throw err;
      }

      await audit({
        appId,
        username: ctx.username,
        runId: ctx.runId ?? null,
        action: 'update',
        objectType: 'application_page',
        objectId: pageId,
        before: { slug: before.slug, title: before.meta['title'] ?? null },
        after: { slug: nextSlug, title: nextMeta['title'] ?? null },
      });
      return JSON.stringify({ updated: true, pageId, slug: nextSlug });
    },
  },
  {
    definition: {
      name: 'set_app_theme',
      description: `Set the app's look-and-feel (validated appearance: accent color for light AND dark, neutral ramp, light/dark default, font family, logo URL, plus density and the app-wide table style under "table") — give every app you build a theme instead of leaving the gray default. Prefer a curated preset over guessing hex values; a preset brings accent, accentDark and the neutral ramp with it. Pass preset as one of: ${THEME_PRESETS.map(
        (p) => `"${p.key}" (${p.hint})`
      ).join(
        ', '
      )}. Explicit fields override preset values; omitted fields keep their current value. "generation" is the app's look generation (1 = the look it was built with, ${OPTIK_GENERATION_AKTUELL} = current): new apps already start at ${OPTIK_GENERATION_AKTUELL}, so set it only when the user asks to switch an existing app to the current look or back. "stil" is the app's style (only effective from generation 2; omitted = "sachlich"): "sachlich" (default — borders, tight corners, for dense work applications) or "weich" (shadows instead of borders, round corners, tinted page background, slightly larger type — for customer-facing, calm interfaces). It is independent of the preset. For a NEW app choose it together with the preset (design.feinschliff #12); on an existing app change it only when the user asks. Validated write tool (audit-logged).`,
      input_schema: {
        type: 'object',
        properties: {
          appId: { type: 'number' },
          preset: {
            type: 'string',
            description: `Curated palette key: ${THEME_PRESETS.map((p) => p.key).join(' | ')}`,
          },
          accent: { type: 'string', description: 'Accent color as hex, e.g. "#2563eb".' },
          accentDark: {
            type: 'string',
            description:
              'Accent color for dark mode as hex. A colour that carries on white can fall below the contrast threshold on a dark surface — presets bring this value with them.',
          },
          neutral: {
            type: 'string',
            description:
              'Neutral ramp behind surfaces, text and borders: slate | gray | zinc | stone. This is what really changes how an app looks; the accent only sets marks.',
          },
          density: {
            type: 'string',
            description: 'Row height of dense components: compact | normal | comfortable.',
          },
          table: {
            type: 'object',
            description:
              'App-wide table style, inherited by every table (a single element may deviate): density, zebra (off|rows), grid (none|horizontal|both), header (plain|filled|strong), rowHover (off|subtle|clear), numberFont (proportional|tabular).',
          },
          colorScheme: {
            type: 'string',
            description:
              '"light", "dark" or "system" — the app\'s default color scheme suggestion.',
          },
          fontFamily: {
            type: 'string',
            description: 'Font family name(s), e.g. "Inter, sans-serif".',
          },
          logoUrl: { type: 'string', description: 'Logo URL (http(s) or data:image).' },
          generation: {
            type: 'number',
            description: `Look generation: ${OPTIK_GENERATIONEN.map((g) => g.nummer).join(' | ')}. Omit it to keep the current one.`,
          },
          stil: {
            type: 'string',
            description: `Style: ${STILE.join(' | ')} (generation 2 and up). Omit it to keep the current one.`,
          },
        },
      },
    },
    handler: async (input, ctx) => {
      const appId = reqAppId(input, ctx);
      const cur = await pool.query<{ meta: Record<string, unknown> }>(
        'SELECT meta FROM app.application WHERE id = $1',
        [appId]
      );
      const meta = cur.rows[0]?.meta;
      if (!meta) throw new AppError(404, 'NOT_FOUND', 'App not found');
      const currentTheme =
        meta['theme'] && typeof meta['theme'] === 'object' && !Array.isArray(meta['theme'])
          ? (meta['theme'] as Record<string, unknown>)
          : {};

      const presetKey = typeof input['preset'] === 'string' ? (input['preset'] as string) : null;
      const preset = presetKey ? findThemePreset(presetKey) : undefined;
      if (presetKey && !preset) {
        throw new AppError(
          400,
          'BAD_REQUEST',
          `Unknown preset "${presetKey}" — use one of: ${THEME_PRESETS.map((p) => p.key).join(', ')}`
        );
      }
      const patch: Record<string, unknown> = {};
      if (preset) {
        // Since ADR 0091 a preset also carries the neutral series — it determines surfaces, text and
        // borders and is the part that makes an app really look different. The key
        // itself is saved along so that "back to the preset" has a meaning later.
        patch['preset'] = preset.key;
        patch['accent'] = preset.accent;
        patch['accentDark'] = preset.accentDark;
        patch['neutral'] = preset.neutral;
        patch['colorScheme'] = preset.colorScheme;
      }
      for (const key of [
        'accent',
        'accentDark',
        'colorScheme',
        'fontFamily',
        'logoUrl',
        'neutral',
        'density',
      ] as const) {
        const v = input[key];
        if (typeof v === 'string' && v.trim()) patch[key] = v.trim();
      }
      // `table` is the only nested field — it is **merged**, not replaced: a
      // call that only turns on the zebra should not take density and header row along.
      if (input['table'] && typeof input['table'] === 'object' && !Array.isArray(input['table'])) {
        patch['table'] = {
          ...((currentTheme['table'] as Record<string, unknown>) ?? {}),
          ...(input['table'] as Record<string, unknown>),
        };
      }
      // The look generation (ADR 0474) is set only by an explicit value, and only a known one —
      // a number that this version does not know would have no meaning. If it is missing in the call, the
      // saved one stays through the merge below; it is never deleted here.
      if (input['generation'] !== undefined) {
        const g = input['generation'];
        if (typeof g !== 'number' || !OPTIK_GENERATIONEN.some((e) => e.nummer === g)) {
          throw new AppError(
            400,
            'BAD_REQUEST',
            `generation must be one of ${OPTIK_GENERATIONEN.map((e) => e.nummer).join(', ')}`
          );
        }
        patch['generation'] = g;
      }
      // The style (ADR 0488) — only a known value, otherwise 400; if missing, the saved one stays.
      // Independent of the preset: a preset never silently switches the style.
      if (input['stil'] !== undefined) {
        const st = input['stil'];
        if (typeof st !== 'string' || !(STILE as readonly string[]).includes(st)) {
          throw new AppError(400, 'BAD_REQUEST', `stil must be one of ${STILE.join(', ')}`);
        }
        patch['stil'] = st;
      }
      if (Object.keys(patch).length === 0) {
        throw new AppError(400, 'BAD_REQUEST', 'Provide a preset or at least one theme field');
      }

      // Shallow-merge into the existing theme, then validate the RESULT — only schema-clean
      // values ever reach meta.theme (the AppShell turns them into scoped CSS vars, ADR 0007).
      const parsed = appThemeSchema.safeParse({ ...currentTheme, ...patch });
      if (!parsed.success) {
        const detail = parsed.error.issues
          .map((i) => `${i.path.join('.')}: ${i.message}`)
          .join('; ');
        throw new AppError(400, 'VALIDATION_ERROR', `Invalid theme: ${detail}`);
      }

      const nextMeta = { ...meta, theme: parsed.data };
      await pool.query('UPDATE app.application SET meta = $1 WHERE id = $2', [
        JSON.stringify(nextMeta),
        appId,
      ]);
      await audit({
        appId,
        username: ctx.username,
        runId: ctx.runId ?? null,
        action: 'update',
        objectType: 'application',
        objectId: appId,
        before: { theme: currentTheme },
        after: { theme: parsed.data },
      });
      // A style in generation 1 is saved but has no effect (ADR 0488) — the result says so,
      // instead of silently changing nothing.
      const stilOhneWirkung =
        parsed.data.stil === 'weich' && optikGeneration(parsed.data) < 2
          ? {
              note: 'stil "weich" is saved but has no effect until the app uses look generation 2 (set "generation": 2 only if the user wants the current look).',
            }
          : {};
      return JSON.stringify({ updated: true, theme: parsed.data, ...stilOhneWirkung });
    },
  },
  // ── Skill generator (agentic low code, stage A AL2 / ADR 0032) ────────────────
  // The builder agent becomes a skill generator: it proposes **declarative** skill manifests and
  // saves them as a draft. There is deliberately **no** activation tool — applying the
  // artifacts is always an explicit human step (governance). Both tools run via the
  // same parseSkillManifest validator as the manual path. It rejects only **unknown** seams
  // — the registered code seams (transform-fn, remote-step, build-time-plugin) it accepts;
  // that the generator avoids them is told to it by the system prompt (ADR 0172).
  {
    definition: {
      name: 'list_skill_seams',
      description:
        'List the seam types a skill manifest may use in provides[]. Declarative: element-type, action-step-macro — use only these. The others (transform-fn, remote-step, build-time-plugin) carry code that runs outside this process and are left to an administrator.',
      input_schema: { type: 'object', properties: {} },
    },
    handler: async () => JSON.stringify(listSkillSeams()),
  },
  {
    definition: {
      name: 'validate_skill_manifest',
      description:
        'Dry-run validate a skill manifest (meta/provides/requires) without saving. Returns a preview of the artifacts that would be created, or the validation error. Use before save_skill_draft.',
      input_schema: {
        type: 'object',
        properties: {
          manifest: {
            type: 'object',
            description:
              'A skill manifest: { meta: { key, version, name, description? }, provides: [{ seam, content }], requires?: [] }',
          },
        },
        required: ['manifest'],
      },
    },
    handler: async (input) => {
      try {
        const parsed = parseSkillManifest(input['manifest']);
        return JSON.stringify({
          valid: true,
          meta: parsed.manifest.meta,
          provides: parsed.provides.map((p) => ({
            seam: p.seam,
            key: (p.content as { typeKey?: string }).typeKey ?? null,
          })),
          requires: parsed.manifest.requires,
        });
      } catch (err) {
        return JSON.stringify({
          valid: false,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    },
  },
  {
    definition: {
      name: 'save_skill_draft',
      description:
        'Persist a validated skill manifest as a DRAFT (source=agent). It is NOT activated — an administrator must explicitly activate it later. Returns the new skill id and key.',
      input_schema: {
        type: 'object',
        properties: {
          manifest: {
            type: 'object',
            description: 'The same manifest shape as validate_skill_manifest.',
          },
        },
        required: ['manifest'],
      },
    },
    handler: async (input, ctx) => {
      // The agent is admin-operated (the route is admin-only); it may only save a DRAFT.
      const skill = await installSkill(
        {
          manifest: parseSkillManifest(input['manifest']).manifest,
          source: 'agent',
          activate: false,
        },
        { username: ctx.username, isAdmin: true }
      );
      return JSON.stringify({
        savedAsDraft: true,
        skillId: skill.id,
        key: skill.key,
        note: 'Draft only — an administrator must activate it to apply the artifacts.',
      });
    },
  },
  {
    definition: {
      name: 'create_solver_model',
      description:
        'Create an optimisation model (structure only: parameters, variables, constraints, objective). ' +
        'It is stored INACTIVE and a human must activate it in Building blocks → Optimization models (German UI: Bausteine → Optimierungsmodelle) before any ' +
        'solve step can use it — a model decides WHAT is computed, which is a bigger step than building a ' +
        'page. Use get_config_help / describe_problem to learn the shape first. Declare parameters for ' +
        'everything that varies per run (rows and scalars); never hard-code values into constraints. ' +
        'Constraint forms: sum_at_most/sum_at_least/sum_equals (terms + groupBy + limit) and ' +
        'exactly_one/at_most_one/at_least_one (variable + groupBy). A limit may be a number, a numeric ' +
        'parameter, or a COLUMN of the grouping row set ("each machine has its own capacity"). ' +
        'Validated write tool (audit-logged); a structure with dangling references is rejected with the ' +
        'exact path, so you can correct it.',
      input_schema: {
        type: 'object',
        properties: {
          appId: { type: 'number' },
          name: { type: 'string', description: 'snake_case technical name; immutable afterwards.' },
          label: { type: 'string' },
          description: { type: 'string' },
          structure: {
            type: 'object',
            description:
              '{ parameters: [...], variables: [...], constraints: [...], objective: {...} }',
          },
          engineDefault: {
            type: 'string',
            description:
              'greedy | assignment | local_search (in-process) · milp | cp_sat (service).',
          },
        },
        required: ['name', 'label', 'structure'],
      },
    },
    handler: async (input, ctx) => {
      const appId = reqAppId(input, ctx);
      const parsed = createSolverModelSchema.safeParse({
        name: input['name'],
        label: input['label'],
        ...(typeof input['description'] === 'string' ? { description: input['description'] } : {}),
        structure: input['structure'],
        ...(typeof input['engineDefault'] === 'string'
          ? { engineDefault: input['engineDefault'] }
          : {}),
        // **Always inactive.** A model determines WHAT is computed — more than a page that
        // only displays. A human switches it live after reading the restrictions.
        isActive: false,
      });
      if (!parsed.success) {
        throw new AppError(400, 'VALIDATION_ERROR', 'invalid solver model', {
          issues: parsed.error.issues,
        });
      }

      const saved = await upsertSolverModel(appId, parsed.data, ctx.username);
      await audit({
        appId,
        username: ctx.username,
        runId: ctx.runId ?? null,
        action: 'create',
        objectType: 'solver_model',
        objectId: `${appId}/${saved.name}`,
        after: { structureHash: saved.structure_hash, isActive: saved.is_active },
      });

      return JSON.stringify({
        model: saved.name,
        structureHash: saved.structure_hash,
        isActive: saved.is_active,
        note: 'stored INACTIVE — a human must activate it in Building blocks → Optimization models (German UI: Bausteine → Optimierungsmodelle)',
      });
    },
  },
  {
    definition: {
      name: 'describe_problem',
      description:
        'Describe a stored optimisation model so an LLM can fill its VALUES. Returns the generated prompt ' +
        '(ready to paste into an ai_generate step), the JSON schema of the expected object, and an example. ' +
        "Without `model`, lists the app's models. Use this BEFORE wiring an ai_generate → solve chain: the " +
        'prompt is generated from the stored structure, so it can never drift from it. The model itself ' +
        '(variables, constraints, objective) is built by an admin in Building blocks → Optimization models (German UI: Bausteine → Optimierungsmodelle) — an ' +
        'LLM fills parameters, it does not write constraints.',
      input_schema: {
        type: 'object',
        properties: {
          model: { type: 'string', description: 'Name of the stored model; omit to list them.' },
        },
      },
    },
    handler: async (input, ctx) => {
      const appId = reqAppId(input, ctx);
      const name = typeof input['model'] === 'string' ? input['model'] : '';
      if (!name) {
        const list = await pool.query(
          `SELECT name, label, description, engine_default, is_active
             FROM app.application_solver_model WHERE app_id = $1 ORDER BY label`,
          [appId]
        );
        return JSON.stringify(list.rows);
      }
      const model = await getSolverModel(appId, name);
      if (!model) throw new AppError(404, 'NOT_FOUND', `solver model '${name}' not found`);
      if (!model.is_active) {
        // An inactive model is deliberately blocked; describing it would mean building a chain
        // that fails deterministically on the first run.
        throw new AppError(400, 'VALIDATION_ERROR', `solver model '${name}' is inactive`);
      }
      const prompt = buildSolverPrompt(model.structure);
      return JSON.stringify({
        model: model.name,
        label: model.label,
        engineDefault: model.engine_default,
        prompt: prompt.text,
        schema: prompt.schema,
        example: prompt.example,
      });
    },
  },
  {
    definition: {
      name: 'list_app_templates',
      description:
        'List the reusable app templates in the library (id, name, description, category). Suggest a fitting template to scaffold a new app from when the user describes what they want to build.',
      input_schema: {
        type: 'object',
        properties: { category: { type: 'string', description: 'Optional category filter.' } },
      },
    },
    handler: async (input) => {
      const category = typeof input['category'] === 'string' ? input['category'] : null;
      // app_template is a flat (global) table in schema `app` (ADR 0207: until migration 167 it lay in `public`).
      const res = category
        ? await pool.query(
            'SELECT id, name, description, category FROM app.app_template WHERE category = $1 ORDER BY name',
            [category]
          )
        : await pool.query(
            'SELECT id, name, description, category FROM app.app_template ORDER BY category, name'
          );
      return JSON.stringify(res.rows);
    },
  },
  {
    definition: {
      name: 'suggest_ai_replacements',
      description:
        'For a given action (by id), suggest where an existing ai_* step could replace a manual step (e.g. condition→ai_condition, transform→ai_classify). Read-only advice — the user decides whether to apply it.',
      input_schema: {
        type: 'object',
        properties: { actionId: { type: 'number' } },
        required: ['actionId'],
      },
    },
    handler: async (input, ctx) => {
      const actionId = typeof input['actionId'] === 'number' ? (input['actionId'] as number) : NaN;
      if (!Number.isInteger(actionId)) {
        throw new AppError(400, 'BAD_REQUEST', 'actionId (number) is required');
      }
      // Scope to the agent's app when known — never advise across app boundaries.
      const res = await pool.query(
        'SELECT config FROM app.application_action WHERE id = $1 AND ($2::int IS NULL OR app_id = $2)',
        [actionId, ctx.appId]
      );
      if (res.rows.length === 0) throw new AppError(404, 'ACTION_NOT_FOUND', 'Action not found');
      const config = (res.rows[0] as Record<string, unknown>)['config'];
      return JSON.stringify(suggestAiStepReplacements(stepsFromGraphConfig(config)));
    },
  },
  {
    // Third-party data: warnings name schema names, test path and base address from a foreign API description (ADR 0444, correction M2).
    untrustedOutput: true,
    definition: {
      name: 'scaffold_http_connector',
      description:
        'Scaffold a reusable HTTP (REST) connector for the app from a JSON OpenAPI spec (openapi) OR from explicit fields (baseUrl, auth, defaultHeaders, test). The connector is created as an INACTIVE draft (invisible to data sources and steps until active) — add the referenced secrets, then activate it with set_http_connector_active (the human confirms) or let the human use the Activate button under Connections → REST API (German UI: Aktivieren, Verbindungen → REST-API). Never put real secret values here: auth *Ref fields must be ${secret:db:<key>} placeholders. Auth kinds: none | bearer{tokenRef} | header{name,valueRef} | query{name,valueRef} | basic{userRef,passwordRef} | oauth2_client{tokenUrl, clientIdRef, clientSecretRef (must be a ${secret:db:<key>} ref), scope? (space-separated), tokenParams? (non-secret extra form fields such as audience/resource), clientAuth? client_secret_post (default) | client_secret_basic} — OAuth2 client credentials: the server fetches, caches and renews the access token itself; an OpenAPI oauth2 scheme with flows.clientCredentials scaffolds it. | oauth2_user{authorizeUrl, tokenUrl, clientIdRef (plain or ${app.…}, never a secret — it is shown in the browser), clientSecretRef? (${secret:db:<key>}; omit for a public client), scope?, authorizeParams?, tokenParams?, revocationUrl?, clientAuth?} — OAuth2 authorization code with a connected account (ADR 0442): you can declare it, but you can NEVER connect it — a human admin clicks Connect under Verbindungen → REST-API and signs in at the provider in the browser; until then every call fails with not_connected.',
      input_schema: {
        type: 'object',
        properties: {
          appId: { type: 'number' },
          name: { type: 'string', description: 'Connector display name (unique per app).' },
          openapi: { type: 'string', description: 'OpenAPI 3 spec as a JSON string (optional).' },
          indexId: {
            type: 'string',
            description:
              'Instead of openapi: the indexId of search_api_description — the server derives the draft from the description it holds.',
          },
          baseUrl: { type: 'string' },
          auth: {
            type: 'object',
            description: 'Auth declaration { kind, … } with ${secret:…} refs.',
          },
          defaultHeaders: { type: 'object' },
          test: {
            type: 'object',
            description: '{ path?, method?, expectStatus? } self-test request.',
          },
          activate: {
            type: 'boolean',
            description:
              "true = also request the human's confirmation to activate it right away: the server appends the confirmation request (with a code) to your reply. When the user answers with the code, call set_http_connector_active { connectorId, active: true } in the next run.",
          },
        },
        required: ['name'],
      },
    },
    handler: async (input, ctx) => {
      const appId = reqAppId(input, ctx);
      const name = typeof input['name'] === 'string' ? input['name'].trim() : '';
      if (!name) throw new AppError(400, 'BAD_REQUEST', 'name (string) is required');

      const warnings: string[] = [];
      let base: Record<string, unknown> = {};
      const openapi = input['openapi'];
      const indexId = typeof input['indexId'] === 'string' ? input['indexId'] : '';
      if (indexId) {
        const { scaffold } = indexKopf(indexId, ctx.username);
        base = scaffold.config as unknown as Record<string, unknown>;
        warnings.push(...scaffold.warnings);
      } else if (openapi !== undefined && openapi !== '') {
        let spec: unknown = openapi;
        if (typeof openapi === 'string') {
          try {
            spec = JSON.parse(openapi);
          } catch {
            throw new AppError(400, 'BAD_REQUEST', 'openapi must be a valid JSON string');
          }
        }
        const scaffolded = descriptorFromOpenApi(spec);
        base = scaffolded.config as unknown as Record<string, unknown>;
        warnings.push(...scaffolded.warnings);
      }

      // Explicit fields override the OpenAPI-derived base.
      const candidate: Record<string, unknown> = { ...base };
      if (typeof input['baseUrl'] === 'string') {
        // An own base (front server: …/jira/rest/api/3): the description's test path
        // applies against its server and is laid onto the new base (second round N5).
        const test = base['test'] as { path?: unknown } | undefined;
        if (typeof test?.path === 'string' && typeof base['baseUrl'] === 'string') {
          const r = pfadAnBasis(test.path, base['baseUrl'], input['baseUrl']);
          if (r.passtNicht)
            warnings.push(
              `Test path "${test.path}" may not fit the base ${input['baseUrl']} — please check.`
            );
          else candidate['test'] = { ...test, path: r.pfad };
        }
        candidate['baseUrl'] = input['baseUrl'];
      }
      const auth = optObject(input, 'auth');
      if (auth) candidate['auth'] = auth;
      if (candidate['auth'] === undefined) candidate['auth'] = { kind: 'none' };
      const defaultHeaders = optObject(input, 'defaultHeaders');
      if (defaultHeaders) candidate['defaultHeaders'] = defaultHeaders;
      const test = optObject(input, 'test');
      if (test) candidate['test'] = test;

      const parsed = httpConnectorConfigSchema.safeParse(candidate);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        throw new AppError(
          400,
          'BAD_REQUEST',
          `Invalid connector descriptor: ${issue ? `${issue.path.join('.')} ${issue.message}` : 'validation failed'}`
        );
      }

      try {
        // Draft = inactive: a human reviews it, adds the referenced secrets, then activates — in the
        // administration or via set_http_connector_active with their consent (ADR 0353).
        const res = await pool.query(
          `INSERT INTO app.application_http_connector (app_id, name, config, is_active, created_by)
           VALUES ($1, $2, $3, false, $4) RETURNING id`,
          [appId, name, JSON.stringify(parsed.data), ctx.username]
        );
        const id = (res.rows[0] as Record<string, unknown>)['id'] as number;
        await audit({
          appId,
          username: ctx.username,
          runId: ctx.runId ?? null,
          action: 'create',
          objectType: 'application_http_connector',
          objectId: id,
          after: { name, scaffolded: true },
        });
        // ADR 0374: request the activation right along — the second tool call that the
        // model had to think of dropped out in the CDs test, and it announced a code anyway.
        if (input['activate'] === true) {
          const neu = await pool.query<{ config: unknown; secret_ref: string | null }>(
            'SELECT config, secret_ref FROM app.application_http_connector WHERE id = $1',
            [id]
          );
          const anfrage = await aktivierungAnfordern(ctx, appId, {
            id,
            name,
            config: neu.rows[0]?.config,
            secret_ref: neu.rows[0]?.secret_ref ?? null,
          });
          return JSON.stringify({
            id,
            name,
            isActive: false,
            warnings: [...warnings, ...anfrage.warnings],
            activationRequested: anfrage.offen !== null,
            note: 'Inactive draft created and activation requested: the server has appended a confirmation request with a code to your reply. Tell the user to answer with that code; then call set_http_connector_active { connectorId, active: true } in the next run.',
          });
        }
        return JSON.stringify({
          id,
          name,
          isActive: false,
          warnings,
          note: 'Inactive draft created. Add the referenced ${secret:db:…} secrets, then activate it with set_http_connector_active (the human confirms) or the Activate button under Connections → REST API (German UI: Aktivieren, Verbindungen → REST-API). To change it later, use update_http_connector — do not scaffold a second one.',
        });
      } catch (err) {
        if (isUniqueViolation(err)) {
          throw new AppError(409, 'CONFLICT', `An HTTP connector named "${name}" already exists`);
        }
        throw err;
      }
    },
  },
  {
    definition: {
      name: 'set_http_connector_active',
      description:
        "Activate or deactivate one of THIS app's HTTP (REST) connectors — e.g. the inactive draft scaffold_http_connector created. Only active connectors can be used by data sources and http_request steps. Deactivating takes effect at once. Activating needs the HUMAN's confirmation: the first call activates nothing — the server appends a confirmation request with a code to your reply (naming base URL, auth, referenced secrets and any still missing); only when the user's NEXT message quotes that code does calling this tool again with the same input activate it. You cannot confirm on the user's behalf. Instance-wide connectors are not changed here. Audit-logged.",
      input_schema: {
        type: 'object',
        properties: {
          appId: { type: 'number' },
          connectorId: {
            type: 'number',
            description: 'id from get_app_overview / scaffold_http_connector.',
          },
          active: { type: 'boolean' },
        },
        required: ['connectorId', 'active'],
      },
    },
    handler: async (input, ctx) => {
      const appId = reqAppId(input, ctx);
      const connectorId =
        typeof input['connectorId'] === 'number' ? (input['connectorId'] as number) : NaN;
      if (!Number.isInteger(connectorId)) {
        throw new AppError(400, 'BAD_REQUEST', 'connectorId (number) is required');
      }
      const active = input['active'];
      if (typeof active !== 'boolean') {
        throw new AppError(400, 'BAD_REQUEST', 'active (boolean) is required');
      }
      // Only the app's own: an instance-wide connector applies to all apps, the instance
      // administration switches it — not a run that is bound to an app.
      const cur = await pool.query<{
        name: string;
        config: unknown;
        secret_ref: string | null;
        is_active: boolean;
      }>(
        'SELECT name, config, secret_ref, is_active FROM app.application_http_connector WHERE id = $1 AND app_id = $2',
        [connectorId, appId]
      );
      const row = cur.rows[0];
      if (!row) {
        throw new AppError(
          404,
          'NOT_FOUND',
          'HTTP connector not found in this app (instance-wide connectors are switched by an admin in the instance settings)'
        );
      }
      if (row.is_active === active) {
        return JSON.stringify({
          id: connectorId,
          name: row.name,
          isActive: active,
          unchanged: true,
        });
      }

      let warnings: string[] = [];
      if (active) {
        const anfrage = await aktivierungAnfordern(ctx, appId, { id: connectorId, ...row });
        if (anfrage.offen) return anfrage.offen;
        warnings = anfrage.warnings;
      }

      await pool.query(
        'UPDATE app.application_http_connector SET is_active = $1, updated_at = NOW() WHERE id = $2 AND app_id = $3',
        [active, connectorId, appId]
      );
      await audit({
        appId,
        username: ctx.username,
        runId: ctx.runId ?? null,
        action: active ? 'activate' : 'deactivate',
        objectType: 'application_http_connector',
        objectId: connectorId,
        before: { isActive: row.is_active },
        after: { name: row.name, isActive: active },
      });
      return JSON.stringify({
        id: connectorId,
        name: row.name,
        isActive: active,
        ...(warnings.length > 0 ? { warnings } : {}),
      });
    },
  },
  {
    definition: {
      name: 'update_http_connector',
      description:
        "Change one of THIS app's existing HTTP (REST) connectors — instead of scaffolding a second one. Fields given are merged into the current descriptor: name, baseUrl, auth, defaultHeaders (REPLACES the whole header object — pass all headers you want to keep), test. An INACTIVE draft changes at once. An ACTIVE connector changes name and test at once; any other change (address, auth, headers) needs the confirmation of the HUMAN: the first call changes nothing — the server appends a confirmation request with a code to your reply; when the user's NEXT message quotes it, call this tool again with the SAME input. allowPrivateHosts is not changed here (admin only). Audit-logged.",
      input_schema: {
        type: 'object',
        properties: {
          appId: { type: 'number' },
          connectorId: { type: 'number', description: 'id from get_app_overview.' },
          name: { type: 'string' },
          baseUrl: { type: 'string' },
          auth: {
            type: 'object',
            description:
              'Auth declaration { kind, … } with ${secret:…} refs — never real values. Kinds as in scaffold_http_connector, incl. oauth2_client { tokenUrl, clientIdRef, clientSecretRef, scope?, tokenParams?, clientAuth? } and oauth2_user { authorizeUrl, tokenUrl, clientIdRef, clientSecretRef?, scope?, authorizeParams?, tokenParams?, revocationUrl?, clientAuth? } (a human connects the account; changing tokenUrl or clientIdRef of a connected connector makes it require reconnecting).',
          },
          defaultHeaders: {
            type: 'object',
            description:
              'Replaces ALL default headers, e.g. { "User-Agent": "App/1.0 (mail@example.org)" }.',
          },
          test: { type: 'object', description: '{ path?, method?, expectStatus? }' },
        },
        required: ['connectorId'],
      },
    },
    handler: async (input, ctx) => {
      const appId = reqAppId(input, ctx);
      const connectorId =
        typeof input['connectorId'] === 'number' ? (input['connectorId'] as number) : NaN;
      if (!Number.isInteger(connectorId)) {
        throw new AppError(400, 'BAD_REQUEST', 'connectorId (number) is required');
      }
      const cur = await pool.query<{
        name: string;
        config: unknown;
        secret_ref: string | null;
        is_active: boolean;
      }>(
        'SELECT name, config, secret_ref, is_active FROM app.application_http_connector WHERE id = $1 AND app_id = $2',
        [connectorId, appId]
      );
      const row = cur.rows[0];
      if (!row) {
        throw new AppError(
          404,
          'NOT_FOUND',
          'HTTP connector not found in this app (instance-wide connectors are changed by an admin in the instance settings)'
        );
      }

      const alt = (row.config ?? {}) as Record<string, unknown>;
      const kandidat: Record<string, unknown> = { ...alt };
      if (typeof input['baseUrl'] === 'string') kandidat['baseUrl'] = input['baseUrl'];
      const auth = optObject(input, 'auth');
      if (auth) kandidat['auth'] = auth;
      const defaultHeaders = optObject(input, 'defaultHeaders');
      if (defaultHeaders) kandidat['defaultHeaders'] = defaultHeaders;
      const test = optObject(input, 'test');
      if (test) kandidat['test'] = test;
      const name =
        typeof input['name'] === 'string' && input['name'].trim() ? input['name'].trim() : row.name;

      const parsed = httpConnectorConfigSchema.safeParse(kandidat);
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        throw new AppError(
          400,
          'BAD_REQUEST',
          `Invalid connector descriptor: ${issue ? `${issue.path.join('.')} ${issue.message}` : 'validation failed'}`
        );
      }
      const neu = parsed.data as Record<string, unknown>;
      const altNorm = httpConnectorConfigSchema.safeParse(alt);
      const ohneTest = (c: Record<string, unknown>) => kanonisch({ ...c, test: undefined });
      const vorher = altNorm.success ? (altNorm.data as Record<string, unknown>) : alt;
      // What a request carries out (address, login, header lines) — the self-test does not.
      const netzGeaendert = ohneTest(vorher) !== ohneTest(neu);
      if (!netzGeaendert && kanonisch(vorher) === kanonisch(neu) && name === row.name) {
        return JSON.stringify({ id: connectorId, name, isActive: row.is_active, unchanged: true });
      }

      let warnings: string[] = [];
      // Connected account (ADR 0442, N6): if the login type moves away from `oauth2_user`, the
      // connection ends (with revocation) — the follow-up question announces that, even for an inactive connector.
      const kontoEndet =
        (neu['auth'] as { kind?: unknown } | undefined)?.kind !== 'oauth2_user' &&
        (await hatVerbindung(connectorId));
      const kontoSatz = text(anfrageSprache(ctx), 'bau.kontoEndet');
      if (kontoEndet && !(row.is_active && netzGeaendert)) {
        const offen = verlangeBestaetigung(ctx, {
          werkzeug: 'update_http_connector',
          appId,
          ziel: `${connectorId}\n${name}\n${kanonisch(neu)}`,
          wort: 'ÄNDERN',
          beschreibung: `${name}: ${kontoSatz}`,
        });
        if (offen) return offen;
      }
      if (row.is_active && netzGeaendert) {
        // ADR 0374: do not slip another address or another secret under an approved connector —
        // the change needs the same consent as switching it live.
        const [eigene, globale] = await Promise.all([listSecrets(appId), listSecrets(null)]);
        const befund = aktivierungsBefund(
          { id: connectorId, name, config: neu, secret_ref: row.secret_ref },
          new Set(eigene.map((s) => s.key)),
          new Set(globale.map((s) => s.key)),
          'ändern'
        );
        const offen = verlangeBestaetigung(ctx, {
          werkzeug: 'update_http_connector',
          appId,
          ziel: `${connectorId}\n${name}\n${kanonisch(neu)}`,
          wort: 'ÄNDERN',
          beschreibung: kontoEndet ? `${befund.beschreibung} ${kontoSatz}` : befund.beschreibung,
        });
        if (offen) return offen;
        warnings = befund.warnings;
      }

      try {
        await pool.query(
          'UPDATE app.application_http_connector SET name = $1, config = $2, updated_at = NOW() WHERE id = $3 AND app_id = $4',
          [name, JSON.stringify(neu), connectorId, appId]
        );
      } catch (err) {
        if (isUniqueViolation(err)) {
          throw new AppError(409, 'CONFLICT', `An HTTP connector named "${name}" already exists`);
        }
        throw err;
      }
      await audit({
        appId,
        username: ctx.username,
        runId: ctx.runId ?? null,
        action: 'update',
        objectType: 'application_http_connector',
        objectId: connectorId,
        before: { name: row.name, config: alt },
        after: { name, config: neu },
      });
      // Connected account (ADR 0442): login type away ⇒ connection ends; addresses changed ⇒ audit.
      await nachConnectorAenderung(connectorId, alt, ctx.username);
      return JSON.stringify({
        id: connectorId,
        name,
        isActive: row.is_active,
        updated: true,
        ...(warnings.length > 0 ? { warnings } : {}),
      });
    },
  },
  // ── Diagnostic read tools (ADR 0083) — pure envelopes over existing services/queries ──────────
  {
    untrustedOutput: true,
    definition: {
      name: 'list_runs',
      description:
        'List recent runs to diagnose failures. kind "action" lists runs of THIS app\'s actions; kind "workflow" lists global workflow runs (workflows are cross-app). Optional: status filter (pending|running|success|error|aborted|waiting), actionId/workflowId, limit (default 20, max 50). Returns per run: runId, name, status, error, startedBy, startedAt, durationMs. Drill into one run with get_run_detail. Read-only.',
      input_schema: {
        type: 'object',
        properties: {
          kind: { type: 'string', description: '"action" or "workflow"' },
          status: { type: 'string', description: 'Optional status filter, e.g. "error".' },
          actionId: { type: 'number', description: 'Optional: only runs of this action.' },
          workflowId: { type: 'number', description: 'Optional: only runs of this workflow.' },
          limit: { type: 'number', description: 'Max rows (default 20, max 50).' },
        },
        required: ['kind'],
      },
    },
    handler: async (input, ctx) => {
      const kind = String(input['kind'] ?? '');
      if (kind !== 'action' && kind !== 'workflow') {
        throw new AppError(400, 'BAD_REQUEST', 'kind must be "action" or "workflow"');
      }
      const status = typeof input['status'] === 'string' ? (input['status'] as string) : null;
      const objectId =
        typeof input[kind === 'action' ? 'actionId' : 'workflowId'] === 'number'
          ? (input[kind === 'action' ? 'actionId' : 'workflowId'] as number)
          : null;
      const limitRaw = typeof input['limit'] === 'number' ? (input['limit'] as number) : 20;
      const limit = Math.min(Math.max(Math.trunc(limitRaw), 1), 50);

      // Action runs are app-bound (app_id on the run row) — the tools stay app-scoped.
      // Workflows are global (ADR 0016: cross-app), their runs deliberately carry no app_id.
      const sql =
        kind === 'action'
          ? `SELECT r.id, act.name, r.status, r.error, r.started_by, r.started_at,
               EXTRACT(EPOCH FROM (r.finished_at - r.started_at)) * 1000 AS duration_ms
             FROM app.application_action_run r
             JOIN app.application_action act ON act.id = r.action_id
             WHERE ($1::int IS NULL OR r.app_id = $1)
               AND ($2::text IS NULL OR r.status = $2)
               AND ($3::int IS NULL OR r.action_id = $3)
             ORDER BY r.started_at DESC LIMIT $4`
          : `SELECT r.id, wf.name, r.status, r.error, r.started_by, r.started_at,
               EXTRACT(EPOCH FROM (r.finished_at - r.started_at)) * 1000 AS duration_ms
             FROM app.workflow_run r
             JOIN app.workflow wf ON wf.id = r.workflow_id
             WHERE ($1::int IS NULL OR TRUE)
               AND ($2::text IS NULL OR r.status = $2)
               AND ($3::int IS NULL OR r.workflow_id = $3)
             ORDER BY r.started_at DESC LIMIT $4`;
      const res = await pool.query(sql, [ctx.appId, status, objectId, limit]);
      return JSON.stringify(
        res.rows.map((r) => {
          const row = r as Record<string, unknown>;
          return {
            runId: row['id'],
            name: row['name'],
            status: row['status'],
            error: capJson(row['error'], 300),
            startedBy: row['started_by'],
            startedAt: row['started_at'],
            durationMs: row['duration_ms'] == null ? null : Number(row['duration_ms']),
          };
        })
      );
    },
  },
  {
    untrustedOutput: true,
    definition: {
      name: 'get_run_detail',
      description:
        "Load ONE action/workflow run with its per-step protocol: step type, node id, status, error and each step's output (what it actually did/produced). For workflows also varsDiff per step (variables new/changed/removed), vars (variables at the end or wait point; files appear as {$datei, filename, mimeType, size}) and changedRecords (records the run wrote, with before/after). Also requestId (the run's correlation id — every AI call of the run carries it; get_request_trace finds everything under it) and ki (AI calls of this run, costs per currency, anCore = how many went to Morfira Core, which lists them under the same id). THE tool to answer why a run failed. Get run ids from list_runs. Large values are truncated (marked with truncated:true or $gekuerzt). Read-only.",
      input_schema: {
        type: 'object',
        properties: {
          kind: { type: 'string', description: '"action" or "workflow"' },
          runId: { type: 'number' },
        },
        required: ['kind', 'runId'],
      },
    },
    handler: async (input, ctx) => {
      const kind = String(input['kind'] ?? '');
      if (kind !== 'action' && kind !== 'workflow') {
        throw new AppError(400, 'BAD_REQUEST', 'kind must be "action" or "workflow"');
      }
      const runId = typeof input['runId'] === 'number' ? (input['runId'] as number) : NaN;
      if (!Number.isInteger(runId)) {
        throw new AppError(400, 'BAD_REQUEST', 'runId (number) is required');
      }
      const detail = await getRunDetail(kind, runId, { isAdmin: true });
      // App scope as with all app objects: an action run of a foreign app is a 404,
      // not a quiet leak. Workflow runs are global (no app_id on the run row).
      if (!detail || (kind === 'action' && ctx.appId != null && detail.appId !== ctx.appId)) {
        throw new AppError(404, 'RUN_NOT_FOUND', 'Run not found');
      }
      // Final state, differences per step and changed records (ADR 0414) capped like the
      // outputs — they carry data, and the model's context is finite.
      return JSON.stringify({
        ...detail,
        steps: detail.steps.map((s) => ({
          ...s,
          output: capJson(s.output, 1500),
          ...(s.varsDiff !== undefined ? { varsDiff: capJson(s.varsDiff, 1500) } : {}),
        })),
        ...(detail.vars !== undefined ? { vars: capJson(detail.vars, 4000) } : {}),
        ...(detail.changedRecords !== undefined
          ? { changedRecords: capJson(detail.changedRecords, 4000) }
          : {}),
      });
    },
  },
  {
    definition: {
      name: 'find_usages',
      description:
        'Find where an object is referenced across the app BEFORE changing or removing it — searches element configs/data sources, actions, workflows, reports and UI rules. kind: variable | secret | collection | action | element | workflow; key is the name (collection name, element ref_name, variable key) or the id as a string for action/workflow. Text-based and advisory (a hit list, not a guarantee of completeness). Read-only.',
      input_schema: {
        type: 'object',
        properties: {
          kind: {
            type: 'string',
            description: 'variable | secret | collection | action | element | workflow',
          },
          key: { type: 'string', description: 'The referenced name/key/id to search for.' },
        },
        required: ['kind', 'key'],
      },
    },
    handler: async (input, ctx) => {
      const appId = reqAppId(input, ctx);
      const kind = String(input['kind'] ?? '');
      if (!USAGE_KINDS.includes(kind as UsageKind)) {
        throw new AppError(400, 'BAD_REQUEST', `kind must be one of ${USAGE_KINDS.join(', ')}`);
      }
      const key = String(input['key'] ?? '').trim();
      if (!key) throw new AppError(400, 'BAD_REQUEST', 'key must not be empty');
      return JSON.stringify(await findUsages(appId, kind as UsageKind, key));
    },
  },
  {
    definition: {
      name: 'search_help',
      description:
        'Full-text search across the curated platform help (all builder types: elements, action steps, workflow steps, report blocks). Use it when you do NOT know the exact type key — then drill in with get_config_help on a hit. Returns up to 15 matches with category, type key, title and a snippet. Read-only.',
      input_schema: {
        type: 'object',
        properties: {
          query: { type: 'string', description: 'Search terms (min. 2 characters).' },
        },
        required: ['query'],
      },
    },
    handler: async (input, ctx) => {
      const query = String(input['query'] ?? '').trim();
      if (query.length < 2) {
        throw new AppError(400, 'BAD_REQUEST', 'query must have at least 2 characters');
      }
      const rows = await searchHelpDocs(query, helpLanguage(await spracheVon(ctx.username)));
      // An empty `[]` made the assistant reformulate the same question five times (demo finding A3) —
      // without hits it gets the way that surely works.
      if (rows.length === 0) {
        return JSON.stringify({
          results: [],
          hint: 'No help text matched. Use get_config_help with the exact scope (e.g. "element.table" — its help lists every column formatter) or list_element_types to find the type key, then search for a single distinctive word.',
        });
      }
      return JSON.stringify(rows.slice(0, 15));
    },
  },
  // ── Diagnostic core (ADR 0084): reproduce instead of guess ─────────────────────────────────
  {
    untrustedOutput: true,
    definition: {
      name: 'dry_run_action',
      description:
        'REPRODUCE an action safely: runs it as a DRY RUN — side-effect steps only DESCRIBE what they would do ({would: …}), the whole run transaction rolls back, notifications/events are suppressed and AI steps do not call the LLM. Returns the run status plus the per-step protocol (like get_run_detail), so you can point at the exact failing step. Pass `params` exactly like a table row-action would (e.g. { recordKey: "…" }) and `vars` for webhook-style inputs. The dry run is recorded as a run row (auditable), but changes nothing.',
      input_schema: {
        type: 'object',
        properties: {
          actionId: { type: 'number' },
          params: { type: 'object', description: 'Action params (like a row-action passes them).' },
          vars: { type: 'object', description: 'Initial ${vars.*} (like a webhook body).' },
        },
        required: ['actionId'],
      },
    },
    handler: async (input, ctx) => {
      const appId = reqAppId(input, ctx);
      const actionId = typeof input['actionId'] === 'number' ? (input['actionId'] as number) : NaN;
      if (!Number.isInteger(actionId)) {
        throw new AppError(400, 'BAD_REQUEST', 'actionId (number) is required');
      }
      const params = optObject(input, 'params');
      const vars = optObject(input, 'vars');

      const context = buildSystemContextTree({ appId, username: ctx.username, isAdmin: true });
      await applyAppVariables(context, appId);
      if (params) Object.assign(context.params, params);

      const runInput: RunActionInput = {
        ...(params ? { params: params as RunActionInput['params'] } : {}),
        ...(vars ? { vars } : {}),
      };
      const result = await runAction(appId, actionId, {
        context,
        isAdmin: true,
        username: ctx.username,
        input: runInput,
        dryRun: true, // Invariant: this tool NEVER starts a real run (pinned in the test).
      });
      const detail = await getRunDetail('action', result.runId, { isAdmin: true });
      const steps = detail?.steps ?? [];
      // Say honestly what the test run did NOT check (GL5, ADR 0501): write steps only describe
      // what they would do. A lock between authored SQL and a record step on the same
      // row only shows up in the real run — "success" in the GaLaBau demo did not mean "runs".
      const nichtAusgefuehrt = steps
        .filter((s) => {
          const o = s.output as { would?: unknown } | null;
          return o !== null && typeof o === 'object' && 'would' in o;
        })
        .map((s) => s.nodeId ?? s.stepType);
      // Only an addition: without a readable configuration the result stays as it was.
      let cfg: { nodes?: unknown } | null;
      try {
        const cfgRes = await pool.query<{ config: { nodes?: unknown } | null }>(
          'SELECT config FROM app.application_action WHERE id = $1 AND app_id = $2',
          [actionId, appId]
        );
        cfg = (cfgRes as typeof cfgRes | undefined)?.rows[0]?.config ?? null;
      } catch {
        cfg = null;
      }
      const sperrGefahr = collectSelfLockingWrites({
        nodes: Array.isArray(cfg?.nodes)
          ? (cfg.nodes as Array<{ id: string; type: string; name?: string }>)
          : [],
        edges: [],
      });
      return JSON.stringify({
        dryRun: true,
        runId: result.runId,
        status: result.status,
        error: result.error ?? null,
        steps: steps.map((s) => ({ ...s, output: capJson(s.output, 1500) })),
        ...(nichtAusgefuehrt.length > 0
          ? {
              notChecked: {
                steps: nichtAusgefuehrt,
                note: 'These steps did not write (dry run): their effect, row locks between them and the database rules they trigger (lock, numbering, group rules) are NOT checked. A real run can still fail where the dry run says success.',
              },
            }
          : {}),
        ...(sperrGefahr.length > 0
          ? {
              warnings: sperrGefahr.map((p) => ({
                code: 'self_locking_write',
                ...p.messageParams,
                hint: "Authored SQL (write) and a record step write the same table. With per-app DB roles they run on different connections of one run; on the same row the second waits for the first until the run ends (aborts after 5 s). Change the row in only one of the two steps — e.g. move the write step's fields into the record step.",
              })),
            }
          : {}),
      });
    },
  },
  {
    untrustedOutput: true,
    definition: {
      name: 'debug_resolve_page',
      description:
        'Resolve a page exactly like the runtime does and return per-element DEBUG info: the executed SQL/query with its bound values, duration, row count and any error — THE tool to answer why a page, table or chart is empty or failing. Pass the page `slug` (from get_app_overview) and the page `params` the USER had (e.g. { kunde: "42" }) — the runtime diagnostics bundle in the message names them; without them you reproduce a different page than the one that broke. The answer also carries the resolved context tree (params/app/flow values, no data rows), so you can see WHAT the tokens resolved to. Read-only: data sources execute, nothing is written; identity stays admin (no impersonation).',
      input_schema: {
        type: 'object',
        properties: {
          slug: { type: 'string', description: 'Page slug.' },
          appId: {
            type: 'number',
            description:
              'App of the page — required right after create_app (the conversation still belongs to the app it started in).',
          },
          params: { type: 'object', description: 'Optional page params for token resolution.' },
        },
        required: ['slug'],
      },
    },
    handler: async (input, ctx) => {
      const appId = reqAppId(input, ctx);
      const slug = String(input['slug'] ?? '').trim();
      if (!slug) throw new AppError(400, 'BAD_REQUEST', 'slug (string) is required');
      const params = optObject(input, 'params');

      const context = buildSystemContextTree({ appId, username: ctx.username, isAdmin: true });
      if (params) Object.assign(context.params, params);

      // Tool of the admin assistant: the toolkit sees every page (ADR 0330). It executes a source
      // only if an agent may have it executed (ADR 0446, check H1) — otherwise skipped.
      const uebersprungen: Array<{ elementId: number; grund: string }> = [];
      // Bundled retrievals of an operation source carry the tool (follow-up acceptance to ADR 0446).
      const page = await imWerkzeug('debug_resolve_page', () =>
        loadPage(appId, slug, context, true, true, {
          sicht: 'alle',
          agentenTor: (ds) => pruefeQuelleFuerAgent(ds, appId, 'debug_resolve_page'),
          uebersprungen,
        })
      );
      return JSON.stringify({
        pageId: page.page.id,
        slug,
        ...(uebersprungen.length > 0
          ? {
              skippedSources: uebersprungen.map((u) => ({
                elementId: u.elementId,
                reason: agentenQuellenSatz(u.grund as AgentenQuellenGrund),
              })),
            }
          : {}),
        elements: (page.debug ?? []).map((d) => ({
          ...d,
          text: capJson(d.text, 600),
          values: capJson(d.values, 300),
        })),
        // The resolved context tree (ADR 0146): without it the assistant sees the executed
        // instruction but not **why** it looks the way it does — and guesses at the token.
        context: {
          params: context.params,
          app: capJson(context.app, 400),
          flow: capJson(context.flow, 300),
          user: { USERNAME: context.user.USERNAME, IS_ADMIN: context.user.IS_ADMIN },
        },
        ...(Object.keys(page.elementErrors ?? {}).length > 0
          ? { elementErrors: page.elementErrors }
          : {}),
      });
    },
  },
  {
    definition: {
      name: 'check_app',
      description:
        "Validate the WHOLE app: the structural self-repair checks (bundle schema, empty pages, dangling ${page.elements.<ref>} refs) PLUS the same builder linters the editor's problems panel runs — per page: dead/duplicate refs, config-field conflicts (conflictsWith/requires), record-writing elements on schemaless collections, create windows and forms that can never save (no write target, no input, a field the table does not have); per action: broken graph edges, unreachable steps, schema-invalid nodes, writes without a prior approval, connector_call steps whose connector, operation or required parameter is missing, SQL of query/write steps the database rejects on every run (unknown column or function, wrong types, ${…} inside a quoted text; nothing is executed); per report: schema-invalid blocks; plus the DESIGN linter (narrow wide elements, orphan half-width, uneven rows, missing header, too many widths, vertical gaps, unaligned KPI row, missing mobile layout — fix via layout_page). Plus PAGE-RIGHT hints (`access`: unknown role names on a page, start pages a role cannot see — warnings; pages every member sees although the app has roles — info; fix via set_page_roles / save_role). Plus MENU-ICON hints (`menu`, info, not counted): when some menu pages carry an icon, every other menu page without a valid one — fix via set_navigation icon, or showInMenu: false for a page reached only by link. Plus SURFACE hints (`surface`, info, not counted), grouped by rule, most important first — each rule with ONE `fix`, its places (`at`) and its point in the finishing checklist `design.feinschliff` (`guide`): tab anchors that select no tab, select codes and state columns without badge, money/percent/date columns without format, lists without emptyText, delete as the only row action, tile rows without a click target, collection pages of links, more than eight always-visible columns, free tile colours, fixed chart colours; and DATA-MODEL hints (`dataModel`): select fields storing codes. Problem entries carry an i18n messageKey (problems.*) plus messageParams — read the params for the specifics. Call it before you finish a build — then work through surface, dataModel and menu — and when the user reports a broken page. Pass `pages` (slugs) to check only the pages you work on. Problems on OTHER pages are information for the user — report them, do not change those pages unless the user asked (someone else may be editing them). Read-only.",
      input_schema: {
        type: 'object',
        properties: {
          appId: { type: 'number' },
          pages: {
            type: 'array',
            items: { type: 'string' },
            description:
              'Optional page slugs — check only these pages (actions/reports/theme are app-wide and always included).',
          },
        },
      },
    },
    handler: async (input, ctx) => {
      const appId = reqAppId(input, ctx);
      // Finding D21: a conversation about "Aufträge" (orders) renamed elements to "Rechnungen" (invoices) because
      // check_app reported warnings there — while a second conversation was building exactly that page.
      const nurSeiten = Array.isArray(input['pages'])
        ? new Set((input['pages'] as unknown[]).filter((x): x is string => typeof x === 'string'))
        : null;
      const imUmfang = (slug: string | undefined) => !nurSeiten || !slug || nurSeiten.has(slug);
      // One source, two outputs (ADR 0087): the same pure collectors as the
      // "Probleme" (problems) panel, fed server-side with the DB data. Coding rule 26: load in parallel.
      const [
        structure,
        pagesRes,
        elsRes,
        layoutsRes,
        colRecRes,
        colSchemaRes,
        actionsRes,
        reportsRes,
        cfgRes,
        uiRulesRes,
        metaRes,
      ] = await Promise.all([
        validateBuiltApp(appId),
        pool.query<{ id: number; slug: string; meta: Record<string, unknown> | null }>(
          'SELECT id, slug, meta FROM app.application_page WHERE app_id = $1 AND is_active = true ORDER BY sort_order',
          [appId]
        ),
        pool.query<{
          id: number;
          page_id: number;
          element_type: string;
          ref_name: string | null;
          config: unknown;
          data_source: unknown;
        }>(
          'SELECT id, page_id, element_type, ref_name, config, data_source FROM app.application_page_element WHERE app_id = $1 AND is_active = true ORDER BY sort_order',
          [appId]
        ),
        pool.query<{ page_id: number; breakpoint: string; layout: { items?: unknown[] } }>(
          'SELECT page_id, breakpoint, layout FROM app.application_page_layout WHERE app_id = $1',
          [appId]
        ),
        listCollectionTables(pool, appId).then((ts) => ({
          rows: ts.map((t) => ({ collection: t.collection })),
        })),
        pool.query<{
          collection: string;
          fields: Array<{ name?: string }>;
          key_field: string | null;
        }>(
          'SELECT collection, fields, key_field FROM app.application_record_schema WHERE app_id = $1',
          [appId]
        ),
        pool.query<{ id: number; name: string; config: unknown }>(
          'SELECT id, name, config FROM app.application_action WHERE app_id = $1 AND is_active = true ORDER BY name',
          [appId]
        ),
        pool.query<{ id: number; name: string; config: unknown }>(
          'SELECT id, name, config FROM app.application_report WHERE app_id = $1 AND is_active = true ORDER BY name',
          [appId]
        ),
        pool.query<{ scope: string; field_key: string; definition: unknown }>(
          "SELECT scope, field_key, definition FROM app.config_schema WHERE scope LIKE 'element.%'",
          [] as unknown[]
        ),
        // UI rules can receive events — the calendar click counts them along (ADR 0308).
        pool.query<{ page_id: number; rule: unknown }>(
          'SELECT page_id, rule FROM app.application_page_ui_rule WHERE app_id = $1 AND is_active = true',
          [appId]
        ),
        // Theme (contrast, look generation) and DB schema (SQL sources of the surface linter).
        pool.query<{ meta: Record<string, unknown> | null; db_schema: string | null }>(
          'SELECT meta, db_schema FROM app.application WHERE id = $1',
          [appId]
        ),
      ]);
      const appBild = (metaRes.rows?.[0]?.meta?.['theme'] ?? undefined) as Appearance | undefined;
      const generation = optikGeneration(appBild);
      // The data model with types, selection values and units — the surface's field rules (ADR 0486).
      const felder = felderJeTabelle(colSchemaRes.rows ?? []);
      const keyFields = keyFieldsByTable(colSchemaRes.rows ?? []);
      // The same models for windows and forms whose save can never succeed (ADR 0641).
      const models = collectionModels(colSchemaRes.rows ?? []);

      // Collections: declared field names; collections with records but without a schema → fields [].
      const collections = new Map<string, string[]>();
      for (const row of colRecRes.rows) collections.set(row.collection, []);
      for (const row of colSchemaRes.rows) {
        collections.set(
          row.collection,
          (Array.isArray(row.fields) ? row.fields : [])
            .map((f) => (typeof f?.name === 'string' ? f.name : ''))
            .filter((n) => n.length > 0)
        );
      }
      const knownCollections: KnownCollection[] = [...collections.entries()].map(
        ([collection, fields]) => ({ collection, fields })
      );

      const schemaByType: Record<string, ConfigSchemaField[]> = {};
      for (const row of cfgRes.rows) {
        const type = row.scope.slice('element.'.length);
        (schemaByType[type] ??= []).push({
          field_key: row.field_key,
          definition: row.definition,
        } as ConfigSchemaField);
      }

      // Data sources on operations (ADR 0443): missing, not only reading, mandatory value open.
      const quellBefunde = await operationSourceProblems(quellenDerElemente(elsRes.rows), appId);
      const quellBefundeJeElement = new Map<number | string, BuilderProblem[]>();
      for (const p of quellBefunde) {
        const k = p.targetId ?? '';
        quellBefundeJeElement.set(k, [...(quellBefundeJeElement.get(k) ?? []), p]);
      }
      const seitenListe = pagesRes.rows
        .map((page) => {
          const elements: PageProblemElement[] = elsRes.rows
            .filter((el) => el.page_id === page.id)
            .map((el) => ({
              id: el.id,
              type: el.element_type,
              ref_name: el.ref_name,
              config: el.config ?? {},
              dataSource: el.data_source ?? undefined,
            }));
          const layouts = Object.fromEntries(
            layoutsRes.rows
              .filter((l) => l.page_id === page.id)
              .map((l) => [l.breakpoint, l.layout])
          ) as DesignLayouts;
          const seitenRegeln = (uiRulesRes?.rows ?? [])
            .filter((r) => r.page_id === page.id)
            .map((r) => r.rule);
          const oberflaeche = seitenHinweise(
            page.slug,
            elements.map((el) => ({ ...el, ref: el.ref_name })),
            layouts,
            {
              generation,
              felder,
              keyFields,
              dbSchema: metaRes.rows?.[0]?.db_schema ?? null,
              uiRules: seitenRegeln,
            }
          );
          const problems: BuilderProblem[] = [
            // Already contains the write check without a schema — it stood here twice until ADR 0308.
            ...collectPageProblems(
              elements,
              knownCollections,
              schemaByType,
              (uiRulesRes?.rows ?? []).filter((r) => r.page_id === page.id).map((r) => r.rule),
              models
            ),
            // Design linter (stage A, ADR 0089) — the same rules as panel and self-repair.
            ...collectDesignProblems(
              elements.map((el) => ({
                id: el.id,
                type: el.type,
                ref: el.ref_name,
                config: el.config,
              })),
              layouts,
              undefined,
              // Generation and page title (ADR 0486): from generation 2 a page without a header has the
              // platform's title, and tabs grow by content.
              { generation, seitenMeta: (page.meta ?? {}) as SeitenTitelMeta }
            ),
            ...elements.flatMap((el) => quellBefundeJeElement.get(el.id) ?? []),
          ];
          return { slug: page.slug, problems, oberflaeche };
        })
        .filter((p) => imUmfang(p.slug));
      // Grouped by rule, the most important first (ADR 0491) — not per page: 43 hints as a
      // list per page read like 43 tasks, by rule there are eight with one way each.
      const surface = gruppiereOberflaeche(seitenListe.flatMap((p) => p.oberflaeche));
      const pages = seitenListe
        .filter((p) => p.problems.length > 0)
        .map(({ slug, problems }) => ({ slug, problems }));
      const dataModel = datenmodellHinweise(felder);

      const flowShape = (config: unknown) => {
        const c = (config ?? {}) as { nodes?: unknown; edges?: unknown };
        return {
          nodes: Array.isArray(c.nodes)
            ? (c.nodes as Array<{ id: string; type: string; name?: string }>)
            : [],
          edges: Array.isArray(c.edges)
            ? (c.edges as Array<{ source: string; target: string }>)
            : [],
        };
      };
      // `connector_call` on a missing connector, missing operation or mandatory value (ADR 0440) —
      // the same linter as panel and save check, here with the database's existing data.
      const connectorBefunde = await Promise.all(
        actionsRes.rows.map((a) => connectorCallProblems(a.config, () => appId))
      );
      // The SQL of the steps, read by the database without running it (ADR 0641).
      const actionSql = await actionSqlFindings(
        appId,
        actionsRes.rows.map((a) => [a.id, a.config] as const)
      );
      // The note "ohne Freigabe" (without approval) distinguishes reading operations (ADR 0446).
      const connectorLookup = await connectorCallLookupFuerApp(appId);
      const actions = actionsRes.rows
        .map((a, i) => {
          const shape = flowShape(a.config);
          // Already contains the approval and e-invoice check — the approval stood here twice until
          // ADR 0322, every mail without approval came twice.
          const problems = [
            ...collectFlowProblems(shape, actionNodeSchema, connectorLookup),
            // Authored SQL and record step on the same table (GL5, ADR 0501).
            ...collectSelfLockingWrites(shape),
            ...(connectorBefunde[i] ?? []),
            ...collectHttpRequestOverrideProblems(a.config),
            ...(actionSql.problems.get(a.id) ?? []),
          ];
          return { id: a.id, name: a.name, problems };
        })
        .filter((a) => a.problems.length > 0);

      // Report tables with an operation as a source (ADR 0443) — the same linter.
      const berichtQuellen = await Promise.all(
        reportsRes.rows.map((r) =>
          operationSourceProblems(
            quellenDerElemente([{ id: r.id, ref_name: r.name, config: r.config }]),
            appId
          )
        )
      );
      const reports = reportsRes.rows
        .map((r, i) => {
          const blocks = ((r.config ?? {}) as { blocks?: unknown }).blocks;
          const problems = [
            ...collectReportProblems(
              Array.isArray(blocks) ? (blocks as Array<Record<string, unknown>>) : [],
              reportBlockSchema
            ),
            ...(berichtQuellen[i] ?? []),
          ];
          return { id: r.id, name: r.name, problems };
        })
        .filter((r) => r.problems.length > 0);

      // Readability of the appearance (ADR 0094) — **app-wide**, hence a key of its own
      // and not repeated per page. What is checked is the cascade that the user actually sees.
      const { appearance: instanzBild } = await getBranding();
      const appearance = checkAppearanceContrast(
        // The same shape, two origins: under `exactOptionalPropertyTypes` the Zod schema produces
        // properties with `| undefined`, the pure resolver knows them without. A cast at the
        // boundary, no second type.
        resolveAppearance((instanzBild ?? undefined) as Appearance | undefined, appBild)
      )
        .filter((b) => !b.ok)
        .map((b) => ({
          scheme: b.scheme,
          check: b.key,
          ratio: b.ratio,
          required: b.required,
          hint:
            b.key === 'accentOnSurface'
              ? 'Accent is hard to read on the surface. Pick a darker shade for light mode, a lighter one for dark mode (theme.accentDark).'
              : b.key === 'accentText'
                ? 'Accent as text (links, tabs) is hard to read. Pick a darker accent for light mode, a lighter one for dark mode (theme.accentDark).'
                : 'Label on the accent fill is hard to read. Pick an accent with more contrast.',
        }));

      // Page permission (ADR 0333): hints of the permissions overview — warnings count as a problem, the
      // pure hints (page visible to everyone, E5) are listed along without driving up the number.
      const access = (await rechteUebersicht(appId)).hinweise.filter((h) => imUmfang(h.page));

      // Query triggers (ADR 0445): those that name a connector of this app, and those without an app
      // (instance-wide connector) — workflows are global, an instance-wide trigger belongs to no app
      // and would otherwise drop out everywhere (K6). It carries `instanzweit: true`.
      const pollRes = await pool.query<{ id: number; name: string; trigger_config: unknown }>(
        `SELECT id, name, trigger_config FROM app.workflow
          WHERE trigger_type = 'poll'
            AND (trigger_config->>'appId' = $1 OR NOT (trigger_config ? 'appId'))`,
        [String(appId)]
      );
      const pollTriggers = (
        await Promise.all(
          (pollRes.rows ?? []).map(async (w) => ({
            workflowId: w.id,
            name: w.name,
            ...((w.trigger_config as { appId?: unknown } | null)?.appId === undefined
              ? { instanzweit: true }
              : {}),
            problems: await pollTriggerProblems(w.trigger_config),
          }))
        )
      ).filter((w) => w.problems.length > 0);

      // Menu pages without an icon in a mixed menu (ADR 0480) — hints like the `info` of the permissions:
      // listed along, they do not drive up the number.
      const menu = menueIconHinweise(pagesRes.rows, imUmfang);

      const totalProblems =
        pages.reduce((n, p) => n + p.problems.length, 0) +
        actions.reduce((n, a) => n + a.problems.length, 0) +
        pollTriggers.reduce((n, w) => n + w.problems.length, 0) +
        reports.reduce((n, r) => n + r.problems.length, 0) +
        appearance.length +
        access.filter((h) => h.severity === 'warning').length;
      const strukturImUmfang = structure.filter((i) => imUmfang(i.page));
      const betroffen = new Set([
        ...strukturImUmfang.map((i) => i.page).filter(Boolean),
        ...pages.map((p) => p.slug),
      ]);
      return JSON.stringify({
        structure: strukturImUmfang,
        pages,
        actions,
        ...(actionSql.note ? { actionSqlNote: actionSql.note } : {}),
        reports,
        appearance,
        ...(access.length ? { access } : {}),
        ...(menu.length ? { menu, menuNote: MENUE_ICON_NOTE } : {}),
        ...(surface || dataModel.length
          ? {
              ...(surface ? { surface } : {}),
              ...(dataModel.length ? { dataModel } : {}),
              surfaceNote: OBERFLAECHE_NOTE,
            }
          : {}),
        ...(pollTriggers.length ? { pollTriggers } : {}),
        totalProblems,
        // Stands where the agent reads the list — not only in the description (D21).
        ...(betroffen.size > 1 && !nurSeiten
          ? {
              scopeNote:
                'Fix only the problems on pages that belong to the user request. Problems on other pages are for the user to know: name them in your reply, do not change those pages unless asked.',
            }
          : {}),
      });
    },
  },
  {
    untrustedOutput: true,
    definition: {
      name: 'get_audit',
      description:
        'Read the app audit log: who changed what and when — entries carry objectType/objectId and truncated before/after snapshots, and `by`: "person", "assistant run #n" or "YOU (this run)". The assistant writes under the admin\'s user name — `by` tells a human change from a change by an assistant run, including your own earlier runs (check get_ai_run for them before blaming a person). Optional filters: objectType (e.g. "application_page_element"), objectId, username, limit (default 20, max 50). Use it to answer "who broke/changed this?". Read-only.',
      input_schema: {
        type: 'object',
        properties: {
          objectType: { type: 'string' },
          objectId: {
            type: 'string',
            description:
              'Id of the changed object as text — an element/page id ("3") or a collection/login name.',
          },
          username: { type: 'string' },
          limit: { type: 'number', description: 'Max rows (default 20, max 50).' },
        },
      },
    },
    handler: async (input, ctx) => {
      const appId = reqAppId(input, ctx);
      const objectType =
        typeof input['objectType'] === 'string' ? (input['objectType'] as string) : null;
      // `object_id` is text (migration 011): element IDs are stored there as digits, tables and accounts as
      // names. The comparison as `int` failed on every query, even without a filter (finding D15).
      const rawId = input['objectId'];
      const objectId =
        typeof rawId === 'number' || (typeof rawId === 'string' && rawId !== '')
          ? String(rawId)
          : null;
      const username = typeof input['username'] === 'string' ? (input['username'] as string) : null;
      const limitRaw = typeof input['limit'] === 'number' ? (input['limit'] as number) : 20;
      const limit = Math.min(Math.max(Math.trunc(limitRaw), 1), 50);

      const res = await pool.query(
        `SELECT id, username, action, object_type, object_id, before, after, created_at, run_id
         FROM app.audit_log
         WHERE app_id = $1
           AND ($2::text IS NULL OR object_type = $2)
           AND ($3::text IS NULL OR object_id = $3)
           AND ($4::text IS NULL OR username = $4)
         ORDER BY created_at DESC LIMIT $5`,
        [appId, objectType, objectId, username, limit]
      );
      return JSON.stringify(
        res.rows.map((r) => {
          const row = r as Record<string, unknown>;
          // Who was it? The assistant writes under the admin's name — without this statement it
          // pushed its own theme change onto "Benutzer admin" (demo finding L13).
          const lauf = typeof row['run_id'] === 'number' ? row['run_id'] : null;
          const by =
            lauf === null
              ? 'person'
              : ctx.runId != null && lauf === ctx.runId
                ? 'YOU (this run)'
                : `assistant run #${lauf}`;
          return {
            ...row,
            by,
            before: capJson(row['before'], 400),
            after: capJson(row['after'], 400),
          };
        })
      );
    },
  },
  {
    untrustedOutput: true,
    definition: {
      name: 'list_events',
      description:
        'Read the persistent platform event log for this app, newest first: action:completed/action:failed (payload carries the runId for get_run_detail), webhook:received (the body is not logged, only its size), webhook:rejected (reason of a refused delivery, e.g. signature_mismatch), webhook:handshake, resource:uploaded, backup:*, ops:alert … Optional: name filter (e.g. "action:failed"), limit (default 20, max 100). Read-only.',
      input_schema: {
        type: 'object',
        properties: {
          name: { type: 'string', description: 'Optional event name filter.' },
          limit: { type: 'number', description: 'Max rows (default 20, max 100).' },
        },
      },
    },
    handler: async (input, ctx) => {
      const name = typeof input['name'] === 'string' ? (input['name'] as string) : null;
      const limitRaw = typeof input['limit'] === 'number' ? (input['limit'] as number) : 20;
      const limit = Math.min(Math.max(Math.trunc(limitRaw), 1), 100);

      const res = await pool.query(
        `SELECT id, name, app_id, payload, created_at FROM app.application_event
         WHERE ($1::int IS NULL OR app_id = $1)
           AND ($2::text IS NULL OR name = $2)
         ORDER BY created_at DESC LIMIT $3`,
        [ctx.appId, name, limit]
      );
      return JSON.stringify(
        res.rows.map((r) => {
          const row = r as Record<string, unknown>;
          return { ...row, payload: capJson(row['payload'], 300) };
        })
      );
    },
  },
  {
    definition: {
      name: 'get_ops_status',
      description:
        'Instance-level operational health in ONE call: disk usage, DB size, backup age, migration status (pending migrations!), action/workflow error rates of the last 24 h, stalled document-intake channels and audit-write failures. Use it when a problem looks instance-wide rather than app-specific. Read-only.',
      input_schema: { type: 'object', properties: {} },
    },
    handler: async () => JSON.stringify(await getOpsStatus()),
  },
  // ── Maintenance parity (ADR 0085): change existing things, clean up, generate ───────────────
  {
    definition: {
      name: 'update_action',
      description:
        'Edit an EXISTING action. `steps` REPLACES the whole step graph (same format as create_action — read list_actions first to know the current steps; hand-edited node positions are regenerated). `name`/`description` rename it; `isActive: false` deactivates it (reversible). The webhook trigger is NOT changed here. If the action runs WITHOUT A HUMAN (it has a webhook, or a switched-on workflow with an event/schedule/poll trigger calls it), switching it on or giving it new `steps` that act outside needs the confirmation of the HUMAN: the first call changes nothing and the server asks the human for a code. Validated (same schema gate as create_action), app-scoped, audit-logged.',
      input_schema: {
        type: 'object',
        properties: {
          appId: { type: 'number' },
          actionId: { type: 'number' },
          name: { type: 'string' },
          description: { type: 'string' },
          steps: {
            type: 'array',
            description: 'Ordered step objects — replaces the WHOLE graph.',
            items: { type: 'object' },
          },
          isActive: { type: 'boolean' },
          ...ACTION_CONTRACT_PROPS,
        },
        required: ['actionId'],
      },
    },
    handler: async (input, ctx) => {
      const appId = reqAppId(input, ctx);
      const actionId = typeof input['actionId'] === 'number' ? (input['actionId'] as number) : NaN;
      if (!Number.isInteger(actionId)) {
        throw new AppError(400, 'BAD_REQUEST', 'actionId (number) is required');
      }
      const vertrag = contractInput(input);
      const cur = await pool.query<{
        name: string;
        description: string | null;
        config: unknown;
        is_active: boolean;
        webhook: boolean;
      }>(
        'SELECT name, description, config, is_active, webhook_token_hash IS NOT NULL AS webhook FROM app.application_action WHERE id = $1 AND app_id = $2',
        [actionId, appId]
      );
      const before = cur.rows[0];
      if (!before) throw new AppError(404, 'ACTION_NOT_FOUND', 'Action not found in this app');

      const steps = Array.isArray(input['steps'])
        ? (input['steps'] as Array<Record<string, unknown>>)
        : null;
      let nextConfig = before.config;
      let graph: ReturnType<typeof buildStepGraph> | null = null;
      if (steps || Object.keys(vertrag).length > 0) {
        if (steps && steps.length === 0) {
          throw new AppError(400, 'BAD_REQUEST', 'steps must not be empty when given');
        }
        // Only the graph is replaced: time limit, minimum role, contract, confirmation requirement and the
        // webhook declaration — even an invalid one, unchanged (ADR 0441) — stay (ADR 0252);
        // until then they silently dropped out when the steps were replaced.
        // Normalized: an old config (`steps` instead of graph) would otherwise lose its steps if
        // only the contract is set.
        const bisher = normalizeActionConfig(before.config);
        graph = steps ? buildStepGraph(steps, AKTION_VERZWEIGUNGEN) : null;
        const typFehler = graph ? actionStepTypeProblem(graph.nodes) : null;
        if (typFehler) throw new AppError(400, 'BAD_REQUEST', typFehler);
        // Everything except the webhook declaration is checked strictly; it travels along unchanged,
        // even invalid — the assistant never sets it (ADR 0441, addendum M1).
        const { webhook: gespeicherterWebhook, ...ohneWebhook } = bisher;
        const parsed = actionConfigSchema.safeParse({
          ...ohneWebhook,
          ...(graph ? { nodes: graph.nodes, edges: graph.edges } : {}),
          ...vertrag,
        });
        if (!parsed.success) {
          throw new AppError(400, 'BAD_REQUEST', `Invalid action steps: ${parsed.error.message}`);
        }
        nextConfig =
          gespeicherterWebhook === undefined
            ? parsed.data
            : { ...parsed.data, webhook: gespeicherterWebhook };
        await assertConnectorCallsResolvable(nextConfig, () => appId);
        assertKeineNeuenMethodenUeberschreiber(nextConfig, before.config);
        // Bound to an app: only connectors it may see (correction round B).
        if (ctx.lockedAppId != null) {
          const problem = await connectorSichtProblem(appId, nextConfig);
          if (problem) throw new AppError(403, 'FORBIDDEN', `Action not changed: ${problem}.`);
        }
      }
      const nextName =
        typeof input['name'] === 'string' && (input['name'] as string).trim()
          ? (input['name'] as string).trim()
          : before.name;
      const nextDescription =
        typeof input['description'] === 'string'
          ? (input['description'] as string)
          : before.description;
      const nextActive =
        typeof input['isActive'] === 'boolean' ? (input['isActive'] as boolean) : before.is_active;
      const einschalten = nextActive && !before.is_active;
      // Switching on checks the references of the saved version (ADR 0440, review M4).
      if (einschalten) {
        await assertConnectorCallsResolvable(nextConfig, () => appId);
      }

      // If the action runs without a human's click — via its webhook or called by an
      // automation — and acts outward with these steps, only a human switches it on
      // or leaves it switched on with new steps (ADR 0448): otherwise an agent would smuggle something writing via a
      // harmless action into a running workflow.
      let bestaetigt = false;
      if (nextActive && (einschalten || graph)) {
        const aufgerufenVon = before.webhook
          ? 'webhook'
          : (await ohneMenschenErreichbar()).aktionen.get(actionId);
        if (aufgerufenVon !== undefined) {
          const sprache = anfrageSprache(ctx);
          const wirkung = await aktionsWirkung(appId, nextConfig, {
            actionId,
            webhook: before.webhook,
            sprache,
          });
          if (wirkung.aussen) {
            const offen = verlangeBestaetigung(ctx, {
              werkzeug: 'update_action',
              appId,
              ziel: `${actionId}\n${kanonisch(nextConfig)}`,
              wort: 'AKTIVIEREN',
              ...(einschalten ? {} : { tat: NEUE_SCHRITTE_TAT }),
              beschreibung: text(
                sprache,
                einschalten ? 'bau.aktionEinschalten' : 'bau.aktionEingeschaltetLassen',
                {
                  name: nextName,
                  id: actionId,
                  von: aufrufText(aufgerufenVon, sprache),
                  wirkung: wirkungSatz(wirkung, sprache),
                }
              ),
            });
            if (offen) return offen;
            bestaetigt = true;
          }
        }
      }
      const stand = agentStand('update_action', ctx.runId, ctx.username);
      const ein = bestaetigt
        ? eingeschaltet(aktuellerNachweis().verantwortlich ?? ctx.username, 'bestaetigt')
        : eingeschaltet(stand.agent, 'agent');

      await pool.query(
        `UPDATE app.application_action
            SET name = $1, description = $2, config = $3, is_active = $4, updated_at = NOW(),
                agent_stand = $7::jsonb,
                eingeschaltet = CASE WHEN is_active OR NOT $4::boolean THEN eingeschaltet ELSE $8::jsonb END
          WHERE id = $5 AND app_id = $6`,
        [
          nextName,
          nextDescription,
          JSON.stringify(nextConfig),
          nextActive,
          actionId,
          appId,
          JSON.stringify(stand),
          JSON.stringify(ein),
        ]
      );
      await audit({
        appId,
        username: ctx.username,
        runId: ctx.runId ?? null,
        action: 'update',
        objectType: 'application_action',
        objectId: actionId,
        before: { name: before.name, isActive: before.is_active },
        after: {
          name: nextName,
          isActive: nextActive,
          stepsReplaced: steps !== null,
          ...(vertrag.params ? { paramsReplaced: true } : {}),
          ...(vertrag.requireConfirmation ? { requireConfirmation: true } : {}),
        },
      });
      return JSON.stringify({
        updated: true,
        actionId,
        stepsReplaced: steps !== null,
        ...(vertrag.params ? { paramsReplaced: true } : {}),
        ...pfadHinweis(graph?.pfadBerichtigt ?? []),
        ...(graph ? await savedActionSql(appId, nextConfig) : {}),
      });
    },
  },
  {
    definition: {
      name: 'update_workflow',
      description:
        'Edit an EXISTING global workflow. `steps` REPLACES the whole step graph (same format as create_workflow — read list_workflows first); `name` renames it; `isActive: false` deactivates it (the reversible way to retire a workflow — there is deliberately no hard-delete tool, workflows are outside the app checkpoint). The event subscription (triggerEvent/filterAppId) is NOT changed here — recreate the workflow to change its trigger. Validated (same schema gate as create_workflow), audit-logged. Runs that are WAITING keep the version they started with and finish with it (ADR 0418) — new `steps` only apply to new runs. Only older waiting runs without their own version are checked: if the new `steps` remove or change their wait step (approval, user_interaction, solve), the tool refuses and lists those runs — tell the user; set `abortWaitingRuns: true` only after they confirmed that those runs get aborted. Switching on (`isActive: true`) or giving new `steps` to a SWITCHED-ON workflow that runs without a human (event/schedule/poll trigger, or called by such a workflow) and acts outside needs the confirmation of the HUMAN: the first call changes nothing and the server asks the human for a code. To save such steps without that, pass `isActive: false` (the workflow is then off until a human switches it on).',
      input_schema: {
        type: 'object',
        properties: {
          workflowId: { type: 'number' },
          name: { type: 'string' },
          steps: {
            type: 'array',
            description: 'Ordered workflow step objects — replaces the WHOLE graph.',
            items: { type: 'object' },
          },
          isActive: { type: 'boolean' },
          abortWaitingRuns: {
            type: 'boolean',
            description:
              'Only after the user confirmed: save even though waiting runs lose their wait point — those runs are aborted.',
          },
        },
        required: ['workflowId'],
      },
    },
    handler: async (input, ctx) => {
      const workflowId =
        typeof input['workflowId'] === 'number' ? (input['workflowId'] as number) : NaN;
      if (!Number.isInteger(workflowId)) {
        throw new AppError(400, 'BAD_REQUEST', 'workflowId (number) is required');
      }
      const cur = await pool.query<{
        name: string;
        config: unknown;
        is_active: boolean;
        trigger_type?: string;
        trigger_config?: unknown;
      }>(
        'SELECT name, config, is_active, trigger_type, trigger_config FROM app.workflow WHERE id = $1',
        [workflowId]
      );
      const before = cur.rows[0];
      if (!before) throw new AppError(404, 'WORKFLOW_NOT_FOUND', 'Workflow not found');

      const steps = Array.isArray(input['steps'])
        ? (input['steps'] as Array<Record<string, unknown>>)
        : null;
      let nextConfig = before.config;
      let pfadBerichtigt: string[] = [];
      if (steps) {
        if (steps.length === 0) {
          throw new AppError(400, 'BAD_REQUEST', 'steps must not be empty when given');
        }
        const graph = buildStepGraph(steps, WORKFLOW_VERZWEIGUNGEN);
        pfadBerichtigt = graph.pfadBerichtigt;
        const parsed = workflowConfigSchema.safeParse({ nodes: graph.nodes, edges: graph.edges });
        if (!parsed.success) {
          throw new AppError(400, 'BAD_REQUEST', `Invalid workflow steps: ${parsed.error.message}`);
        }
        nextConfig = parsed.data;
        assertKeineNeuenMethodenUeberschreiber(nextConfig, before.config);
        await assertConnectorCallsResolvable(nextConfig, workflowStepApp);
      }
      const nextName =
        typeof input['name'] === 'string' && (input['name'] as string).trim()
          ? (input['name'] as string).trim()
          : before.name;
      const nextActive =
        typeof input['isActive'] === 'boolean' ? (input['isActive'] as boolean) : before.is_active;
      // A workflow is instance-wide: a run bound to an app (MCP building) changes only one that
      // lies entirely in this app — before and after (ADR 0448 § 4).
      if (ctx.lockedAppId != null) {
        const bindung = await gespeicherteBindung(
          workflowId,
          before.config,
          before.trigger_type,
          before.trigger_config
        );
        const pollConnector = (before.trigger_config as { httpConnectorId?: unknown } | null)
          ?.httpConnectorId;
        const problem =
          bindungsProblem(ctx.lockedAppId, bindung) ??
          (steps ? bindungsProblem(ctx.lockedAppId, { ...bindung, config: nextConfig }) : null) ??
          (await connectorSichtProblem(
            ctx.lockedAppId,
            nextConfig,
            before.trigger_type === 'poll' && typeof pollConnector === 'number'
              ? [pollConnector]
              : []
          ));
        if (problem) {
          throw new AppError(403, 'FORBIDDEN', `Workflow #${workflowId} not changed: ${problem}.`);
        }
      }
      const einschalten = nextActive && !before.is_active;
      // Switching on checks the references of the saved version (ADR 0440, review M4).
      if (einschalten) await assertConnectorCallsResolvable(nextConfig, workflowStepApp);

      // What then runs without a human's click and acts outward is switched on only by a human —
      // also new steps on a switched-on workflow (ADR 0448). Polling on a timer always asks when
      // switching on (ADR 0445). One follow-up question, one code: both in one description.
      let bestaetigt = false;
      if (nextActive && (einschalten || steps)) {
        const abo = await pool.query(
          'SELECT 1 FROM app.workflow_subscription WHERE workflow_id = $1 AND is_active = true',
          [workflowId]
        );
        const eigenerAusloeser =
          ausloeserOhneMenschen(before.trigger_type) || (abo.rowCount ?? 0) > 0;
        const aufgerufenVon = eigenerAusloeser
          ? undefined
          : (await ohneMenschenErreichbar()).workflows.get(workflowId);
        // The effect is only read in the request for consent — in the person's language.
        const sprache = anfrageSprache(ctx);
        const wirkung =
          eigenerAusloeser || aufgerufenVon !== undefined
            ? await workflowWirkung(nextConfig, sprache)
            : null;
        const aussen = wirkung?.aussen ? wirkungText(wirkung, sprache) : null;
        const pollEin = einschalten && before.trigger_type === 'poll';
        if (pollEin || aussen) {
          let beschreibung: string;
          if (pollEin) {
            await assertPollTriggerResolvable('poll', before.trigger_config);
            const t = workflowPollTriggerSchema.parse(before.trigger_config);
            beschreibung = text(sprache, 'bau.workflowPollEinschalten', {
              name: nextName,
              id: workflowId,
              sekunden: t.intervalSeconds,
              operation: t.operation,
              connector: t.httpConnectorId,
              zustellung: text(
                sprache,
                t.delivery === 'batch' ? 'bau.pollJeStapel' : 'bau.pollJeElement'
              ),
              max: t.maxItems,
              erster: text(
                sprache,
                t.firstRun === 'all' ? 'bau.pollErsterAlles' : 'bau.pollErsterAbJetzt'
              ),
              aussen: aussen ? text(sprache, 'bau.pollAussen', { wirkung: aussen }) : '',
            });
          } else {
            const wann =
              before.trigger_type === 'cron' || before.trigger_type === 'poll'
                ? aufrufText(before.trigger_type, sprache)
                : eigenerAusloeser
                  ? aufrufText('event', sprache)
                  : aufrufText(aufgerufenVon ?? '?', sprache);
            beschreibung = text(
              sprache,
              einschalten ? 'bau.workflowEinschalten' : 'bau.workflowEingeschaltetLassen',
              { name: nextName, id: workflowId, wann, wirkung: aussen ?? '' }
            );
          }
          const offen = verlangeBestaetigung(ctx, {
            werkzeug: 'update_workflow',
            appId: ctx.appId ?? 0,
            ziel: `${workflowId}\n${kanonisch(before.trigger_config)}\n${kanonisch(nextConfig)}`,
            wort: 'AKTIVIEREN',
            beschreibung,
            ...(einschalten ? {} : { tat: NEUE_SCHRITTE_TAT }),
          });
          if (offen) return offen;
          bestaetigt = true;
        }
      }

      // Who last changed as an agent and who switched on is recorded on the workflow (ADR 0448 § 3).
      const stand = agentStand('update_workflow', ctx.runId, ctx.username);
      const nachweis = aktuellerNachweis();
      const ein = bestaetigt
        ? eingeschaltet(nachweis.verantwortlich ?? ctx.username, 'bestaetigt')
        : eingeschaltet(stand.agent, 'agent');

      // New steps reassign the node IDs (`n0`, `n1` …) — the most common way in which
      // a waiting run loses its wait point. Hence the same save lock as in the editor
      // (ADR 0309), in one transaction with the write.
      const schreiben = (db: Pick<typeof pool, 'query'>) =>
        db.query(
          `UPDATE app.workflow SET name = $1, config = $2, is_active = $3,
                  geloescht_am = CASE WHEN $3::boolean THEN NULL ELSE geloescht_am END,
                  verantwortlich = COALESCE($5, verantwortlich), updated_at = NOW(),
                  agent_stand = $6::jsonb,
                  eingeschaltet = CASE WHEN is_active OR NOT $3::boolean THEN eingeschaltet
                                       ELSE $7::jsonb END
            WHERE id = $4`,
          // The human on whose behalf the assistant saves is the one who answers for it (ADR 0420, E8).
          [
            nextName,
            JSON.stringify(nextConfig),
            nextActive,
            workflowId,
            nachweis.verantwortlich,
            JSON.stringify(stand),
            JSON.stringify(ein),
          ]
        );
      let abgebrochen: number[] = [];
      if (!steps) {
        await schreiben(pool);
      } else {
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          const locked = await client.query<{ config: unknown }>(
            'SELECT config FROM app.workflow WHERE id = $1 FOR UPDATE',
            [workflowId]
          );
          abgebrochen = await wartendeLaeufeSichern(
            client,
            workflowId,
            locked.rows[0]?.config ?? before.config,
            nextConfig,
            input['abortWaitingRuns'] === true
          );
          await schreiben(client);
          await client.query('COMMIT');
        } catch (err) {
          await client.query('ROLLBACK');
          throw err;
        } finally {
          client.release();
        }
      }
      await audit({
        appId: null,
        username: ctx.username,
        runId: ctx.runId ?? null,
        action: 'update',
        objectType: 'workflow',
        objectId: workflowId,
        before: { name: before.name, isActive: before.is_active },
        after: {
          name: nextName,
          isActive: nextActive,
          stepsReplaced: steps !== null,
          ...(abgebrochen.length > 0 ? { abortedRuns: abgebrochen } : {}),
        },
      });
      return JSON.stringify({
        updated: true,
        workflowId,
        stepsReplaced: steps !== null,
        ...(abgebrochen.length > 0 ? { abortedRuns: abgebrochen } : {}),
        ...pfadHinweis(pfadBerichtigt),
      });
    },
  },
  {
    definition: {
      name: 'delete_action',
      description:
        "Deactivate an action (the platform's delete semantics, same as the admin UI: the action disappears from pickers and stops running; its run history stays; update_action with isActive: true reactivates it). " +
        CONFIRMATION_NOTE +
        ' Check find_usages(kind: "action") BEFORE — buttons still wired to it would dead-end. App-scoped, audit-logged.',
      input_schema: {
        type: 'object',
        properties: { appId: { type: 'number' }, actionId: { type: 'number' } },
        required: ['actionId'],
      },
    },
    handler: async (input, ctx) => {
      const appId = reqAppId(input, ctx);
      const actionId = typeof input['actionId'] === 'number' ? (input['actionId'] as number) : NaN;
      if (!Number.isInteger(actionId)) {
        throw new AppError(400, 'BAD_REQUEST', 'actionId (number) is required');
      }
      // Read first, then ask, then change (ADR 0169): the request for consent names the action
      // by name, and a foreign or missing action is a 404, not a follow-up question.
      const cur = await pool.query<{ name: string }>(
        'SELECT name FROM app.application_action WHERE id = $1 AND app_id = $2',
        [actionId, appId]
      );
      const name = cur.rows[0]?.name;
      if (name === undefined) {
        throw new AppError(404, 'ACTION_NOT_FOUND', 'Action not found in this app');
      }
      const offen = verlangeBestaetigung(ctx, {
        werkzeug: 'delete_action',
        appId,
        ziel: String(actionId),
        beschreibung: text(anfrageSprache(ctx), 'bau.aktionDeaktivieren', { name, id: actionId }),
      });
      if (offen) return offen;
      const res = await pool.query<{ id: number; name: string }>(
        'UPDATE app.application_action SET is_active = false, updated_at = NOW() WHERE id = $1 AND app_id = $2 RETURNING id, name',
        [actionId, appId]
      );
      if (res.rows.length === 0)
        throw new AppError(404, 'ACTION_NOT_FOUND', 'Action not found in this app');
      await audit({
        appId,
        username: ctx.username,
        runId: ctx.runId ?? null,
        action: 'delete',
        objectType: 'application_action',
        objectId: actionId,
        before: { name: res.rows[0]!.name },
      });
      return JSON.stringify({ deactivated: true, actionId, name: res.rows[0]!.name });
    },
  },
  {
    definition: {
      name: 'delete_element',
      description:
        'Remove elements from a page (hard delete; they also leave the page layouts). ONE element: elementId; SEVERAL: elementIds (up to 25, also across pages) in ONE call — the human then confirms the whole set with ONE code, so never delete a list element by element. ' +
        CONFIRMATION_NOTE +
        ' The build checkpoint covers this — the user can revert the whole run. If other configs referenced a deleted element by ref, the result lists them as now-broken. App-scoped, audit-logged.',
      input_schema: {
        type: 'object',
        properties: {
          appId: { type: 'number' },
          elementId: { type: 'number' },
          elementIds: {
            type: 'array',
            items: { type: 'number' },
            description: `Several elements at once (1–${MAX_LOESCH_IDS}); one confirmation covers exactly this set.`,
          },
        },
      },
    },
    handler: async (input, ctx) => {
      const appId = reqAppId(input, ctx);
      const ids = loeschIds(input, 'elementId');
      const cur = await pool.query<{
        id: number;
        page_id: number;
        element_type: string;
        ref_name: string | null;
      }>(
        `SELECT e.id, e.page_id, e.element_type, e.ref_name
           FROM app.application_page_element e
           JOIN app.application_page p ON p.id = e.page_id
          WHERE e.id = ANY($1::int[]) AND p.app_id = $2
          ORDER BY e.id`,
        [ids, appId]
      );
      const elemente = cur.rows;
      // All or nothing: one foreign or missing id rejects the whole set before anything is asked.
      const fehlend = ids.filter((id) => !elemente.some((e) => e.id === id));
      if (fehlend.length > 0) {
        throw new AppError(
          404,
          'NOT_FOUND',
          ids.length === 1
            ? 'Element not found in this app'
            : `Element(s) ${fehlend.join(', ')} not found in this app — nothing deleted`
        );
      }
      const sprache = anfrageSprache(ctx);
      const nenne = (e: (typeof elemente)[number], einzeln: boolean): string =>
        text(
          sprache,
          einzeln
            ? e.ref_name
              ? 'bau.elementLoeschenRef'
              : 'bau.elementLoeschen'
            : e.ref_name
              ? 'bau.elementEintragRef'
              : 'bau.elementEintrag',
          { typ: e.element_type, id: e.id, ref: e.ref_name ?? '', seite: e.page_id }
        );
      // One code for exactly this set (BA21): the target is the sorted id list, so a changed set
      // has a different code — and the request names every element it covers.
      const offen = verlangeBestaetigung(ctx, {
        werkzeug: 'delete_element',
        appId,
        ziel: ids.join(','),
        beschreibung:
          elemente.length === 1
            ? nenne(elemente[0]!, true)
            : text(sprache, 'bau.elementeLoeschen', {
                n: elemente.length,
                liste: elemente.map((e) => nenne(e, false)).join('; '),
              }),
      });
      if (offen) return offen;

      // Log before deleting — the entry is afterwards the only evidence (as with the
      // page deletion of the admin endpoint).
      for (const e of elemente) {
        await audit({
          appId,
          username: ctx.username,
          runId: ctx.runId ?? null,
          action: 'delete',
          objectType: 'application_page_element',
          objectId: e.id,
          before: { type: e.element_type, refName: e.ref_name, pageId: e.page_id },
        });
      }
      const seiten = [...new Set(elemente.map((e) => e.page_id))];
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query('DELETE FROM app.application_page_element WHERE id = ANY($1::int[])', [
          ids,
        ]);
        // Remove the elements' layout entries from all breakpoints — a slot without an element
        // would otherwise stay as a hole in the saved layout.
        const layouts = await client.query<{
          id: number;
          layout: { items?: Array<{ elementId: number }> };
        }>('SELECT id, layout FROM app.application_page_layout WHERE page_id = ANY($1::int[])', [
          seiten,
        ]);
        for (const row of layouts.rows) {
          const items = Array.isArray(row.layout?.items) ? row.layout.items : [];
          const kept = items.filter((it) => !ids.includes(it.elementId));
          if (kept.length !== items.length) {
            await client.query('UPDATE app.application_page_layout SET layout = $1 WHERE id = $2', [
              JSON.stringify({ ...row.layout, items: kept }),
              row.id,
            ]);
          }
        }
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }

      // References to the deleted elements' refs are now dead — name them instead of concealing them.
      const refs = elemente.map((e) => e.ref_name).filter((r): r is string => !!r);
      const brokenRefs = (
        await Promise.all(refs.map((r) => findUsages(appId, 'element', r)))
      ).flat();
      return JSON.stringify({
        deleted: true,
        ...(ids.length === 1 ? { elementId: ids[0] } : { elementIds: ids }),
        ...(brokenRefs.length > 0
          ? {
              warning: `${brokenRefs.length} reference(s) to the deleted element ref(s) ${refs.map((r) => `"${r}"`).join(', ')} are now broken — fix or remove them.`,
              usages: brokenRefs,
            }
          : {}),
      });
    },
  },
  {
    definition: {
      name: 'delete_page',
      description:
        'Delete WHOLE pages (hard delete — their elements, layouts, UI rules, versions AND all subpages cascade with them). ONE page: pageId; SEVERAL: pageIds (up to 25) in ONE call — one code then covers the whole set. ' +
        CONFIRMATION_NOTE +
        ' The build checkpoint covers this — the user can revert. App-scoped, audit-logged.',
      input_schema: {
        type: 'object',
        properties: {
          appId: { type: 'number' },
          pageId: { type: 'number' },
          pageIds: {
            type: 'array',
            items: { type: 'number' },
            description: `Several pages at once (1–${MAX_LOESCH_IDS}); one confirmation covers exactly this set.`,
          },
        },
      },
    },
    handler: async (input, ctx) => {
      const appId = reqAppId(input, ctx);
      const ids = loeschIds(input, 'pageId');
      const cur = await pool.query<{ id: number; slug: string; title: unknown }>(
        "SELECT id, slug, meta->'title' AS title FROM app.application_page WHERE id = ANY($1::int[]) AND app_id = $2 ORDER BY id",
        [ids, appId]
      );
      const seiten = cur.rows;
      const fehlend = ids.filter((id) => !seiten.some((s) => s.id === id));
      if (fehlend.length > 0) {
        throw new AppError(
          404,
          'PAGE_NOT_FOUND',
          ids.length === 1
            ? 'Page not found in this app'
            : `Page(s) ${fehlend.join(', ')} not found in this app — nothing deleted`
        );
      }
      const subRes = await pool.query<{ parent_id: number; count: string }>(
        'SELECT parent_id, COUNT(*) AS count FROM app.application_page WHERE parent_id = ANY($1::int[]) GROUP BY parent_id',
        [ids]
      );
      const unterseiten = (id: number): number =>
        Number(subRes.rows.find((r) => r.parent_id === id)?.count ?? 0);

      // The human's consent (ADR 0169) — only here, because the request should name what
      // really goes along: title, address and the number of subpages. One code per set (BA21).
      const sprache = anfrageSprache(ctx);
      const nenne = (s: (typeof seiten)[number], einzeln: boolean): string => {
        const n = unterseiten(s.id);
        const schluessel = einzeln
          ? n > 0
            ? 'bau.seiteLoeschenUnterseiten'
            : 'bau.seiteLoeschen'
          : n > 0
            ? 'bau.seiteEintragUnterseiten'
            : 'bau.seiteEintrag';
        return text(sprache, schluessel, {
          titel: localizedText(s.title) || s.slug,
          slug: s.slug,
          n,
        });
      };
      const offen = verlangeBestaetigung(ctx, {
        werkzeug: 'delete_page',
        appId,
        ziel: ids.join(','),
        beschreibung:
          seiten.length === 1
            ? nenne(seiten[0]!, true)
            : text(sprache, 'bau.seitenLoeschen', {
                n: seiten.length,
                liste: seiten.map((s) => nenne(s, false)).join('; '),
              }),
      });
      if (offen) return offen;

      // Audit before deleting — afterwards the row (together with the evidence) no longer exists.
      for (const s of seiten) {
        await audit({
          appId,
          username: ctx.username,
          runId: ctx.runId ?? null,
          action: 'delete',
          objectType: 'application_page',
          objectId: s.slug,
          before: { title: s.title, subpages: unterseiten(s.id) },
        });
      }
      // One statement deletes the whole set — atomic without an explicit transaction.
      await pool.query(
        'DELETE FROM app.application_page WHERE id = ANY($1::int[]) AND app_id = $2',
        [ids, appId]
      );
      const ergebnis = seiten.map((s) => ({
        pageId: s.id,
        slug: s.slug,
        subpagesDeleted: unterseiten(s.id),
      }));
      return JSON.stringify(
        ergebnis.length === 1
          ? { deleted: true, ...ergebnis[0] }
          : { deleted: true, pages: ergebnis }
      );
    },
  },
  {
    definition: {
      name: 'set_ui_rules',
      description:
        'REPLACE the UI rules of a page (client-side interaction logic; read the current ones with list_page_elements first and pass the COMPLETE list — this is a full replace). Each rule: { "name": "...", "trigger": { "type": "value_change"|"page_load"|"data_loaded"|"click"|"interval"|"form_submit"|"keyboard"|"custom_event", "sourceRef"?: "<element ref>", "interval"?: ms, "keyCombo"?: "ctrl+s", "eventName"?: "..." }, "conditions": [{ "sourceRef": "<ref>", "operator": "=="|"!="|">"|"<"|"in"|"not_in"|"empty"|"not_empty"|"contains"|"matches_regex"|"role_is"|"row_count", "value": ... }], "conditionLogic"?: "AND"|"OR", "actions": [{ "type": "show"|"hide"|"enable"|"disable"|"set_style"|"set_class"|"set_value"|"set_flow"|"reload_data"|"navigate"|"emit_event"|"scroll_to"|"focus"|"open_modal"|"set_param", "targetRef": "<ref>", "params"?: {...} }] }. An empty rules array removes all rules. App-scoped, audit-logged.',
      input_schema: {
        type: 'object',
        properties: {
          appId: { type: 'number' },
          pageId: { type: 'number' },
          rules: { type: 'array', items: { type: 'object' } },
        },
        required: ['pageId', 'rules'],
      },
    },
    handler: async (input, ctx) => {
      const appId = reqAppId(input, ctx);
      const pageId = typeof input['pageId'] === 'number' ? (input['pageId'] as number) : NaN;
      if (!Number.isInteger(pageId)) {
        throw new AppError(400, 'BAD_REQUEST', 'pageId (number) is required');
      }
      const rules = Array.isArray(input['rules'])
        ? (input['rules'] as Array<Record<string, unknown>>)
        : null;
      if (!rules) throw new AppError(400, 'BAD_REQUEST', 'rules (array) is required');
      // Structure check per rule — at least as strict as the admin PUT (which accepts raw JSON).
      for (const [i, r] of rules.entries()) {
        const trigger = r['trigger'] as Record<string, unknown> | undefined;
        if (
          typeof r['name'] !== 'string' ||
          !(r['name'] as string).trim() ||
          !trigger ||
          typeof trigger !== 'object' ||
          typeof trigger['type'] !== 'string' ||
          !Array.isArray(r['conditions']) ||
          !Array.isArray(r['actions']) ||
          (r['actions'] as unknown[]).length === 0
        ) {
          throw new AppError(
            400,
            'BAD_REQUEST',
            `Rule ${i} is malformed: each rule needs name, trigger.type, conditions[] and at least one action`
          );
        }
      }
      const pageRow = await pool.query(
        'SELECT id FROM app.application_page WHERE id = $1 AND app_id = $2',
        [pageId, appId]
      );
      if (pageRow.rows.length === 0)
        throw new AppError(404, 'PAGE_NOT_FOUND', 'Page not found in this app');

      const beforeCount = await pool.query<{ count: string }>(
        'SELECT COUNT(*) AS count FROM app.application_page_ui_rule WHERE page_id = $1',
        [pageId]
      );
      const client = await pool.connect();
      try {
        await client.query('BEGIN');
        await client.query('DELETE FROM app.application_page_ui_rule WHERE page_id = $1', [pageId]);
        for (let i = 0; i < rules.length; i++) {
          await client.query(
            'INSERT INTO app.application_page_ui_rule (app_id, page_id, rule, sort_order) VALUES ($1, $2, $3, $4)',
            [appId, pageId, JSON.stringify(rules[i]), i]
          );
        }
        await client.query('COMMIT');
      } catch (err) {
        await client.query('ROLLBACK');
        throw err;
      } finally {
        client.release();
      }
      await audit({
        appId,
        username: ctx.username,
        runId: ctx.runId ?? null,
        action: 'update',
        objectType: 'application_page_ui_rule',
        objectId: pageId,
        before: { rules: Number(beforeCount.rows[0]?.count ?? 0) },
        after: { rules: rules.length },
      });
      return JSON.stringify({ saved: rules.length, pageId });
    },
  },
  {
    definition: {
      name: 'generate_crud_page',
      description:
        'PREFER this over hand-assembling for the standard case "list + data entry over ONE collection": generates a working page deterministically from the collection schema — table columns with the right filter types, formats and select options (beyond seven columns the rest give way on narrow screens), an empty-list text, inline editing, deleting as an icon per row and "new row" via the builtin record actions (no extra actions, no hidden pages). form: "list" (default — new row as a draft row in the table), "dialog" (new row in a window — calmer for many fields) or "master-detail" (table to select, form beside it: creates without a selection, edits/deletes the selected row). Optional title and slug (lowercase, digits, hyphens; default: a free slug derived from the collection name; a taken slug is an error). The new page appears in the app menu — give it an `icon` like create_page ("boxicons:<name>"; unknown names are rejected with suggestions); without one the result carries a hint. The result lists alsoShownOn — pages that already show this collection as a table; say so instead of silently creating a second list. Requires a typed schema (define_collection first; 404 without one). To REBUILD an existing page instead of creating a second one, pass `replacePageId`: its elements, layouts and UI rules are replaced, the page itself stays (id, slug, menu place, icon, help; title only if given) — this needs the HUMAN\'s confirmation like a delete (the first call changes nothing). Afterwards refine as usual. Audit-logged.',
      input_schema: {
        type: 'object',
        properties: {
          appId: { type: 'number' },
          collection: { type: 'string' },
          form: { type: 'string', enum: [...CRUD_FORMS] },
          title: { type: 'string' },
          slug: { type: 'string' },
          icon: {
            type: 'string',
            description:
              'Menu icon "boxicons:<name>", e.g. "boxicons:bx-group" — pick one that fits the page (new page only).',
          },
          replacePageId: {
            type: 'number',
            description:
              'Rebuild THIS existing page instead of creating a new one (needs the human confirmation).',
          },
        },
        required: ['collection'],
      },
    },
    handler: async (input, ctx) => {
      const appId = reqAppId(input, ctx);
      const collection = String(input['collection'] ?? '').trim();
      if (!collection) throw new AppError(400, 'BAD_REQUEST', 'collection (string) is required');
      if (input['replacePageId'] !== undefined)
        return ersetzeCrudSeite(input, ctx, appId, collection);
      const parsed = crudPageRequestSchema.safeParse({
        ...(input['form'] !== undefined ? { form: input['form'] } : {}),
        ...(input['title'] !== undefined ? { title: input['title'] } : {}),
        ...(input['slug'] !== undefined ? { slug: input['slug'] } : {}),
      });
      if (!parsed.success) {
        throw new AppError(
          400,
          'VALIDATION_ERROR',
          `Invalid input: ${parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`
        );
      }
      // Menu icon as with create_page (ADR 0480/0491) — checked before writing, never guessed.
      const icon = menueIconAusEingabe(input);
      // Read first what already exists: the agent should be able to name a second list.
      const { existing } = await proposeCrudPage(appId, collection);
      const created = await generateCrudPage(appId, collection, {
        ...parsed.data,
        sprache: await spracheVon(ctx.username),
        ...(icon ? { icon } : {}),
      });
      await audit({
        appId,
        username: ctx.username,
        runId: ctx.runId ?? null,
        action: 'create',
        objectType: 'application_page',
        objectId: created.pageId,
        after: {
          crudFor: collection,
          slug: created.slug,
          form: created.form,
          ...(icon ? { icon } : {}),
        },
      });
      return JSON.stringify({
        created: true,
        ...created,
        alsoShownOn: existing,
        // The same reminder as create_page (ADR 0480): without an icon only the way, none guessed.
        ...(icon ? {} : { menuIcon: CREATE_PAGE_MENUE_HINWEIS }),
      });
    },
  },
  {
    definition: {
      name: 'scaffold_from_template',
      description:
        'Create a NEW app from a template in the library (find one with list_app_templates). Optional slug for the new app. Returns the new appId + slug — IMPORTANT: your tool context stays on the CURRENT app; pass the returned appId explicitly to work on the new one. Audit-logged.',
      input_schema: {
        type: 'object',
        properties: {
          templateId: { type: 'number' },
          slug: { type: 'string', description: 'Optional slug for the new app.' },
        },
        required: ['templateId'],
      },
    },
    handler: async (input, ctx) => {
      const templateId =
        typeof input['templateId'] === 'number' ? (input['templateId'] as number) : NaN;
      if (!Number.isInteger(templateId)) {
        throw new AppError(400, 'BAD_REQUEST', 'templateId (number) is required');
      }
      const slug =
        typeof input['slug'] === 'string' && (input['slug'] as string).trim()
          ? (input['slug'] as string).trim()
          : undefined;
      const found = await pool.query<{ bundle: unknown }>(
        'SELECT bundle FROM app.app_template WHERE id = $1',
        [templateId]
      );
      const row = found.rows[0];
      if (!row) throw new AppError(404, 'TEMPLATE_NOT_FOUND', 'Template not found');
      // Data model and sample rows in the language of the person the agent works for (AP5d).
      const bundle = await vorlageAlsAppBuendel(row.bundle, () => spracheVon(ctx.username));
      const created = await importApp(bundle, {
        ...(slug ? { slug } : {}),
        username: ctx.username,
      });
      await audit({
        appId: created.appId,
        username: ctx.username,
        runId: ctx.runId ?? null,
        action: 'instantiate_template',
        objectType: 'application',
        objectId: created.appId,
        after: {
          templateId,
          slug: created.slug,
          deactivated: created.deactivated,
          ...(created.schemaRewrite ? { schemaRewrite: created.schemaRewrite } : {}),
          ...(created.pathRewrite ? { pathRewrite: created.pathRewrite } : {}),
        },
      });
      return JSON.stringify({
        created: true,
        appId: created.appId,
        slug: created.slug,
        // "Import = inactive" (ADR 0174): what is here a human switches on — not the agent.
        deactivated: created.deactivated,
        note: 'New app created. Pass this appId explicitly to subsequent tools to work on it. Objects listed under "deactivated" stay off until an admin reviews and enables them; "sample_row" and "sample_value" there are sample data that did not fit and was left out — nothing to enable.',
      });
    },
  },
  // ── Variables & reports (B8, ADR 0087) — parity with the admin UI, same gates ───────────────
  {
    definition: {
      name: 'set_variable',
      description:
        'Set (create or update) ONE app variable — resolvable as ${app.<KEY>} in data sources, tokens and steps. Runs through the same full-replace path as the admin UI (validated set, version snapshot in the same transaction). Keys are uppercase identifiers by convention. Audit-logged.',
      input_schema: {
        type: 'object',
        properties: {
          appId: { type: 'number' },
          key: { type: 'string' },
          value: { type: 'string' },
          description: { type: 'string' },
        },
        required: ['key', 'value'],
      },
    },
    handler: async (input, ctx) =>
      replaceVariableSet(input, ctx, (variables) => {
        const key = String(input['key'] ?? '').trim();
        if (!key) throw new AppError(400, 'BAD_REQUEST', 'key (string) is required');
        const value = String(input['value'] ?? '');
        const description =
          typeof input['description'] === 'string' ? (input['description'] as string) : undefined;
        const existing = variables.findIndex((v) => v.key === key);
        const next = [...variables];
        const entry = {
          key,
          value,
          ...(description !== undefined
            ? { description }
            : existing >= 0 && variables[existing]!.description
              ? { description: variables[existing]!.description }
              : {}),
        };
        if (existing >= 0) next[existing] = entry;
        else next.push(entry);
        return { next, result: { set: true, key, created: existing < 0 } };
      }),
  },
  {
    definition: {
      name: 'delete_variable',
      description:
        'Remove ONE app variable. ' +
        CONFIRMATION_NOTE +
        ' Check find_usages(kind: "variable") BEFORE — tokens ${app.<KEY>} referencing it would resolve to nothing. Same full-replace path as the admin UI (version snapshot). Audit-logged.',
      input_schema: {
        type: 'object',
        properties: { appId: { type: 'number' }, key: { type: 'string' } },
        required: ['key'],
      },
    },
    handler: async (input, ctx) =>
      replaceVariableSet(input, ctx, (variables) => {
        const key = String(input['key'] ?? '').trim();
        if (!key) throw new AppError(400, 'BAD_REQUEST', 'key (string) is required');
        if (!variables.some((v) => v.key === key)) {
          throw new AppError(404, 'NOT_FOUND', `Variable "${key}" not found in this app`);
        }
        const offen = verlangeBestaetigung(ctx, {
          werkzeug: 'delete_variable',
          appId: reqAppId(input, ctx),
          ziel: key,
          beschreibung: text(anfrageSprache(ctx), 'bau.variableEntfernen', { key }),
        });
        if (offen) return { pending: offen };
        return { next: variables.filter((v) => v.key !== key), result: { deleted: true, key } };
      }),
  },
  {
    definition: {
      name: 'create_report',
      description:
        'Create a report template (printable/PDF view over app data). `config` is { page?, blocks: [...] } — validated against the same schema as the admin UI; use get_config_help with scope "report_block.<type>" for block shapes. Returns the reportId. Audit-logged.',
      input_schema: {
        type: 'object',
        properties: {
          appId: { type: 'number' },
          name: { type: 'string' },
          description: { type: 'string' },
          config: { type: 'object', description: 'Report config { page?, blocks: [...] }.' },
        },
        required: ['name', 'config'],
      },
    },
    handler: async (input, ctx) => {
      const appId = reqAppId(input, ctx);
      const name = String(input['name'] ?? '').trim();
      if (!name) throw new AppError(400, 'BAD_REQUEST', 'name (string) is required');
      const parsed = reportConfigSchema.safeParse(input['config'] ?? {});
      if (!parsed.success) {
        const issue = parsed.error.issues[0];
        throw new AppError(
          400,
          'BAD_REQUEST',
          `Invalid report config: ${issue ? `${issue.path.join('.') || 'config'} ${issue.message}` : 'validation failed'}`
        );
      }
      // An operation as the source of a report block: reading only (ADR 0443, acceptance K1).
      await assertOperationSourcesResolvable(
        quellenDerElemente([{ ref_name: name, config: parsed.data }]),
        appId
      );
      const postOffen = verlangeFreiePostBestaetigung(ctx, appId, 'create_report', parsed.data);
      if (postOffen) return postOffen;
      await assertBerichtsQuellenFuerAgent(parsed.data, null, appId, 'create_report');
      try {
        const res = await pool.query<{ id: number }>(
          `INSERT INTO app.application_report (app_id, name, description, config, created_by)
           VALUES ($1, $2, $3, $4, $5) RETURNING id`,
          [
            appId,
            name,
            (input['description'] as string | undefined) ?? null,
            JSON.stringify(parsed.data),
            ctx.username,
          ]
        );
        const id = res.rows[0]!.id;
        await audit({
          appId,
          username: ctx.username,
          runId: ctx.runId ?? null,
          action: 'create',
          objectType: 'application_report',
          objectId: id,
          after: { name },
        });
        return JSON.stringify({ created: true, reportId: id, name });
      } catch (err) {
        if (isUniqueViolation(err)) {
          throw new AppError(
            409,
            'CONFLICT',
            `A report named "${name}" already exists in this app`
          );
        }
        throw err;
      }
    },
  },
  {
    definition: {
      name: 'update_report',
      description:
        'Edit an EXISTING report template: `config` REPLACES the whole report config (read the current one with get_report first and pass it back changed — same schema gate as create_report); `name`/`description` rename it; `isActive: false` deactivates it. App-scoped, audit-logged.',
      input_schema: {
        type: 'object',
        properties: {
          appId: { type: 'number' },
          reportId: { type: 'number' },
          name: { type: 'string' },
          description: { type: 'string' },
          config: { type: 'object' },
          isActive: { type: 'boolean' },
        },
        required: ['reportId'],
      },
    },
    handler: async (input, ctx) => {
      const appId = reqAppId(input, ctx);
      const reportId = typeof input['reportId'] === 'number' ? (input['reportId'] as number) : NaN;
      if (!Number.isInteger(reportId)) {
        throw new AppError(400, 'BAD_REQUEST', 'reportId (number) is required');
      }
      const cur = await pool.query<{
        name: string;
        description: string | null;
        config: unknown;
        is_active: boolean;
      }>(
        'SELECT name, description, config, is_active FROM app.application_report WHERE id = $1 AND app_id = $2',
        [reportId, appId]
      );
      const before = cur.rows[0];
      if (!before) throw new AppError(404, 'NOT_FOUND', 'Report not found in this app');

      let nextConfig = before.config;
      if (input['config'] !== undefined) {
        const parsed = reportConfigSchema.safeParse(input['config']);
        if (!parsed.success) {
          const issue = parsed.error.issues[0];
          throw new AppError(
            400,
            'BAD_REQUEST',
            `Invalid report config: ${issue ? `${issue.path.join('.') || 'config'} ${issue.message}` : 'validation failed'}`
          );
        }
        nextConfig = parsed.data;
        await assertOperationSourcesResolvable(
          quellenDerElemente([{ ref_name: before.name, config: parsed.data }]),
          appId
        );
        const postOffen = verlangeFreiePostBestaetigung(
          ctx,
          appId,
          'update_report',
          parsed.data,
          before.config
        );
        if (postOffen) return postOffen;
        await assertBerichtsQuellenFuerAgent(parsed.data, before.config, appId, 'update_report');
      }
      const nextName =
        typeof input['name'] === 'string' && (input['name'] as string).trim()
          ? (input['name'] as string).trim()
          : before.name;
      const nextDescription =
        typeof input['description'] === 'string'
          ? (input['description'] as string)
          : before.description;
      const nextActive =
        typeof input['isActive'] === 'boolean' ? (input['isActive'] as boolean) : before.is_active;

      await pool.query(
        `UPDATE app.application_report
            SET name = $1, description = $2, config = $3, is_active = $4, updated_at = NOW()
          WHERE id = $5 AND app_id = $6`,
        [nextName, nextDescription, JSON.stringify(nextConfig), nextActive, reportId, appId]
      );
      await audit({
        appId,
        username: ctx.username,
        runId: ctx.runId ?? null,
        action: 'update',
        objectType: 'application_report',
        objectId: reportId,
        before: { name: before.name, isActive: before.is_active },
        after: {
          name: nextName,
          isActive: nextActive,
          configReplaced: input['config'] !== undefined,
        },
      });
      return JSON.stringify({ updated: true, reportId });
    },
  },
  {
    definition: {
      name: 'get_app_template',
      description:
        "Inspect ONE template from the library BEFORE scaffolding: without pageSlug it returns the derived preview (pages with their element types, collections, sample-record count, layout sketch) plus the template's theme; with pageSlug it returns that page's full elements (type, ref, config, dataSource — capped) as a concrete reference to copy patterns from. Working mode for NEW apps: pick the CLOSEST template (list_app_templates), inspect it here, scaffold_from_template, then adapt — instead of filling a blank page. Read-only.",
      input_schema: {
        type: 'object',
        properties: {
          templateId: { type: 'number' },
          pageSlug: {
            type: 'string',
            description: 'Optional: drill into ONE page of the template.',
          },
        },
        required: ['templateId'],
      },
    },
    handler: async (input, ctx) => {
      const templateId =
        typeof input['templateId'] === 'number' ? (input['templateId'] as number) : NaN;
      if (!Number.isInteger(templateId)) {
        throw new AppError(400, 'BAD_REQUEST', 'templateId (number) is required');
      }
      const res = await pool.query<{
        name: string;
        description: string | null;
        category: string;
        bundle: unknown;
      }>('SELECT name, description, category, bundle FROM app.app_template WHERE id = $1', [
        templateId,
      ]);
      const row = res.rows[0];
      if (!row) throw new AppError(404, 'TEMPLATE_NOT_FOUND', 'Template not found');
      // The app that `scaffold_from_template` would create for this person: its values and messages in
      // their language (ADR 0640) — a filter copied from here matches the rows there.
      const bundle = await vorlageAlsAppBuendel(row.bundle, () => spracheVon(ctx.username));

      const pageSlug =
        typeof input['pageSlug'] === 'string' && (input['pageSlug'] as string).trim()
          ? (input['pageSlug'] as string).trim()
          : null;
      if (pageSlug) {
        const page = bundle.pages.find((pg) => pg.slug === pageSlug);
        if (!page) {
          throw new AppError(404, 'PAGE_NOT_FOUND', `Template has no page "${pageSlug}"`);
        }
        return JSON.stringify({
          name: row.name,
          page: {
            slug: page.slug,
            meta: page.meta ?? {},
            elements: page.elements.map((el) => ({
              type: el.element_type,
              ref: el.ref_name ?? null,
              config: capJson(el.config ?? {}, 800),
              dataSource: capJson(el.data_source ?? null, 400),
            })),
            uiRules: (page.uiRules ?? []).length,
          },
        });
      }
      const meta = (bundle.application.meta ?? {}) as Record<string, unknown>;
      return JSON.stringify({
        name: row.name,
        description: row.description,
        category: row.category,
        theme: capJson(meta['theme'] ?? null, 400),
        preview: capJson(buildTemplatePreview(bundle), 3000),
      });
    },
  },
];

/**
 * A page title or page help from a tool input: a string, or an `$i18n` node for a page in several
 * languages (ADR 0026). Checked against the page meta schema and kept as it is — `String()` would
 * store a translated title as "[object Object]". `null` = not given; a title is trimmed.
 */
function seitenText(raw: unknown, feld: 'title' | 'help'): LocalizableText | null {
  if (raw === undefined || raw === null) return null;
  if (typeof raw === 'string' && feld === 'title') return raw.trim();
  const parsed = (feld === 'title' ? pageTitleSchema : pageHelpSchema).safeParse(raw);
  if (!parsed.success) {
    throw new AppError(
      400,
      'BAD_REQUEST',
      `${feld} must be a string or {"$i18n": {"de": "…", "en": "…"}}` +
        (feld === 'help' ? ' (at most 20000 characters per language)' : '')
    );
  }
  return parsed.data;
}

/**
 * The diagnostic tools (ADR 0146) are attached as a block of their own instead of being scattered
 * into the 3000 lines above: they are a closed capability — the assistant sees what the admin
 * sees — and their file explains them in context.
 */
AGENT_TOOLS.push(...DIAGNOSTIC_TOOLS);

/**
 * The data tools (ADR 0252): change records and run actions — tiered by risk,
 * reversible per run (ADR 0251). A block of its own for the same reason as the diagnostics.
 */
AGENT_TOOLS.push(...DATEN_TOOLS);

/** Read connectors via their reading operations (ADR 0446) — a block of its own like the data tools. */
AGENT_TOOLS.push(...CONNECTOR_LESE_TOOLS);

/**
 * The build tools (ADR 0285/0286): read reports and set the navigation — what the assistant
 * before only searched for via `query_database` (in vain) or could not do at all.
 */
AGENT_TOOLS.push(...AUFBAU_TOOLS);

/**
 * Roles and page permissions (ADR 0333): read, set page permission, create app roles — persons
 * are still assigned by the human.
 */
AGENT_TOOLS.push(...RECHTE_TOOLS);

/**
 * The look at the rendered page (ADR 0396): the assistant sees what it has built.
 */
AGENT_TOOLS.push(...BLICK_TOOLS);

/**
 * Read and maintain a connector's operations, search API descriptions via the server's index
 * and fetch proposals (ADR 0444).
 */
AGENT_TOOLS.push(...OPERATION_TOOLS);
AGENT_TOOLS.push(...VORLAGEN_TOOLS);

/**
 * Asks for consent to switch a connector live (ADR 0353) — shared by
 * `set_http_connector_active` and `scaffold_http_connector` with `activate: true` (ADR 0374). The code
 * binds to the content as it stands **in the database**: if the connector changes after the
 * follow-up question, the consent no longer holds — the human agreed to a different address.
 */
async function aktivierungAnfordern(
  ctx: AgentToolContext,
  appId: number,
  ziel: { id: number; name: string; config: unknown; secret_ref: string | null }
): Promise<{ offen: string | null; warnings: string[] }> {
  const [eigene, globale] = await Promise.all([listSecrets(appId), listSecrets(null)]);
  const befund = aktivierungsBefund(
    ziel,
    new Set(eigene.map((s) => s.key)),
    new Set(globale.map((s) => s.key))
  );
  const offen = verlangeBestaetigung(ctx, {
    werkzeug: 'set_http_connector_active',
    appId,
    ziel: `${ziel.id}\n${kanonisch(ziel.config)}\n${ziel.secret_ref ?? ''}`,
    wort: 'AKTIVIEREN',
    beschreibung: befund.beschreibung,
  });
  return { offen, warnings: befund.warnings };
}

/**
 * What a start (`""`) of a status chain costs, in the response of `define_collection` (ADR 0407):
 * it also rejects creating and importing records that are already further along. The tool's
 * description says that, but had no effect — in the test bench (FR5) the assistant set `"": ["entwurf"]`
 * next to a `lock` on "versandt" (sent). What is to apply belongs in the last text before the next turn
 * (ADR 0122), hence here with the value that is now rejected.
 */
function anfangsHinweise(schema: CollectionSchemaInput): string[] {
  return Object.entries(schema.transitions ?? {}).flatMap(([feld, kette]) => {
    const anfang = kette[''] ?? [];
    if (anfang.length === 0) return [];
    const optionen = schema.fields.find((f) => f.name === feld)?.options ?? [];
    const abgewiesen = optionen.filter((o) => !anfang.includes(o));
    if (abgewiesen.length === 0) return [];
    return [
      `transitions.${feld}[""] = ${JSON.stringify(anfang)}: a record can now only be CREATED or ` +
        `IMPORTED with ${feld} ${anfang.map((a) => `"${a}"`).join(' or ')} — one that is already ` +
        `${abgewiesen.map((a) => `"${a}"`).join(' or ')} is refused. Keep this only if the task ` +
        `says how a record begins; otherwise call define_collection again with the same input ` +
        `without the "" key.`,
    ];
  });
}

/** Start and end fields as appointments, bookings and assignments name them. */
const BEGINN = /^(beginn|start|von|anfang|starts?_at|zeit_von|datum_von)$/;
const ENDE = /^(ende|end|bis|ends?_at|zeit_bis|datum_bis)$/;

/**
 * Note in the response when a table looks like a calendar and carries no rule against
 * overlap (ADR 0412). The tool's description alone has no effect (ADR 0122): in
 * the Physio demo the assistant built the double booking into an action that protected only its own path.
 */
export function zeitraumHinweise(schema: CollectionSchemaInput): string[] {
  const zeit = schema.fields.filter((f) => f.type === 'date' || f.type === 'datetime');
  const start = zeit.find((f) => BEGINN.test(f.name));
  const ende = zeit.find((f) => ENDE.test(f.name) && f.type === start?.type);
  if (!start || !ende) return [];
  if ((schema.groupRules ?? []).some((r) => r.kind === 'no_overlap')) return [];
  return [
    `${start.name}/${ende.name} look like bookings. If a person, room or device must never be booked ` +
      `twice at the same time, add groupRules [{ "kind": "no_overlap", "groupBy": ["<field>"], ` +
      `"start": "${start.name}", "end": "${ende.name}", … }] — the database then refuses a double ` +
      `booking on every path (form, calendar, import, action). A check inside an action protects only that action.`,
  ];
}

/**
 * Note when a table points to a locking table and does not itself lock with it
 * (GL6, ADR 0501): that is what line items look like. Without `parentLock` a row could be appended to an
 * issued invoice — the assistant had locked a status copy in the line items, and
 * a new row never starts locked. A note, not a rule: not every reference is a line item.
 */
export async function elternSperreHinweise(
  appId: number,
  schema: CollectionSchemaInput
): Promise<string[]> {
  if (schema.parentLock) return [];
  const verweise = schema.fields.filter((f) => f.type === 'reference' && f.reference?.collection);
  if (verweise.length === 0) return [];
  const ziele = await pool.query<{ collection: string }>(
    `SELECT collection FROM app.application_record_schema
      WHERE app_id = $1 AND collection = ANY($2::text[]) AND jsonb_typeof(meta->'lock') = 'object'`,
    [appId, verweise.map((f) => f.reference!.collection)]
  );
  const festschreibend = new Set(ziele.rows.map((r) => r.collection));
  return verweise
    .filter((f) => festschreibend.has(f.reference!.collection))
    .map(
      (f) =>
        `'${f.name}' points to '${f.reference!.collection}', which locks its records (lock). If these ` +
        `rows are its lines/positions, add parentLock: { "via": "${f.name}" } — the database then refuses ` +
        `adding, changing or deleting a line of a locked '${f.reference!.collection}' on every path. A ` +
        `lock on a status copy in the lines does not stop a NEW line.`
    );
}

/**
 * Ref names that a token can reach: `${page.elements.<name>}` and `[data-ref]` know only
 * letters, digits and `_` (ADR 0374). A hyphen or space would silently break every reference.
 */
const REF_NAME_FORM = /^[A-Za-z][A-Za-z0-9_]{0,62}$/;

function pruefeRefName(name: string): void {
  if (!REF_NAME_FORM.test(name)) {
    throw new AppError(
      400,
      'BAD_REQUEST',
      `refName "${name}" is invalid — use letters, digits and _ (start with a letter, max 63), e.g. "isbn_scan"`
    );
  }
}
