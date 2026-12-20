import { Router } from 'express';
import {
  validateBody,
  AppError,
  pool,
  createElementTypeSchema,
  updateElementTypeSchema,
  createActionStepTypeSchema,
  updateActionStepTypeSchema,
  installSkillSchema,
  updateSkillSchema,
  clearMacroCache,
  listSkills,
  getSkill,
  installSkill,
  activateSkill,
  deactivateSkill,
  uninstallSkill,
  approveSkill,
  updateSkill,
  restoreSkillVersion,
  listSkillSeams,
  listCatalog,
  getCatalogEntry,
  verifySkillSignature,
  getTrustedKeys,
  audit,
  listVersions,
  getVersion,
  parseId,
  isUniqueViolation,
} from './shared.js';
import { nameVergeben } from '../../middleware/error-handler.js';
import type {
  CreateElementTypeInput,
  UpdateElementTypeInput,
  CreateActionStepTypeInput,
  UpdateActionStepTypeInput,
  InstallSkillInput,
  UpdateSkillInput,
} from './shared.js';

export const buildingBlocksRouter = Router();

// ── Runtime element types (G7) ────────────────────────────────────────────────
// Manifest-driven, derived element types: baseType must be a build-time-registered
// core type (validated against the config_schema scopes minus other manifests —
// no derivation chains); the fields are written as config_schema rows for the scope
// `element.<typeKey>` (same source as core types → ConfigForm works
// without editor changes). NO code slot — the viewer renders via the core renderer.

function mapElementTypeManifest(row: Record<string, unknown>) {
  return {
    id: row['id'] as number,
    typeKey: row['type_key'] as string,
    baseType: row['base_type'] as string,
    label: row['label'] as string,
    category: row['category'] as string,
    description: (row['description'] as string | null) ?? undefined,
    defaultConfig: row['default_config'] as Record<string, unknown>,
    isActive: row['is_active'] as boolean,
    createdAt: (row['created_at'] as Date).toISOString(),
  };
}

/** Scopes of the core types = all element.* scopes minus the manifest-derived ones. */
async function loadCoreElementScopes(): Promise<Set<string>> {
  const [scopes, manifests] = await Promise.all([
    pool.query("SELECT DISTINCT scope FROM app.config_schema WHERE scope LIKE 'element.%'"),
    pool.query('SELECT type_key FROM app.element_type_manifest'),
  ]);
  const manifestScopes = new Set(manifests.rows.map((r) => `element.${r['type_key'] as string}`));
  return new Set(
    scopes.rows.map((r) => r['scope'] as string).filter((s) => !manifestScopes.has(s))
  );
}

// GET /api/admin/element-types — all manifests (also inactive)
buildingBlocksRouter.get('/element-types', async (_req, res) => {
  const result = await pool.query('SELECT * FROM app.element_type_manifest ORDER BY type_key');
  res.json({ data: result.rows.map(mapElementTypeManifest) });
});

// POST /api/admin/element-types — Manifest + config_schema-Zeilen transaktional anlegen
buildingBlocksRouter.post(
  '/element-types',
  validateBody(createElementTypeSchema),
  async (req, res) => {
    const body = req.body as CreateElementTypeInput;

    const coreScopes = await loadCoreElementScopes();
    if (!coreScopes.has(`element.${body.baseType}`)) {
      throw new AppError(
        400,
        'BAD_REQUEST',
        `baseType '${body.baseType}' is not a registered core element type`
      );
    }
    if (coreScopes.has(`element.${body.typeKey}`)) {
      throw new AppError(
        409,
        'CONFLICT',
        `typeKey '${body.typeKey}' collides with a core element type`
      );
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const inserted = await client.query(
        `INSERT INTO app.element_type_manifest (type_key, base_type, label, category, description, default_config, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING *`,
        [
          body.typeKey,
          body.baseType,
          body.label,
          body.category,
          body.description ?? null,
          JSON.stringify(body.defaultConfig),
          req.auth!.username,
        ]
      );
      for (const [i, field] of body.fields.entries()) {
        await client.query(
          'INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES ($1, $2, $3, $4)',
          [
            `element.${body.typeKey}`,
            field.fieldKey,
            JSON.stringify(field.definition),
            field.sortOrder ?? i,
          ]
        );
      }
      await client.query('COMMIT');
      await audit({
        username: req.auth!.username,
        action: 'create',
        objectType: 'element_type_manifest',
        objectId: body.typeKey,
        after: { baseType: body.baseType, fields: body.fields.length },
      });
      res
        .status(201)
        .json({ data: mapElementTypeManifest(inserted.rows[0] as Record<string, unknown>) });
    } catch (err) {
      await client.query('ROLLBACK');
      if (isUniqueViolation(err)) {
        throw nameVergeben(`Element type '${body.typeKey}' already exists`, body.typeKey);
      }
      throw err;
    } finally {
      client.release();
    }
  }
);

