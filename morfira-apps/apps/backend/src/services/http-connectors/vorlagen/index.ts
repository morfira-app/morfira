import {
  connectorTemplateSchema,
  fillConnectorTemplate,
  vergleicheVerbindung,
  type VerbindungsAenderung,
  secretNameOf,
  vergleicheOperationen,
  vorlageAusConnector,
  type ConnectorTemplate,
  type ConnectorTemplateBefund,
  type ExportHinweis,
  type FillConnectorTemplateInput,
  type OperationsVergleich,
} from '@morfira/zod-schemas';

import jiraCloud from './werk/jira-cloud.json' with { type: 'json' };
import microsoftGraph from './werk/microsoft-graph.json' with { type: 'json' };
import { pool } from '../../../db/pool.js';
import { AppError } from '../../../middleware/error-handler.js';
import { logger } from '../../../logger.js';
import { logAudit } from '../../audit-service.js';
import { loadGlobalSecretKeys, ohneLeseBestaetigung } from '../../app-transfer.js';
import {
  httpConnectorDeactivationReasons,
  httpConnectorVorschau,
  mitLautDatei,
  type ImportDeactivationReason,
  type ImportPreview,
} from '../../import-vertrauen.js';
import {
  skillVorlagenAktiv,
  vorlagePruefen,
  type SkillAngabe,
  type SkillVorlage,
} from './skill-vorlagen.js';

/**
 * **Connector templates** (ADR 0447): factory and as a file. A template is a **special case of the
 * import**, with no way around it — the same calculation for “inactive” (`httpConnectorDeactivationReasons`,
 * ADR 0174/0444 § 10), the same preview per connector (`httpConnectorVorschau`), the same removal of the
 * read confirmation. Unlike a bundle, a connector from a template **always** arrives inactive,
 * also from the factory: the operator first enters references and checks, then enables it.
 *
 * **Factory means only what ships with the product** — decided by the identifier **and** the content of the
 * shipped file, never by a statement in an uploaded file. A file with the same
 * identifier as a factory template stays foreign.
 *
 * A connector created from a template belongs to the operator afterwards: no update touches it
 * (factory templates are read only on creation). A newer version is adopted deliberately — the
 * preview compares the operations with an existing connector (`vergleichMit`).
 */

/**
 * **Trust** of a template: `werk` only for what ships with the product; everything else is `fremd` — a
 * file **and** a template from a skill (ADR 0449 § 2: the skill mechanism has no foundation today
 * that would carry more). Where it concretely comes from is stated by `VorlagenUrsprung` — for display,
 * never for a decision.
 */
export type VorlagenHerkunft = 'werk' | 'fremd';

/** Where a template comes from — for display, audit and the origin on the connector. */
export type VorlagenUrsprung =
  | { art: 'werk' }
  | { art: 'datei' }
  | { art: 'skill'; skill: Pick<SkillAngabe, 'id' | 'key' | 'name' | 'version' | 'source'> };

/**
 * What is recorded on the connector about its origin (column `herkunft`, migration 267, ADR 0449):
 * kind, identifier, title and version of the template, for a skill its identifier, name and version. Small
 * on purpose — the template itself is not in it; “newer version” compares against the current one.
 */
export interface ConnectorHerkunft {
  art: 'werk' | 'datei' | 'skill';
  vorlage: string;
  titel: string;
  stand: string;
  /**
   * `id`: the row of the skill at installation — a skill of the same identifier installed again later
   * is a different one (K2). `source`: `agent` if the assistant drafted the version (M3).
   */
  skill?: { id: number; key: string; name: string; version: string; source: string };
}

const WERK_ROH: readonly unknown[] = [jiraCloud, microsoftGraph];

let werkCache: ConnectorTemplate[] | null = null;

/** The factory templates, validated. An invalid one is missing from the list (and turns the guard red). */
export function werksVorlagen(): ConnectorTemplate[] {
  if (werkCache) return werkCache;
  const out: ConnectorTemplate[] = [];
  for (const roh of WERK_ROH) {
    const r = connectorTemplateSchema.safeParse(roh);
    if (r.success) out.push(r.data);
    else
      logger.error(
        { key: (roh as { key?: unknown })?.key, issue: r.error.issues[0] },
        'Werksvorlage ungültig — nicht angeboten'
      );
  }
  werkCache = out;
  return out;
}

export function werksVorlage(key: string): ConnectorTemplate | undefined {
  return werksVorlagen().find((t) => t.key === key);
}

