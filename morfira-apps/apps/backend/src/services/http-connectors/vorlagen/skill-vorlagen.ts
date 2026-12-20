import {
  CONNECTOR_TEMPLATE_FORMAT,
  HTTP_CONNECTOR_SKILL_VORLAGEN_MAX,
  connectorTemplateSchema,
  ohneSteuerzeichen,
  type ConnectorTemplate,
} from '@morfira/zod-schemas';

import { pool } from '../../../db/pool.js';

/**
 * **Connector templates from skills** (ADR 0449). A skill supplies
 * via the `http-connector` seam the same file that “From template” accepts as a file (ADR 0447). It lives
 * **only in the manifest** of the skill — the seam writes nothing into a table, and no
 * connector is created: the template is selectable as long as the skill is **active**; it is created only by a
 * human, via `connectorAusVorlage` (disabled, like every template).
 *
 * It is checked on install/activation (seam hook `pruefen`) **and on every load** — with the
 * check of the file import (`vorlagePruefen`). A template that no longer passes a later, stricter rule
 * is missing from the selection and appears with a reason in the skill view; it never disappears silently.
 */

export interface VorlageFehler {
  path: Array<string | number>;
  message: string;
  code: string;
}

/** A template against the format — **one** check for file and skill. */
export function vorlagePruefen(
  roh: unknown
): { ok: true; template: ConnectorTemplate } | { ok: false; befunde: VorlageFehler[] } {
  if (
    !roh ||
    typeof roh !== 'object' ||
    (roh as { format?: unknown }).format !== CONNECTOR_TEMPLATE_FORMAT
  )
    return {
      ok: false,
      befunde: [{ path: ['format'], code: 'notTemplate', message: 'not a template' }],
    };
  const r = connectorTemplateSchema.safeParse(roh);
  if (r.success) return { ok: true, template: r.data };
  return {
    ok: false,
    befunde: r.error.issues.slice(0, 20).map((i) => ({
      path: i.path,
      message: i.message,
      code:
        (i as { params?: { code?: unknown } }).params?.code !== undefined
          ? String((i as { params?: { code?: unknown } }).params?.code)
          : i.code,
    })),
  };
}

export interface SkillVorlagePruefung {
  template: ConnectorTemplate | null;
  befunde: VorlageFehler[];
}

/**
 * All connector templates of **one** skill, in order: each against the format, plus the rules beyond
 * a single template — at most `HTTP_CONNECTOR_SKILL_VORLAGEN_MAX` per skill, no identifier twice
 * (otherwise “template X from skill Y” would not be unambiguous).
 */
export function skillVorlagenPruefen(contents: readonly unknown[]): SkillVorlagePruefung[] {
  const gesehen = new Set<string>();
  return contents.map((roh, index) => {
    if (index >= HTTP_CONNECTOR_SKILL_VORLAGEN_MAX)
      return {
        template: null,
        befunde: [
          {
            path: [],
            code: 'tooMany',
            message: `a skill delivers at most ${HTTP_CONNECTOR_SKILL_VORLAGEN_MAX} connector templates`,
          },
        ],
      };
    const r = vorlagePruefen(roh);
    if (!r.ok) return { template: null, befunde: r.befunde };
    if (gesehen.has(r.template.key))
      return {
        template: null,
        befunde: [
          {
            path: ['key'],
            code: 'duplicateKey',
            message: `the skill delivers template "${r.template.key}" twice`,
          },
        ],
      };
    gesehen.add(r.template.key);
    return { template: r.template, befunde: [] };
  });
}

/** Where a skill template comes from — the way selection, preview and origin on the connector name it. */
export interface SkillAngabe {
  id: number;
  key: string;
  name: string;
  version: string;
  /** `manual`, `catalog` or `agent` (drafted by the assistant, activated by a human). */
  source: string;
  status: string;
}

export interface SkillVorlage {
  skill: SkillAngabe;
  /** Position among the `http-connector` contents of this skill. */
  index: number;
  /** Identifier and title, as far as readable — also for an invalid template, so that it can be named. */
  key: string | null;
  title: string | null;
  /** Only for a valid template. */
  template: ConnectorTemplate | null;
  befunde: VorlageFehler[];
}

interface SkillZeile extends SkillAngabe {
  manifest: { provides?: Array<{ seam?: unknown; content?: unknown }> };
}

function eintraege(zeilen: SkillZeile[]): SkillVorlage[] {
  const out: SkillVorlage[] = [];
  for (const z of zeilen) {
    const inhalte = (z.manifest.provides ?? [])
      .filter((p) => p?.seam === 'http-connector')
      .map((p) => p.content);
    // What a human can read is displayed: control and direction characters of an already
    // installed skill made visible (K1; new skills are rejected by the strict reading).
    const skill: SkillAngabe = {
      id: z.id,
      key: z.key,
      name: ohneSteuerzeichen(z.name),
      version: ohneSteuerzeichen(z.version),
      source: z.source,
      status: z.status,
    };
    skillVorlagenPruefen(inhalte).forEach((r, index) => {
      const roh = (inhalte[index] ?? {}) as { key?: unknown; title?: unknown };
      out.push({
        skill,
        index,
        // Name an invalid template without believing it: make control and direction characters visible.
        key:
          r.template?.key ??
          (typeof roh.key === 'string' ? ohneSteuerzeichen(roh.key.slice(0, 64)) : null),
        title:
          r.template?.title ??
          (typeof roh.title === 'string' ? ohneSteuerzeichen(roh.title.slice(0, 160)) : null),
        template: r.template,
        befunde: r.befunde,
      });
    });
  }
  return out;
}

const SPALTEN = 'id, key, name, version, source, status, manifest';

/**
 * The templates of all **active** skills — valid and invalid (the selection takes only the valid ones,
 * the response names the others). A draft supplies nothing: only activating, the consent to
 * what a skill brings along, makes its templates selectable.
 */
export async function skillVorlagenAktiv(): Promise<SkillVorlage[]> {
  const r = await pool.query<SkillZeile>(
    `SELECT ${SPALTEN} FROM app.skill
      WHERE status = 'active' AND manifest->'provides' @> '[{"seam":"http-connector"}]'::jsonb
      ORDER BY key`
  );
  return eintraege(r.rows);
}

/** The templates of a skill, whatever its state — for the skill view and the follow-up question on activation. */
export async function skillVorlagenVon(id: number): Promise<SkillVorlage[] | null> {
  const r = await pool.query<SkillZeile>(`SELECT ${SPALTEN} FROM app.skill WHERE id = $1`, [id]);
  return r.rows[0] ? eintraege(r.rows) : null;
}