// PUT /api/admin/element-types/:id — update (typeKey is immutable); fields = full replace
buildingBlocksRouter.put(
  '/element-types/:id',
  validateBody(updateElementTypeSchema),
  async (req, res) => {
    const id = parseId(req.params['id']);
    const body = req.body as UpdateElementTypeInput;

    const existing = await pool.query(
      'SELECT type_key FROM app.element_type_manifest WHERE id = $1',
      [id]
    );
    if (existing.rows.length === 0) throw new AppError(404, 'NOT_FOUND', 'Element type not found');
    const typeKey = existing.rows[0]!['type_key'] as string;

    if (body.baseType !== undefined) {
      const coreScopes = await loadCoreElementScopes();
      if (!coreScopes.has(`element.${body.baseType}`)) {
        throw new AppError(
          400,
          'BAD_REQUEST',
          `baseType '${body.baseType}' is not a registered core element type`
        );
      }
    }

    const sets: string[] = [];
    const values: unknown[] = [];
    const set = (col: string, val: unknown) => {
      sets.push(`${col} = $${sets.length + 1}`);
      values.push(val);
    };
    if (body.baseType !== undefined) set('base_type', body.baseType);
    if (body.label !== undefined) set('label', body.label);
    if (body.category !== undefined) set('category', body.category);
    if (body.description !== undefined) set('description', body.description);
    if (body.defaultConfig !== undefined) set('default_config', JSON.stringify(body.defaultConfig));
    if (body.isActive !== undefined) set('is_active', body.isActive);
    sets.push('updated_at = NOW()');
    values.push(id);

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      const result = await client.query(
        `UPDATE app.element_type_manifest SET ${sets.join(', ')} WHERE id = $${values.length} RETURNING *`,
        values
      );
      if (body.fields !== undefined) {
        await client.query('DELETE FROM app.config_schema WHERE scope = $1', [
          `element.${typeKey}`,
        ]);
        for (const [i, field] of body.fields.entries()) {
          await client.query(
            'INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES ($1, $2, $3, $4)',
            [
              `element.${typeKey}`,
              field.fieldKey,
              JSON.stringify(field.definition),
              field.sortOrder ?? i,
            ]
          );
        }
      }
      await client.query('COMMIT');
      res.json({ data: mapElementTypeManifest(result.rows[0] as Record<string, unknown>) });
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }
);

// DELETE /api/admin/element-types/:id — Manifest + config_schema-Zeilen entfernen
buildingBlocksRouter.delete('/element-types/:id', async (req, res) => {
  const id = parseId(req.params['id']);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const result = await client.query(
      'DELETE FROM app.element_type_manifest WHERE id = $1 RETURNING type_key',
      [id]
    );
    if (result.rows.length === 0) throw new AppError(404, 'NOT_FOUND', 'Element type not found');
    const typeKey = result.rows[0]!['type_key'] as string;
    await client.query('DELETE FROM app.config_schema WHERE scope = $1', [`element.${typeKey}`]);
    await client.query('COMMIT');
    await audit({
      username: req.auth!.username,
      action: 'delete',
      objectType: 'element_type_manifest',
      objectId: typeKey,
    });
    res.json({ data: { id } });
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
});

// ── Runtime-Action-Step-Typen (G7 v2, codelose Makro-Steps, Migration 035) ────

function mapStepTypeManifest(r: Record<string, unknown>) {
  return {
    id: r['id'] as number,
    typeKey: r['type_key'] as string,
    label: r['label'] as string,
    description: (r['description'] as string | null) ?? undefined,
    params: r['params'] as unknown[],
    body: r['body'] as unknown[],
    isActive: r['is_active'] as boolean,
  };
}

// GET /api/admin/action-step-types — all macro manifests (also inactive)
buildingBlocksRouter.get('/action-step-types', async (_req, res) => {
  const result = await pool.query('SELECT * FROM app.action_step_type_manifest ORDER BY type_key');
  res.json({ data: result.rows.map((r) => mapStepTypeManifest(r as Record<string, unknown>)) });
});