/** Read a template from a file — foreign, no matter what it says about itself. */
export function vorlageLesen(roh: unknown): ConnectorTemplate {
  const r = vorlagePruefen(roh);
  if (r.ok) return r.template;
  if (r.befunde[0]?.code === 'notTemplate')
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'Not a Morfira connector template (expected "format": "morfira-connector-template")',
      { vorlageFehler: r.befunde }
    );
  throw new AppError(
    400,
    'IMPORT_FAILED',
    `Connector template rejected: ${r.befunde
      .slice(0, 3)
      .map((b) => `${b.path.join('.')}: ${b.message}`)
      .join('; ')}`,
    { vorlageFehler: r.befunde }
  );
}

/**
 * Where the template comes from: factory (identifier), a file (content from the human) or an **active**
 * skill (identifier of the skill and of the template — the content is read here from the manifest, never
 * taken from the request).
 */
export type VorlagenQuelle =
  | { werk: string }
  | { datei: unknown }
  | { skill: string; vorlage: string };

/** The template for a source together with trust and origin. */
export async function vorlageAus(quelle: VorlagenQuelle): Promise<{
  template: ConnectorTemplate;
  herkunft: VorlagenHerkunft;
  ursprung: VorlagenUrsprung;
}> {
  if ('werk' in quelle) {
    const t = werksVorlage(quelle.werk);
    if (!t) throw new AppError(404, 'NOT_FOUND', `No connector template "${quelle.werk}"`);
    return { template: t, herkunft: 'werk', ursprung: { art: 'werk' } };
  }
  if ('skill' in quelle) {
    const e = (await skillVorlagenAktiv()).find(
      (x) => x.skill.key === quelle.skill && x.key === quelle.vorlage
    );
    if (!e)
      throw new AppError(
        404,
        'CONNECTOR_TEMPLATE_GONE',
        `No connector template "${quelle.vorlage}" in an active skill "${quelle.skill}"`
      );
    // It is checked on loading — a template that does not pass the format (today) creates nothing.
    if (!e.template)
      throw new AppError(
        400,
        'IMPORT_FAILED',
        `Connector template rejected: ${e.befunde
          .slice(0, 3)
          .map((b) => `${b.path.join('.')}: ${b.message}`)
          .join('; ')}`,
        { vorlageFehler: e.befunde }
      );
    return {
      template: e.template,
      herkunft: 'fremd',
      ursprung: { art: 'skill', skill: skillKurz(e.skill) },
    };
  }
  return { template: vorlageLesen(quelle.datei), herkunft: 'fremd', ursprung: { art: 'datei' } };
}

function skillKurz(
  s: SkillAngabe
): Pick<SkillAngabe, 'id' | 'key' | 'name' | 'version' | 'source'> {
  return { id: s.id, key: s.key, name: s.name, version: s.version, source: s.source };
}

/** An entry of the “From template” selection: head of the template, plus trust and origin. */
export type VorlagenAuswahlEintrag = ReturnType<typeof vorlagenKopf> & {
  herkunft: VorlagenHerkunft;
  ursprung: VorlagenUrsprung;
};

/** A skill template that is not offered — with a reason (not silently discarded). */
export interface UngueltigeSkillVorlage {
  skill: Pick<SkillAngabe, 'key' | 'name' | 'version'>;
  key: string | null;
  title: string | null;
  befunde: SkillVorlage['befunde'];
}

/**
 * The “From template” selection: factory, then the valid templates of active skills (foreign). Invalid
 * skill templates are missing from the selection and are listed next to it with a reason (ADR 0449 § 4).
 */
export async function vorlagenAuswahl(): Promise<{
  data: VorlagenAuswahlEintrag[];
  ungueltig: UngueltigeSkillVorlage[];
}> {
  const skill = await skillVorlagenAktiv();
  return {
    data: [
      ...werksVorlagen().map((t) => ({
        ...vorlagenKopf(t),
        herkunft: 'werk' as const,
        ursprung: { art: 'werk' as const },
      })),
      ...skill
        .filter((e) => e.template !== null)
        .map((e) => ({
          ...vorlagenKopf(e.template!),
          herkunft: 'fremd' as const,
          ursprung: { art: 'skill' as const, skill: skillKurz(e.skill) },
        })),
    ],
    ungueltig: skill
      .filter((e) => e.template === null)
      .map((e) => ({
        skill: { key: e.skill.key, name: e.skill.name, version: e.skill.version },
        key: e.key,
        title: e.title,
        befunde: e.befunde,
      })),
  };
}

