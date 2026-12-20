import { pool } from '../../db/pool.js';
import { localizedText } from '../localized-text.js';
import { listAiBudgets, type AiBudgetStatus } from './ai-budget.js';
import { AI_FUNCTION_KEYS } from './ai-functions.js';
import { loadAppModelStandards } from './app-standards.js';
import { MODELL_FELD } from './element-model.js';
import { findConnectionBySlug, parseModelRef, type LlmConnection } from './llm-connections.js';
import {
  isLlmGranted,
  isStandardLlm,
  loadLlmGrants,
  loadLlmStandard,
  wirksamesModell,
  type LlmGrant,
  type LlmStandard,
} from './llm-grants.js';

/**
 * **Where an app uses AI** (ADR 0471): every place that chooses a model
 * or takes the app's default without a choice of its own — with the verdict whether it goes through at runtime.
 * Plus the grants that no place needs, and the quota that applies to the app.
 *
 * It searches the same fields as `app.globale_llm_freigeben` (migration 177): model field of the
 * runtime AI elements (`MODELL_FELD`) and `model` of the AI steps — plus `knowledge_check`, which carries a
 * model and where it is missing. The guard `ki-nutzung.test.ts` keeps both lists together.
 */

/** Steps that choose a model (field `model`). */
export const KI_SCHRITTE: ReadonlySet<string> = new Set([
  'ai_generate',
  'ai_summarize',
  'ai_classify',
  'ai_extract',
  'ai_vision_extract',
  'knowledge_check',
]);

export interface ModellBezug {
  typ: string;
  /** As stored; `null` = no choice of its own (then the app's default applies). */
  modell: string | null;
}

/** All model references in a stored document (element, fragment, action, report). Pure. */
export function modellBezuege(doc: unknown): ModellBezug[] {
  const out: ModellBezug[] = [];
  const besuche = (v: unknown): void => {
    if (Array.isArray(v)) {
      v.forEach(besuche);
      return;
    }
    if (!v || typeof v !== 'object') return;
    const o = v as Record<string, unknown>;
    const elementTyp = o['element_type'];
    if (typeof elementTyp === 'string' && MODELL_FELD[elementTyp]) {
      const config = o['config'];
      if (config && typeof config === 'object' && !Array.isArray(config)) {
        const m = (config as Record<string, unknown>)[MODELL_FELD[elementTyp]!];
        out.push({ typ: elementTyp, modell: typeof m === 'string' && m.trim() ? m : null });
      }
    }
    const schrittTyp = o['type'];
    if (typeof schrittTyp === 'string' && KI_SCHRITTE.has(schrittTyp)) {
      const m = o['model'];
      out.push({ typ: schrittTyp, modell: typeof m === 'string' && m.trim() ? m : null });
    }
    for (const w of Object.values(o)) besuche(w);
  };
  besuche(doc);
  return out;
}

export type KiNutzungsStatus =
  | 'erlaubt'
  | 'standard'
  | 'laufzeit'
  | 'nicht-freigegeben'
  | 'verbindung-fehlt'
  | 'verbindung-inaktiv';

export interface KiNutzungsStelle {
  ort: 'seite' | 'fragment' | 'aktion' | 'bericht' | 'app-standard';
  ortName: string;
  ortId: number | null;
  ortSlug?: string;
  typ: string;
  modell: string | null;
  /** With substituted app variables (`${app.X}`), as the server does at runtime. */
  wirksam: string | null;
  status: KiNutzungsStatus;
  /** The connection the call reaches — only for checked places. */
  verbindung?: string;
  /** The model the call uses on it (`null` = its default model). */
  verbindungsModell?: string | null;
}

interface Kontext {
  std: LlmStandard;
  grants: LlmGrant[];
  verbindungen: Map<string, LlmConnection | null>;
}

async function verbindung(ctx: Kontext, slug: string): Promise<LlmConnection | null> {
  if (!ctx.verbindungen.has(slug)) ctx.verbindungen.set(slug, await findConnectionBySlug(slug));
  return ctx.verbindungen.get(slug)!;
}

/** How the runtime sees an identifier: connection, model and whether it goes through. */
async function pruefe(
  ctx: Kontext,
  wirksam: string | null
): Promise<Pick<KiNutzungsStelle, 'status' | 'verbindung' | 'verbindungsModell'>> {
  if (!wirksam) return { status: 'standard' };
  if (wirksam.includes('${')) return { status: 'laufzeit' };
  const { slug, model } = parseModelRef(wirksam);
  // Without `@connection/` the instance's default connection applies (ADR 0470).
  const ziel = slug ?? ctx.std.connectionSlug;
  if (!ziel) return { status: 'verbindung-fehlt' };
  const conn = await verbindung(ctx, ziel);
  if (!conn) return { status: 'verbindung-fehlt', verbindung: ziel };
  const basis = { verbindung: conn.slug, verbindungsModell: wirksamesModell(conn, model) };
  if (!conn.isActive) return { status: 'verbindung-inaktiv', ...basis };
  return {
    status:
      isStandardLlm(ctx.std, conn, model) || isLlmGranted(ctx.grants, conn, model)
        ? 'erlaubt'
        : 'nicht-freigegeben',
    ...basis,
  };
}