// POST /api/admin/action-step-types — Makro-Step-Typ anlegen
buildingBlocksRouter.post(
  '/action-step-types',
  validateBody(createActionStepTypeSchema),
  async (req, res) => {
    const body = req.body as CreateActionStepTypeInput;
    let inserted;
    try {
      inserted = await pool.query(
        `INSERT INTO app.action_step_type_manifest (type_key, label, description, params, body, created_by)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING *`,
        [
          body.typeKey,
          body.label,
          body.description ?? null,
          JSON.stringify(body.params),
          JSON.stringify(body.body),
          req.auth!.username,
        ]
      );
    } catch (err) {
      if (isUniqueViolation(err)) {
        throw nameVergeben(`Step type '${body.typeKey}' already exists`, body.typeKey);
      }
      throw err;
    }
    clearMacroCache();
    await audit({
      username: req.auth!.username,
      action: 'create',
      objectType: 'action_step_type_manifest',
      objectId: body.typeKey,
      after: { params: body.params.length, body: body.body.length },
    });
    res
      .status(201)
      .json({ data: mapStepTypeManifest(inserted.rows[0] as Record<string, unknown>) });
  }
);

// PUT /api/admin/action-step-types/:id — update (typeKey immutable)
buildingBlocksRouter.put(
  '/action-step-types/:id',
  validateBody(updateActionStepTypeSchema),
  async (req, res) => {
    const id = parseId(req.params['id']);
    const body = req.body as UpdateActionStepTypeInput;
    const sets: string[] = [];
    const values: unknown[] = [];
    const set = (col: string, val: unknown) => {
      sets.push(`${col} = $${sets.length + 1}`);
      values.push(val);
    };
    if (body.label !== undefined) set('label', body.label);
    if (body.description !== undefined) set('description', body.description);
    if (body.params !== undefined) set('params', JSON.stringify(body.params));
    if (body.body !== undefined) set('body', JSON.stringify(body.body));
    if (body.isActive !== undefined) set('is_active', body.isActive);
    sets.push('updated_at = NOW()');
    values.push(id);

    const result = await pool.query(
      `UPDATE app.action_step_type_manifest SET ${sets.join(', ')} WHERE id = $${values.length} RETURNING *`,
      values
    );
    if (result.rows.length === 0) throw new AppError(404, 'NOT_FOUND', 'Step type not found');
    clearMacroCache();
    await audit({
      username: req.auth!.username,
      action: 'update',
      objectType: 'action_step_type_manifest',
      objectId: result.rows[0]!['type_key'] as string,
    });
    res.json({ data: mapStepTypeManifest(result.rows[0] as Record<string, unknown>) });
  }
);

// DELETE /api/admin/action-step-types/:id
buildingBlocksRouter.delete('/action-step-types/:id', async (req, res) => {
  const id = parseId(req.params['id']);
  const result = await pool.query(
    'DELETE FROM app.action_step_type_manifest WHERE id = $1 RETURNING type_key',
    [id]
  );
  if (result.rows.length === 0) throw new AppError(404, 'NOT_FOUND', 'Step type not found');
  clearMacroCache();
  await audit({
    username: req.auth!.username,
    action: 'delete',
    objectType: 'action_step_type_manifest',
    objectId: result.rows[0]!['type_key'] as string,
  });
  res.json({ data: { id } });
});

// ── Skills (Agentic Low Code, level A / ADR 0032) ─────────────────────────────
// A skill is a versioned bundle of **declarative** seam artifacts (manifest.provides[]) +
// permission declaration (manifest.requires[]). Creating = draft; **activating**
// applies the artifacts transactionally via the existing seam paths (no eval, no
// parallel apply). Admin-only (adminRouter is requireAuth+requireAdmin), audit-logged.

// GET /api/admin/skill-seams — available declarative seam types (for UI/agent hint)
buildingBlocksRouter.get('/skill-seams', (_req, res) => {
  res.json({ data: listSkillSeams() });
});

// GET /api/admin/skill-catalog — installable skills from the (locally seedable) catalog (AL4)
buildingBlocksRouter.get('/skill-catalog', async (_req, res) => {
  const trusted = getTrustedKeys();
  const existing = await pool.query<{ key: string }>('SELECT key FROM app.skill');
  const installed = new Set(existing.rows.map((r) => r.key));
  res.json({
    data: listCatalog().map((e) => ({
      key: e.key,
      name: e.manifest.meta.name,
      version: e.manifest.meta.version,
      description: e.manifest.meta.description ?? null,
      category: e.category,
      provides: e.manifest.provides.map((p) => p.seam),
      requires: e.manifest.requires,
      verified: verifySkillSignature(e.manifest, e.signature ?? null, trusted).verified,
      installed: installed.has(e.key),
    })),
  });
});

// POST /api/admin/skill-catalog/:key/install — install a catalog manifest as a draft (AL4)
buildingBlocksRouter.post('/skill-catalog/:key/install', async (req, res) => {
  const key = Array.isArray(req.params['key']) ? req.params['key'][0] : req.params['key'];
  const entry = getCatalogEntry(String(key ?? ''));
  if (!entry) throw new AppError(404, 'NOT_FOUND', 'Catalog entry not found');
  const skill = await installSkill(
    {
      manifest: entry.manifest,
      source: 'catalog',
      activate: false,
      ...(entry.signature ? { signature: entry.signature } : {}),
    },
    { username: req.auth!.username, isAdmin: req.auth!.isAdmin }
  );
  res.status(201).json({ data: skill });
});