/** What the “From template” selection shows — without a descriptor. */
export function vorlagenKopf(t: ConnectorTemplate) {
  return {
    key: t.key,
    title: t.title,
    summary: t.summary,
    ...(t.description ? { description: t.description } : {}),
    ...(t.provider ? { provider: t.provider } : {}),
    tags: t.tags ?? [],
    stand: t.stand,
    verification: t.verification,
    sources: t.sources,
    setup: t.setup,
    limits: t.limits,
    ...(t.docs ? { docs: t.docs } : {}),
    placeholders: t.placeholders,
    authVariants: (t.authVariants ?? []).map((v) => ({
      key: v.key,
      label: v.label,
      ...(v.description ? { description: v.description } : {}),
      kind: typeof v.auth['kind'] === 'string' ? v.auth['kind'] : '',
    })),
    operationCount: Array.isArray(t.connector.config['operations'])
      ? (t.connector.config['operations'] as unknown[]).length
      : 0,
    operationNotes: t.operationNotes ?? {},
  };
}

export interface VorlagenVorschau {
  herkunft: VorlagenHerkunft;
  ursprung: VorlagenUrsprung;
  template: ReturnType<typeof vorlagenKopf>;
  /** Filled in? Missing values and findings per placeholder. */
  fill: {
    ok: boolean;
    name: string;
    needed: string[];
    missing: string[];
    befunde: ConnectorTemplateBefund[];
  };
  /** The connector as the import preview shows it (target, token/authorization URL, operations). */
  connector: ImportPreview['connectors'][number];
  /** Why it arrives inactive (the same calculation as the file import) — it always arrives inactive. */
  reasons: ImportDeactivationReason[];
  nameTaken: boolean;
  /**
   * The hosts the connector talks to — from the **parsed** finished URL, not from the
   * text (K1): base, token, authorization, revocation URL. Only if everything is filled in.
   */
  hosts: Array<{ feld: string; host: string }>;
  /** Secrets whose names are entered but which do not exist here (yet) (K4). */
  fehlendeGeheimnisse: string[];
  /**
   * Comparison with an existing connector (“newer version”): operations **and** connection —
   * URLs, auth kind, headers, internal network, pass-through; important things first (M2).
   */
  vergleich?: OperationsVergleich & { mit: string; verbindung: VerbindungsAenderung[] };
}

/** Hosts of the URLs of a finished connector — parsed. */
function rechnerVon(config: Record<string, unknown>): Array<{ feld: string; host: string }> {
  const out: Array<{ feld: string; host: string }> = [];
  const auth = (config['auth'] ?? {}) as Record<string, unknown>;
  const felder: Array<[string, unknown]> = [
    ['baseUrl', config['baseUrl']],
    ...['tokenUrl', 'authorizeUrl', 'revocationUrl', 'issuer'].map(
      (k) => [k, auth[k]] as [string, unknown]
    ),
  ];
  for (const [feld, v] of felder) {
    if (typeof v !== 'string') continue;
    try {
      out.push({ feld, host: new URL(v).host });
    } catch {
      /* invalid — the schema has already rejected it */
    }
  }
  return out;
}

/** Names of the secret references (`${secret:db:…}`) in the auth that do not exist in the scope. */
async function fehlendeGeheimnisse(
  config: Record<string, unknown>,
  appId: number | null
): Promise<string[]> {
  const auth = (config['auth'] ?? {}) as Record<string, unknown>;
  const namen = Object.values(auth)
    .filter((v): v is string => typeof v === 'string')
    .map((v) => secretNameOf(v))
    .filter((n): n is string => n !== null);
  if (namen.length === 0) return [];
  // Like the resolution: a secret of the app, otherwise an instance-wide one.
  const r = await pool.query<{ key: string }>(
    appId === null
      ? 'SELECT key FROM app.application_secret WHERE app_id IS NULL AND key = ANY($1)'
      : 'SELECT key FROM app.application_secret WHERE (app_id = $2 OR app_id IS NULL) AND key = ANY($1)',
    appId === null ? [namen] : [namen, appId]
  );
  const da = new Set(r.rows.map((x) => x.key));
  return [...new Set(namen.filter((n) => !da.has(n)))];
}

/** The configuration the preview shows: filled in, otherwise the template with its placeholders. */
function vorschauKonfig(
  t: ConnectorTemplate,
  variant: string | undefined,
  gefuellt: Record<string, unknown> | undefined
): Record<string, unknown> {
  if (gefuellt) return gefuellt;
  const v = (t.authVariants ?? []).find((x) => x.key === variant) ?? t.authVariants?.[0];
  return v ? { ...t.connector.config, auth: v.auth } : t.connector.config;
}