export interface KiUebersicht {
  stellen: KiNutzungsStelle[];
  freigaben: Array<{ connectionSlug: string; model: string | null; genutzt: boolean }>;
  kontingent: Array<
    Pick<
      AiBudgetStatus,
      | 'id'
      | 'scope'
      | 'limitTokens'
      | 'limitCost'
      | 'currency'
      | 'usedTokens'
      | 'usedCost'
      | 'ratio'
      | 'state'
      | 'enforce'
      | 'active'
    >
  >;
}

/** Usage, unused grants and quota of an app — one answer for “Diese App › KI” (This app › AI). */
export async function kiUebersicht(appId: number, locale?: string): Promise<KiUebersicht> {
  const [std, grants, variablen, elemente, fragmente, aktionen, berichte, standards, budgets] =
    await Promise.all([
      loadLlmStandard(),
      loadLlmGrants(appId),
      pool.query<{ key: string; value: string }>(
        'SELECT key, value FROM app.application_variable WHERE app_id = $1',
        [appId]
      ),
      pool.query<{
        element_type: string;
        config: unknown;
        page_id: number;
        slug: string;
        title: unknown;
      }>(
        `SELECT e.element_type, e.config, p.id AS page_id, p.slug, p.meta->'title' AS title
           FROM app.application_page_element e
           JOIN app.application_page p ON p.id = e.page_id
          WHERE e.app_id = $1
          ORDER BY p.sort_order, p.id, e.id`,
        [appId]
      ),
      pool.query<{ id: number; name: string; config: unknown }>(
        'SELECT id, name, config FROM app.application_fragment WHERE app_id = $1 ORDER BY name',
        [appId]
      ),
      pool.query<{ id: number; name: string; config: unknown }>(
        'SELECT id, name, config FROM app.application_action WHERE app_id = $1 ORDER BY name',
        [appId]
      ),
      pool.query<{ id: number; name: string; config: unknown }>(
        'SELECT id, name, config FROM app.application_report WHERE app_id = $1 ORDER BY name',
        [appId]
      ),
      loadAppModelStandards(appId),
      listAiBudgets().catch(() => null),
    ]);
  const ctx: Kontext = { std, grants, verbindungen: new Map() };
  const vars = variablen?.rows ?? [];
  const einsetzen = (ref: string | null): string | null => {
    if (!ref) return null;
    let out = ref;
    for (const v of vars) out = out.split(`\${app.${v.key}}`).join(v.value);
    return out;
  };

  const roh: Array<Omit<KiNutzungsStelle, 'wirksam' | 'status'>> = [];
  for (const e of elemente?.rows ?? []) {
    for (const b of modellBezuege({ element_type: e.element_type, config: e.config })) {
      roh.push({
        ort: 'seite',
        ortName: localizedText(e.title, locale) || e.slug,
        ortId: e.page_id,
        ortSlug: e.slug,
        ...b,
      });
    }
  }
  const ausDokument = (
    ort: 'fragment' | 'aktion' | 'bericht',
    rows: Array<{ id: number; name: string; config: unknown }>
  ) => {
    for (const r of rows) {
      for (const b of modellBezuege(r.config))
        roh.push({ ort, ortName: r.name, ortId: r.id, ...b });
    }
  };
  ausDokument('fragment', fragmente?.rows ?? []);
  ausDokument('aktion', aktionen?.rows ?? []);
  ausDokument('bericht', berichte?.rows ?? []);
  // The app's defaults are themselves a usage: every place without a choice of its own ends up there.
  if (standards.model) {
    roh.push({
      ort: 'app-standard',
      ortName: '',
      ortId: null,
      typ: 'default',
      modell: standards.model,
    });
  }
  for (const fn of AI_FUNCTION_KEYS) {
    const m = standards.functions[fn];
    if (m) roh.push({ ort: 'app-standard', ortName: '', ortId: null, typ: fn, modell: m });
  }

  const stellen: KiNutzungsStelle[] = [];
  for (const r of roh) {
    const wirksam = einsetzen(r.modell);
    stellen.push({ ...r, wirksam, ...(await pruefe(ctx, wirksam)) });
  }

  const freigaben = grants.map((g) => ({
    connectionSlug: g.connectionSlug,
    model: g.model,
    genutzt: stellen.some(
      (s) =>
        s.status === 'erlaubt' &&
        s.verbindung === g.connectionSlug &&
        (g.model === null || s.verbindungsModell === g.model)
    ),
  }));

  const kontingent = (budgets?.rules ?? [])
    .filter((r) => r.scope === 'instance' || (r.scope === 'app' && r.scopeRef === String(appId)))
    .map((r) => ({
      id: r.id,
      scope: r.scope,
      limitTokens: r.limitTokens,
      limitCost: r.limitCost,
      currency: r.currency,
      usedTokens: r.usedTokens,
      usedCost: r.usedCost,
      ratio: r.ratio,
      state: r.state,
      enforce: r.enforce,
      active: r.active,
    }));

  return { stellen, freigaben, kontingent };
}