// GET /api/admin/skills — all skills (draft + active)
buildingBlocksRouter.get('/skills', async (_req, res) => {
  res.json({ data: await listSkills() });
});

// GET /api/admin/skills/:id — Detail inkl. Manifest (Provides/Requires-Vorschau)
buildingBlocksRouter.get('/skills/:id', async (req, res) => {
  res.json({ data: await getSkill(parseId(req.params['id'])) });
});

// GET /api/admin/skills/:id/versions — version list (G4 snapshots, for rollback)
buildingBlocksRouter.get('/skills/:id/versions', async (req, res) => {
  const id = parseId(req.params['id']);
  // Each version with its origin (ADR 0449, N1) — “drafted by the assistant” appears on the version button.
  const [liste, herkunft] = await Promise.all([
    listVersions('skill', id),
    pool.query<{ version: number; source: string | null }>(
      "SELECT version, snapshot->>'source' AS source FROM app.skill_version WHERE skill_id = $1",
      [id]
    ),
  ]);
  const quelle = new Map(herkunft.rows.map((r) => [r.version, r.source]));
  res.json({ data: liste.map((v) => ({ ...v, source: quelle.get(v.version) ?? null })) });
});

// GET /api/admin/skills/:id/versions/:v — a version snapshot
buildingBlocksRouter.get('/skills/:id/versions/:v', async (req, res) => {
  const ver = await getVersion('skill', parseId(req.params['id']), parseId(req.params['v']));
  if (!ver) throw new AppError(404, 'NOT_FOUND', 'Version not found');
  res.json({ data: ver });
});

// POST /api/admin/skills — Skill anlegen (Entwurf; optional direkt aktivieren via activate:true)
buildingBlocksRouter.post('/skills', validateBody(installSkillSchema), async (req, res) => {
  const body = req.body as InstallSkillInput;
  // The origin is set by the server, never by the request (ADR 0449, M3): whoever submits a manifest here is
  // a human in the administration — `manual`. `catalog` is set only by the catalog route (content from the
  // local catalog), `agent` only by the tool `save_skill_draft`.
  const skill = await installSkill(
    { ...body, source: 'manual' },
    {
      username: req.auth!.username,
      isAdmin: req.auth!.isAdmin,
    }
  );
  res.status(201).json({ data: skill });
});

// PUT /api/admin/skills/:id — update a skill to a new manifest version (semver ≥, AL4)
buildingBlocksRouter.put('/skills/:id', validateBody(updateSkillSchema), async (req, res) => {
  const body = req.body as UpdateSkillInput;
  const skill = await updateSkill(
    parseId(req.params['id']),
    { manifest: body.manifest, ...(body.signature ? { signature: body.signature } : {}) },
    { username: req.auth!.username, isAdmin: req.auth!.isAdmin }
  );
  res.json({ data: skill });
});

// POST /api/admin/skills/:id/activate — Artefakte applizieren, Status active (idempotent)
buildingBlocksRouter.post('/skills/:id/activate', async (req, res) => {
  const skill = await activateSkill(parseId(req.params['id']), {
    username: req.auth!.username,
    isAdmin: req.auth!.isAdmin,
  });
  res.json({ data: skill });
});

// POST /api/admin/skills/:id/deactivate — remove artifacts, back to draft (idempotent)
buildingBlocksRouter.post('/skills/:id/deactivate', async (req, res) => {
  const skill = await deactivateSkill(parseId(req.params['id']), { username: req.auth!.username });
  res.json({ data: skill });
});

// POST /api/admin/skills/:id/approve — governance: a second admin releases a draft (AL4)
buildingBlocksRouter.post('/skills/:id/approve', async (req, res) => {
  const skill = await approveSkill(parseId(req.params['id']), { username: req.auth!.username });
  res.json({ data: skill });
});

// POST /api/admin/skills/:id/versions/:v/restore — rollback to a previous version (transactional, AL4)
buildingBlocksRouter.post('/skills/:id/versions/:v/restore', async (req, res) => {
  const skill = await restoreSkillVersion(parseId(req.params['id']), parseId(req.params['v']), {
    username: req.auth!.username,
    isAdmin: req.auth!.isAdmin,
  });
  res.json({ data: skill });
});

// DELETE /api/admin/skills/:id — deinstallieren (entfernt erzeugte Artefakte + Skill)
buildingBlocksRouter.delete('/skills/:id', async (req, res) => {
  const id = parseId(req.params['id']);
  await uninstallSkill(id, { username: req.auth!.username });
  res.json({ data: { id } });
});