async function nameVergeben(appId: number | null, name: string): Promise<boolean> {
  const r = await pool.query(
    appId === null
      ? 'SELECT 1 FROM app.application_http_connector WHERE app_id IS NULL AND name = $1'
      : 'SELECT 1 FROM app.application_http_connector WHERE app_id = $2 AND name = $1',
    appId === null ? [name] : [name, appId]
  );
  return (r.rowCount ?? 0) > 0;
}

/** An existing connector in the same scope (the app's own or instance-wide) — for the comparison. */
async function connectorImBereich(
  appId: number | null,
  id: number
): Promise<{ name: string; config: Record<string, unknown> } | null> {
  const r = await pool.query<{ name: string; config: Record<string, unknown> }>(
    appId === null
      ? 'SELECT name, config FROM app.application_http_connector WHERE id = $1 AND app_id IS NULL'
      : 'SELECT name, config FROM app.application_http_connector WHERE id = $1 AND (app_id = $2 OR app_id IS NULL)',
    appId === null ? [id] : [id, appId]
  );
  return r.rows[0] ?? null;
}

export async function vorlagenVorschau(
  quelle: VorlagenQuelle,
  input: FillConnectorTemplateInput & { vergleichMit?: number },
  ctx: { appId: number | null }
): Promise<VorlagenVorschau> {
  const { template, herkunft, ursprung } = await vorlageAus(quelle);
  const fill = fillConnectorTemplate(template, input);
  const roh = vorschauKonfig(template, input.variant, fill.config as Record<string, unknown>);
  // What creating marks is already shown by the preview (K6): foreign fetch recommendations “according to the file”.
  const config = herkunft === 'fremd' ? mitLautDatei(roh) : roh;
  const keys = await loadGlobalSecretKeys();
  const out: VorlagenVorschau = {
    herkunft,
    ursprung,
    template: vorlagenKopf(template),
    fill: {
      ok: fill.ok,
      name: fill.name,
      needed: fill.needed,
      missing: fill.missing,
      befunde: fill.befunde,
    },
    connector: httpConnectorVorschau({ name: fill.name, config }, keys),
    reasons: httpConnectorDeactivationReasons({ config }, keys),
    nameTaken: await nameVergeben(ctx.appId, fill.name),
    hosts: fill.ok ? rechnerVon(config) : [],
    fehlendeGeheimnisse: fill.ok ? await fehlendeGeheimnisse(config, ctx.appId) : [],
  };
  if (input.vergleichMit !== undefined) {
    const alt = await connectorImBereich(ctx.appId, input.vergleichMit);
    if (!alt) throw new AppError(404, 'NOT_FOUND', 'Connector to compare not found');
    const ops = (c: Record<string, unknown>) =>
      (Array.isArray(c['operations']) ? c['operations'] : []) as Array<{ key: string }>;
    // Connection against the auth kind that the connector has (a template with variants carries several).
    const art = ((alt.config['auth'] ?? {}) as { kind?: unknown }).kind ?? 'none';
    const passend = (template.authVariants ?? []).find((v) => (v.auth['kind'] ?? 'none') === art);
    const gegen = fill.ok
      ? config
      : passend
        ? { ...template.connector.config, auth: passend.auth }
        : config;
    out.vergleich = {
      mit: alt.name,
      ...vergleicheOperationen(ops(alt.config), ops(config)),
      verbindung: vergleicheVerbindung(alt.config, gegen),
    };
  }
  return out;
}

/**
 * Creates a connector from a template — **inactive**, without read confirmation, without a connected
 * account. Fails as long as values are missing or do not fit; the preview says in advance which.
 */
