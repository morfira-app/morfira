import { Router } from 'express';
import { z } from 'zod';

import {
  skillManifestSchema,
  vergleicheSkillVorlagen,
  vorlagenRechner,
} from '@morfira/zod-schemas';

import { validateBody, parseId, parseScope } from './shared.js';
import { pool } from '../../db/pool.js';
import { AppError } from '../../middleware/error-handler.js';
import {
  connectorAlsVorlage,
  connectorAusVorlage,
  vorlagenAuswahl,
  vorlagenVorschau,
  type VorlagenQuelle,
} from '../../services/http-connectors/vorlagen/index.js';
import { skillVorlagenVon } from '../../services/http-connectors/vorlagen/skill-vorlagen.js';
import { quelleNachUpdate } from '../../services/skills/service.js';

/**
 * Connector templates (ADR 0447, 0449): the selection (factory and from active skills), preview and
 * creating from a template (factory, from a file or from a skill), export of a connector as a
 * template, the templates of a skill for its view. Creation is always **inactive** — the rules
 * are those of the file import (`services/import-vertrauen.ts`).
 */
export const connectorVorlagenRouter = Router();

const SCOPED = (suffix: string): string[] => [`/apps/:appId/${suffix}`, `/global/${suffix}`];

const ausVorlageSchema = z
  .object({
    /** Identifier of a factory template … */
    werk: z.string().min(1).max(64).optional(),
    /** … or the content of a template file (foreign) … */
    template: z.unknown().optional(),
    /** … or a template of an active skill (foreign, ADR 0449): identifier of the skill and of the template. */
    skill: z
      .object({ key: z.string().min(1).max(60), vorlage: z.string().min(1).max(64) })
      .strict()
      .optional(),
    variant: z.string().max(40).optional(),
    values: z.record(z.string().max(300)).optional(),
    name: z.string().max(100).optional(),
    /** Preview only: compare operations with this existing connector. */
    vergleichMit: z.number().int().positive().optional(),
  })
  .refine((b) => [b.werk, b.template, b.skill].filter((x) => x !== undefined).length === 1, {
    message: 'exactly one of werk, template or skill',
  });
type AusVorlage = z.infer<typeof ausVorlageSchema>;

function quelleVon(b: AusVorlage): VorlagenQuelle {
  if (b.werk !== undefined) return { werk: b.werk };
  if (b.skill !== undefined) return { skill: b.skill.key, vorlage: b.skill.vorlage };
  return { datei: b.template };
}

function eingabe(b: AusVorlage) {
  return {
    ...(b.variant !== undefined ? { variant: b.variant } : {}),
    ...(b.values !== undefined ? { values: b.values } : {}),
    ...(b.name !== undefined ? { name: b.name } : {}),
  };
}

// GET /api/admin/connector-templates — the selection (head, without descriptor): factory and from active
// skills; `ungueltig` names skill templates that fail the format (not in the selection).
connectorVorlagenRouter.get('/connector-templates', async (_req, res) => {
  res.json(await vorlagenAuswahl());
});

// GET /api/admin/skills/:id/connector-templates — the connector templates of a skill (also of a
// draft) for its view and the follow-up question on activation: valid or with a reason, the hosts they
// would address, and what their operations do (ADR 0449 § 3).
connectorVorlagenRouter.get('/skills/:id/connector-templates', async (req, res) => {
  const eintraege = await skillVorlagenVon(parseId(req.params['id']));
  if (!eintraege) throw new AppError(404, 'SKILL_NOT_FOUND', 'Skill not found');
  res.json({
    data: eintraege.map((e) => {
      const ops = (
        Array.isArray(e.template?.connector.config['operations'])
          ? e.template.connector.config['operations']
          : []
      ) as Array<{ effect?: unknown }>;
      const wirkung = (w: string) => ops.filter((o) => o.effect === w).length;
      return {
        index: e.index,
        key: e.key,
        title: e.title,
        gueltig: e.template !== null,
        befunde: e.befunde,
        ...(e.template
          ? {
              stand: e.template.stand,
              verification: e.template.verification,
              rechner: vorlagenRechner(e.template),
              operationen: {
                read: wirkung('read'),
                write: wirkung('write'),
                delete: wirkung('delete'),
              },
            }
          : {}),
      };
    }),
  });
});

// POST …/http-connectors/from-template/preview — what would be created; creates nothing.
connectorVorlagenRouter.post(
  SCOPED('http-connectors/from-template/preview'),
  validateBody(ausVorlageSchema),
  async (req, res) => {
    const appId = parseScope(req.params['appId']);
    const b = req.body as AusVorlage;
    res.json({
      data: await vorlagenVorschau(
        quelleVon(b),
        {
          ...eingabe(b),
          ...(b.vergleichMit !== undefined ? { vergleichMit: b.vergleichMit } : {}),
        },
        { appId }
      ),
    });
  }
);