export async function connectorAusVorlage(
  quelle: VorlagenQuelle,
  input: FillConnectorTemplateInput,
  ctx: { appId: number | null; username: string; runId?: number | null; via?: string }
): Promise<{
  id: number;
  name: string;
  herkunft: VorlagenHerkunft;
  ursprung: VorlagenUrsprung;
  reasons: ImportDeactivationReason[];
  fehlendeGeheimnisse: string[];
}> {
  const { template, herkunft, ursprung } = await vorlageAus(quelle);
  const fill = fillConnectorTemplate(template, input);
  if (!fill.ok || !fill.config) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      fill.missing.length > 0
        ? `Missing values for: ${fill.missing.join(', ')}`
        : `Template values rejected: ${fill.befunde
            .slice(0, 3)
            .map((b) => `${b.path.join('.')}: ${b.message}`)
            .join('; ')}`,
      { missing: fill.missing, befunde: fill.befunde }
    );
  }
  // A recommendation for fetching on a schedule from a foreign source is called “according to the file” in the
  // trigger (N3) — from a file as from a skill.
  const ohne = ohneLeseBestaetigung(fill.config) as Record<string, unknown>;
  const config = herkunft === 'fremd' ? mitLautDatei(ohne) : ohne;
  const zuHerkunft: ConnectorHerkunft = {
    art: ursprung.art,
    vorlage: template.key,
    titel: template.title,
    stand: template.stand,
    ...(ursprung.art === 'skill'
      ? {
          skill: {
            id: ursprung.skill.id,
            key: ursprung.skill.key,
            name: ursprung.skill.name,
            version: ursprung.skill.version,
            source: ursprung.skill.source,
          },
        }
      : {}),
  };
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const keys = await loadGlobalSecretKeys(client);
    const reasons = httpConnectorDeactivationReasons({ config }, keys);
    let id: number;
    try {
      const r = await client.query<{ id: number }>(
        `INSERT INTO app.application_http_connector (app_id, name, config, secret_ref, is_active, created_by, herkunft)
         VALUES ($1, $2, $3, NULL, false, $4, $5) RETURNING id`,
        [ctx.appId, fill.name, JSON.stringify(config), ctx.username, JSON.stringify(zuHerkunft)]
      );
      id = r.rows[0]!.id;
    } catch (err) {
      if ((err as { code?: string }).code === '23505')
        throw new AppError(
          409,
          'CONFLICT',
          ctx.appId === null
            ? `A global HTTP connector named "${fill.name}" already exists`
            : `An HTTP connector named "${fill.name}" already exists in this app`
        );
      throw err;
    }
    await logAudit(client, {
      appId: ctx.appId,
      username: ctx.username,
      runId: ctx.runId ?? null,
      action: 'create',
      objectType: 'application_http_connector',
      objectId: id,
      after: {
        name: fill.name,
        global: ctx.appId === null,
        vorlage: template.key,
        stand: template.stand,
        herkunft,
        ursprung: ursprung.art,
        ...(ursprung.art === 'skill'
          ? {
              skill: {
                key: ursprung.skill.key,
                version: ursprung.skill.version,
                source: ursprung.skill.source,
              },
            }
          : {}),
        ...(input.variant ? { variante: input.variant } : {}),
        inaktiv: reasons,
        ...(ctx.via ? { via: ctx.via } : {}),
      },
    });
    await client.query('COMMIT');
    return {
      id,
      name: fill.name,
      herkunft,
      ursprung,
      reasons,
      // A note, not an abort: whoever creates the REST API first and the secret afterwards may do so (K4).
      fehlendeGeheimnisse: await fehlendeGeheimnisse(config, ctx.appId),
    };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

/** A connector as a template file (without secrets, without read confirmations, without an account). */
export async function connectorAlsVorlage(id: number): Promise<{
  template: unknown;
  hinweise: ExportHinweis[];
  /** Findings, in case the file could not be read back in like this (e.g. an invalid connector). */
  befunde: Array<{ path: Array<string | number>; message: string }>;
}> {
  const r = await pool.query<{
    name: string;
    config: Record<string, unknown>;
    herkunft: ConnectorHerkunft | null;
  }>('SELECT name, config, herkunft FROM app.application_http_connector WHERE id = $1', [id]);
  const row = r.rows[0];
  if (!row) throw new AppError(404, 'NOT_FOUND', 'HTTP connector not found');
  const { template, hinweise } = vorlageAusConnector(
    { name: row.name, config: row.config },
    {
      stand: new Date().toISOString().slice(0, 10),
      // If the connector comes from a factory template, its placeholders, sources and notes come back.
      werk: werksVorlagen(),
      // According to its origin from a factory template: “please check” names only deviations, even if the URL
      // or auth have been bent (K3).
      ...(row.herkunft?.art === 'werk' ? { herkunftVorlage: row.herkunft.vorlage } : {}),
    }
  );
  const geprueft = connectorTemplateSchema.safeParse(template);
  return {
    template,
    hinweise,
    befunde: geprueft.success
      ? []
      : geprueft.error.issues.slice(0, 10).map((i) => ({ path: i.path, message: i.message })),
  };
}