// POST …/http-connectors/from-template — creates the connector inactive.
connectorVorlagenRouter.post(
  SCOPED('http-connectors/from-template'),
  validateBody(ausVorlageSchema),
  async (req, res) => {
    const appId = parseScope(req.params['appId']);
    const b = req.body as AusVorlage;
    const r = await connectorAusVorlage(quelleVon(b), eingabe(b), {
      appId,
      username: req.auth!.username,
    });
    res.status(201).json({ data: r });
  }
);

// GET /api/admin/http-connectors/:id/template — export as a template file.
connectorVorlagenRouter.get('/http-connectors/:id/template', async (req, res) => {
  res.json({ data: await connectorAlsVorlage(parseId(req.params['id'])) });
});

/** The `http-connector` contents of a manifest (raw — checked in the comparison). */
function vorlagenInhalte(manifest: unknown): unknown[] {
  const provides = (manifest as { provides?: Array<{ seam?: unknown; content?: unknown }> } | null)
    ?.provides;
  return Array.isArray(provides)
    ? provides.filter((p) => p?.seam === 'http-connector').map((p) => p.content)
    : [];
}

const vergleichSchema = z
  .object({
    /** The manifest that an update would submit … */
    manifest: z.unknown().optional(),
    /** … or the number of a version snapshot that would be reverted to … */
    version: z.number().int().positive().optional(),
    /**
     * … or: the stored version (a draft) against the most recent **active** one — for activating
     * after an update under `SKILL_REQUIRE_APPROVAL` (final round N4).
     */
    letzteAktive: z.literal(true).optional(),
  })
  .refine(
    (b) => [b.manifest, b.version, b.letzteAktive].filter((x) => x !== undefined).length === 1,
    { message: 'exactly one of manifest, version or letzteAktive' }
  );

// POST /api/admin/skills/:id/connector-templates/vergleich — what changes in the connector templates
// before an update or a revert sets them live (ADR 0449, M2): new/dropped templates,
// hosts before/after (new ones highlighted), effect, connection, operations. Saves nothing.
connectorVorlagenRouter.post(
  '/skills/:id/connector-templates/vergleich',
  validateBody(vergleichSchema),
  async (req, res) => {
    const id = parseId(req.params['id']);
    const r = await pool.query<{ id: number; manifest: unknown; source: string }>(
      'SELECT id, manifest, source FROM app.skill WHERE id = $1',
      [id]
    );
    const row = r.rows[0];
    if (!row) throw new AppError(404, 'SKILL_NOT_FOUND', 'Skill not found');
    const b = req.body as z.infer<typeof vergleichSchema>;
    let neu: unknown;
    let alt: unknown = row.manifest;
    let quelle: string;
    let gegenVersion: number | null = null;
    if (b.letzteAktive) {
      // The latest version that was live (`aktiv` in the snapshot; older ones carry only the comment
      // “activate”). Without one this is the first activation — then everything is new.
      const v = await pool.query<{ version: number; snapshot: Record<string, unknown> }>(
        `SELECT version, snapshot FROM app.skill_version
          WHERE skill_id = $1 AND (snapshot->>'aktiv' = 'true' OR (snapshot->'aktiv' IS NULL AND comment = 'activate'))
          ORDER BY version DESC LIMIT 1`,
        [id]
      );
      alt = v.rows[0]?.snapshot['manifest'] ?? { provides: [] };
      gegenVersion = v.rows[0]?.version ?? null;
      neu = row.manifest;
      quelle = row.source;
    } else if (b.version !== undefined) {
      const v = await pool.query<{ snapshot: Record<string, unknown> }>(
        'SELECT snapshot FROM app.skill_version WHERE skill_id = $1 AND version = $2',
        [id, b.version]
      );
      const snap = v.rows[0]?.snapshot;
      if (!snap) throw new AppError(404, 'NOT_FOUND', 'Version not found');
      neu = snap['manifest'];
      quelle = typeof snap['source'] === 'string' ? snap['source'] : row.source;
    } else {
      const m = skillManifestSchema.safeParse(b.manifest);
      if (!m.success) throw new AppError(400, 'VALIDATION_ERROR', 'Invalid skill manifest');
      neu = m.data;
      // As the update itself decides (N1): stays assistant content, stays `agent`.
      quelle = await quelleNachUpdate(row, m.data);
    }
    res.json({
      data: {
        quelle,
        ...(b.letzteAktive ? { gegenVersion } : {}),
        vorlagen: vergleicheSkillVorlagen(vorlagenInhalte(alt), vorlagenInhalte(neu)),
      },
    });
  }
);
