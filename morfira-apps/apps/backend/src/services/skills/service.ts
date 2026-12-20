import {
  ohneSteuerzeichen,
  skillManifestSchema,
  skillVorlagenRechner,
  vergleicheSkillVorlagen,
  type InstallSkillInput,
} from '@morfira/zod-schemas';
import type { PoolClient } from 'pg';
import { config } from '../../config.js';
import { pool } from '../../db/pool.js';
import { AppError } from '../../middleware/error-handler.js';
import { audit } from '../audit-service.js';
import { assertFeatureEnabled } from '../feature-flags.js';
import { writeVersionSnapshot } from '../config-versioning.js';
import {
  assertCapabilitiesDeclared,
  assertCapabilitiesHeld,
  heldCapabilities,
} from './capabilities.js';
import { parseSkillManifest, type ParsedSkill } from './manifest.js';
import { getSkillSeam, type SkillSeamContext, type SkillSeamDb } from './seam-registry.js';
import { canonicalJson, getTrustedKeys, verifySkillSignature } from './signature.js';

/**
 * Skill service (Agentic Low Code, level A+B / ADR 0032). Installation = transactional apply of the
 * declarative `provides` via the **existing** seam apply paths (no parallel mechanism, no
 * eval). Level B adds: capability enforcement (declared ⊆ held, used ⊆ declared),
 * signature/provenance status, semver updates with version rollback and an opt-in governance gate
 * (two-person approval). Everything audit-logged.
 */

export interface SkillCtx {
  username: string;
  isAdmin: boolean;
}

export interface SkillRow {
  id: number;
  key: string;
  name: string;
  version: string;
  description: string | null;
  author: string | null;
  source: string;
  status: string;
  manifest: Record<string, unknown>;
  signature: string | null;
  verified: boolean;
  signer: string | null;
  capabilities: string[];
  installedAt: string | null;
  installedBy: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
  createdBy: string;
  createdAt: string;
}

interface SkillDbRow {
  id: number;
  key: string;
  name: string;
  version: string;
  description: string | null;
  author: string | null;
  source: string;
  status: string;
  manifest: Record<string, unknown>;
  signature: string | null;
  installed_at: Date | null;
  installed_by: string | null;
  approved_by: string | null;
  approved_at: Date | null;
  created_by: string;
  created_at: Date;
}

function mapSkill(r: SkillDbRow): SkillRow {
  const { verified, signer } = verifySkillSignature(r.manifest, r.signature, getTrustedKeys());
  const requires = (r.manifest as { requires?: unknown }).requires;
  // Displayed details without effective control/direction characters (K1): an already installed skill
  // might carry them; strict reading rejects them for new versions.
  const lesbar = (v: string | null | undefined) =>
    v === null || v === undefined ? null : ohneSteuerzeichen(v);
  return {
    id: r.id,
    key: r.key,
    name: ohneSteuerzeichen(r.name),
    version: ohneSteuerzeichen(r.version),
    description: lesbar(r.description),
    author: lesbar(r.author),
    source: r.source,
    status: r.status,
    manifest: r.manifest,
    signature: r.signature,
    verified,
    signer: signer ?? null,
    capabilities: Array.isArray(requires) ? (requires as string[]).map(ohneSteuerzeichen) : [],
    installedAt: r.installed_at ? r.installed_at.toISOString() : null,
    installedBy: r.installed_by,
    approvedBy: r.approved_by,
    approvedAt: r.approved_at ? r.approved_at.toISOString() : null,
    createdBy: r.created_by,
    createdAt: r.created_at.toISOString(),
  };
}

export async function listSkills(): Promise<SkillRow[]> {
  const res = await pool.query<SkillDbRow>('SELECT * FROM app.skill ORDER BY key');
  return res.rows.map(mapSkill);
}

async function getSkillDbRow(id: number): Promise<SkillDbRow> {
  const res = await pool.query<SkillDbRow>('SELECT * FROM app.skill WHERE id = $1', [id]);
  const row = res.rows[0];
  if (!row) throw new AppError(404, 'SKILL_NOT_FOUND', 'Skill not found');
  return row;
}

export async function getSkill(id: number): Promise<SkillRow> {
  return mapSkill(await getSkillDbRow(id));
}

// ── Apply/Remove via the seam registry (in the caller's transaction) ───────────

async function applyProvides(
  db: SkillSeamDb,
  parsed: ParsedSkill,
  ctx: SkillSeamContext
): Promise<void> {
  for (const provide of parsed.provides) {
    const seam = getSkillSeam(provide.seam);
    if (!seam) throw new AppError(400, 'VALIDATION_ERROR', `unknown seam '${provide.seam}'`);
    await seam.apply(db, provide.content, ctx);
  }
}

async function removeProvides(
  db: SkillSeamDb,
  parsed: ParsedSkill,
  ctx: SkillSeamContext
): Promise<void> {
  for (const provide of [...parsed.provides].reverse()) {
    const seam = getSkillSeam(provide.seam);
    if (!seam) continue;
    await seam.remove(db, provide.content, ctx);
  }
}

/** Replace the grant rows (skill_grant) from a manifest's declared `requires`. */
async function replaceGrants(
  db: Pick<PoolClient, 'query'>,
  skillId: number,
  requires: string[]
): Promise<void> {
  await db.query('DELETE FROM app.skill_grant WHERE skill_id = $1', [skillId]);
  for (const capability of requires) {
    await db.query('INSERT INTO app.skill_grant (skill_id, capability) VALUES ($1, $2)', [
      skillId,
      capability,
    ]);
  }
}

/** Governance gate (AL4): with `SKILL_REQUIRE_APPROVAL` active, a second admin must have approved. */
function assertGovernanceApproved(row: { approved_by: string | null }): void {
  if (!config.skillRequireApproval) return;
  if (!row.approved_by) {
    throw new AppError(403, 'FORBIDDEN', 'skill activation requires approval by a second admin');
  }
}

/**
 * New content for an **active** skill (update, rollback to a version) — ADR 0172.
 *
 * Previously `updateSkill`/`restoreSkillVersion` applied the new `provides` immediately, without the
 * bolts of `activateSkill`: with `SKILL_REQUIRE_APPROVAL` one had a harmless skill approved
 * and then pushed other content in via update that no second admin had ever seen. The approval
 * belongs to the **content** (which is why the update has always reset it) — so the new content may
 * go live only the way any other does: with the gate active the skill becomes a draft (the old
 * artifacts are dropped, because the row no longer knows the old content), and only approval +
 * activating put the new one into effect. Without the gate it stays with immediate applying — but not
 * with the skill module switched off, which also blocks `activateSkill`.
 *
 * Returns whether the skill stays active.
 */
async function assertMayGoLive(row: { status: string }): Promise<boolean> {
  if (row.status !== 'active') return false;
  await assertFeatureEnabled('skills');
  return !config.skillRequireApproval;
}

/** The `http-connector` contents of a (stored or new) manifest. */
function konnektorInhalte(manifest: unknown): unknown[] {
  const provides = (manifest as { provides?: Array<{ seam?: unknown; content?: unknown }> } | null)
    ?.provides;
  return Array.isArray(provides)
    ? provides.filter((p) => p?.seam === 'http-connector').map((p) => p.content)
    : [];
}

/**
 * For the audit of update and rollback (ADR 0449, M2; final round N4): the hosts of the
 * connector templates before and after, which templates are new/removed/changed and every change
 * to the connection — the same list as the follow-up question, because an update via the API has none. Values of
 * headers are not in it (only their names): they could be keys.
 */
function konnektorRechner(
  alt: unknown,
  neu: unknown
): {
  konnektorRechner?: { vorher: string[]; nachher: string[] };
  konnektorVorlagen?: Array<{ key: string; art: string }>;
  konnektorVerbindung?: Array<{ vorlage: string; feld: string; vorher?: string; nachher?: string }>;
} {
  const a = konnektorInhalte(alt);
  const n = konnektorInhalte(neu);
  if (a.length === 0 && n.length === 0) return {};
  const vergleich = vergleicheSkillVorlagen(a, n);
  return {
    konnektorRechner: { vorher: skillVorlagenRechner(a), nachher: skillVorlagenRechner(n) },
    konnektorVorlagen: vergleich
      .filter((v) => v.art !== 'gleich')
      .map((v) => ({ key: v.key, art: v.art })),
    konnektorVerbindung: vergleich.flatMap((v) =>
      v.verbindung.map((x) =>
        x.feld.includes('defaultHeaders.')
          ? { vorlage: v.key, feld: x.feld }
          : { vorlage: v.key, feld: x.feld, vorher: x.vorher, nachher: x.nachher }
      )
    ),
  };
}

/**
 * Which origin a **new** version gets that a human submits as an update (ADR 0449,
 * final round N1): `agent` as long as any `provides` piece of the new version comes content-identical from a
 * version of this skill's assistant — the current one (if it is `agent`) or a
 * snapshot with `source: agent`; compared via the canonical form of seam and content, without `meta`.
 * Otherwise `manual`. Otherwise the marker could be stripped with a content-identical update (only a new version).
 */
export async function quelleNachUpdate(
  row: { id: number; source: string; manifest: unknown },
  neuesManifest: { provides: Array<{ seam: string; content?: unknown }> },
  db: Pick<PoolClient, 'query'> = pool
): Promise<'agent' | 'manual'> {
  const stuecke = (m: unknown) =>
    ((m as { provides?: Array<{ seam?: unknown; content?: unknown }> } | null)?.provides ?? []).map(
      (p) => canonicalJson({ seam: p?.seam, content: p?.content })
    );
  const vomAssistenten = new Set<string>(row.source === 'agent' ? stuecke(row.manifest) : []);
  const snaps = await db.query<{ snapshot: Record<string, unknown> }>(
    "SELECT snapshot FROM app.skill_version WHERE skill_id = $1 AND snapshot->>'source' = 'agent'",
    [row.id]
  );
  for (const r of snaps.rows)
    for (const x of stuecke(r.snapshot['manifest'])) vomAssistenten.add(x);
  if (vomAssistenten.size === 0) return 'manual';
  return stuecke(neuesManifest).some((x) => vomAssistenten.has(x)) ? 'agent' : 'manual';
}

function parseSemver(v: string): [number, number, number] {
  const core = (v.split('-')[0] ?? '0').split('.');
  return [Number(core[0] ?? 0), Number(core[1] ?? 0), Number(core[2] ?? 0)];
}

/** a >= b numerically across major.minor.patch (pre-release tags ignored for ordering). */
function semverGte(a: string, b: string): boolean {
  const [a1, a2, a3] = parseSemver(a);
  const [b1, b2, b3] = parseSemver(b);
  if (a1 !== b1) return a1 > b1;
  if (a2 !== b2) return a2 > b2;
  return a3 >= b3;
}

// ── Lifecycle ─────────────────────────────────────────────────────────────────

/**
 * Create a skill (draft) from a manifest; optionally activate it (apply) in the same transaction.
 * Validates capability self-consistency (used ⊆ declared); activation also enforces the installer's
 * held capabilities and the governance gate. A duplicate `key` is a conflict (use updateSkill).
 */
export async function installSkill(input: InstallSkillInput, ctx: SkillCtx): Promise<SkillRow> {
  const parsed = parseSkillManifest(input.manifest);
  assertCapabilitiesDeclared(parsed);
  const { meta } = parsed.manifest;

  if (input.activate) {
    // The same bolts as `activateSkill` — including the module switch (ADR 0172).
    await assertFeatureEnabled('skills');
    assertCapabilitiesHeld(parsed.manifest.requires, heldCapabilities(ctx));
    // governance: a self-created skill has no second approver yet → blocked when the gate is on
    assertGovernanceApproved({ approved_by: null });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const status = input.activate ? 'active' : 'draft';
    const inserted = await client.query<SkillDbRow>(
      `INSERT INTO app.skill
         (key, name, version, description, author, source, status, manifest, signature, installed_at, installed_by, created_by)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *`,
      [
        meta.key,
        meta.name,
        meta.version,
        meta.description ?? null,
        meta.author ?? null,
        input.source,
        status,
        JSON.stringify(parsed.manifest),
        input.signature ?? null,
        input.activate ? new Date() : null,
        input.activate ? ctx.username : null,
        ctx.username,
      ]
    );
    const skill = inserted.rows[0]!;
    await replaceGrants(client, skill.id, parsed.manifest.requires);
    if (input.activate) {
      const seamCtx: SkillSeamContext = {
        skillKey: meta.key,
        skillId: skill.id,
        username: ctx.username,
      };
      await applyProvides(client, parsed, seamCtx);
      await writeVersionSnapshot(
        client,
        'skill',
        skill.id,
        // The origin of the version travels in the snapshot (M3): a rollback knows whether it came from
        // the assistant.
        { manifest: parsed.manifest, version: meta.version, source: input.source, aktiv: true },
        ctx.username,
        'activate'
      );
    }
    await client.query('COMMIT');
    await audit({
      username: ctx.username,
      action: input.activate ? 'activate' : 'create',
      objectType: 'skill',
      objectId: meta.key,
      after: {
        version: meta.version,
        provides: parsed.provides.length,
        status,
        capabilities: parsed.manifest.requires,
      },
    });
    return mapSkill(skill);
  } catch (err) {
    await client.query('ROLLBACK');
    if (typeof err === 'object' && err !== null && (err as { code?: string }).code === '23505') {
      throw new AppError(409, 'CONFLICT', `Skill '${input.manifest.meta.key}' already exists`);
    }
    throw err;
  } finally {
    client.release();
  }
}

/** Apply the provides of a draft skill and mark it active (idempotent if already active). */
export async function activateSkill(id: number, ctx: SkillCtx): Promise<SkillRow> {
  await assertFeatureEnabled('skills'); // instance-wide module switch: do not take skills live
  const row = await getSkillDbRow(id);
  if (row.status === 'active') return mapSkill(row);
  const parsed = parseSkillManifest(row.manifest);
  assertCapabilitiesDeclared(parsed);
  assertCapabilitiesHeld(parsed.manifest.requires, heldCapabilities(ctx));
  assertGovernanceApproved(row);
  const seamCtx: SkillSeamContext = { skillKey: row.key, skillId: row.id, username: ctx.username };

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await applyProvides(client, parsed, seamCtx);
    const updated = await client.query<SkillDbRow>(
      `UPDATE app.skill SET status = 'active', installed_at = NOW(), installed_by = $2, updated_at = NOW()
       WHERE id = $1 RETURNING *`,
      [id, ctx.username]
    );
    await writeVersionSnapshot(
      client,
      'skill',
      id,
      { manifest: parsed.manifest, version: row.version, source: row.source, aktiv: true },
      ctx.username,
      'activate'
    );
    await client.query('COMMIT');
    await audit({
      username: ctx.username,
      action: 'activate',
      objectType: 'skill',
      objectId: row.key,
      after: { provides: parsed.provides.length, capabilities: parsed.manifest.requires },
    });
    return mapSkill(updated.rows[0]!);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/** Remove the applied artifacts and return the skill to draft (idempotent if already draft). */
export async function deactivateSkill(id: number, ctx: { username: string }): Promise<SkillRow> {
  const row = await getSkillDbRow(id);
  if (row.status !== 'active') return mapSkill(row);
  // Removing does not check strictly — a skill stays removable (ADR 0449).
  const parsed = parseSkillManifest(row.manifest, { pruefen: false });
  const seamCtx: SkillSeamContext = { skillKey: row.key, skillId: row.id, username: ctx.username };

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await removeProvides(client, parsed, seamCtx);
    const updated = await client.query<SkillDbRow>(
      `UPDATE app.skill SET status = 'draft', installed_at = NULL, installed_by = NULL, updated_at = NOW()
       WHERE id = $1 RETURNING *`,
      [id]
    );
    await client.query('COMMIT');
    await audit({
      username: ctx.username,
      action: 'deactivate',
      objectType: 'skill',
      objectId: row.key,
    });
    return mapSkill(updated.rows[0]!);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/** Uninstall: remove any applied artifacts, then delete the skill (cascades versions/grants). */
export async function uninstallSkill(id: number, ctx: { username: string }): Promise<void> {
  const row = await getSkillDbRow(id);
  const seamCtx: SkillSeamContext = { skillKey: row.key, skillId: row.id, username: ctx.username };

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if (row.status === 'active') {
      await removeProvides(client, parseSkillManifest(row.manifest, { pruefen: false }), seamCtx);
    }
    await client.query('DELETE FROM app.skill WHERE id = $1', [id]);
    await client.query('COMMIT');
    await audit({
      username: ctx.username,
      action: 'delete',
      objectType: 'skill',
      objectId: row.key,
    });
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/** Governance: a second admin (≠ creator) approves a draft so it may be activated (AL4). */
export async function approveSkill(id: number, ctx: { username: string }): Promise<SkillRow> {
  const row = await getSkillDbRow(id);
  if (row.status !== 'draft') {
    throw new AppError(409, 'CONFLICT', 'only a draft skill can be approved');
  }
  if (row.created_by === ctx.username) {
    throw new AppError(
      403,
      'FORBIDDEN',
      'a skill must be approved by a different admin than its creator'
    );
  }
  const updated = await pool.query<SkillDbRow>(
    'UPDATE app.skill SET approved_by = $2, approved_at = NOW(), updated_at = NOW() WHERE id = $1 RETURNING *',
    [id, ctx.username]
  );
  await audit({
    username: ctx.username,
    action: 'approve',
    objectType: 'skill',
    objectId: row.key,
  });
  return mapSkill(updated.rows[0]!);
}

/**
 * Update a skill in place to a new manifest of the **same key** and a **>= version** (semver-aware).
 * If active, the old artifacts are removed and the new ones applied in one transaction; a version
 * snapshot is written so the change is rollback-able. A new version resets any prior approval — and
 * with the governance gate on, an active skill returns to draft instead (`assertMayGoLive`, ADR 0172).
 */
export async function updateSkill(
  id: number,
  input: { manifest: unknown; signature?: string },
  ctx: SkillCtx
): Promise<SkillRow> {
  const row = await getSkillDbRow(id);
  const parsed = parseSkillManifest(input.manifest);
  assertCapabilitiesDeclared(parsed);
  assertCapabilitiesHeld(parsed.manifest.requires, heldCapabilities(ctx));
  const { meta } = parsed.manifest;
  if (meta.key !== row.key) {
    throw new AppError(
      400,
      'BAD_REQUEST',
      `update must keep the skill key (got '${meta.key}', expected '${row.key}')`
    );
  }
  if (!semverGte(meta.version, row.version)) {
    throw new AppError(
      400,
      'BAD_REQUEST',
      `cannot downgrade ${row.version} → ${meta.version} (use rollback instead)`
    );
  }
  const seamCtx: SkillSeamContext = { skillKey: row.key, skillId: row.id, username: ctx.username };
  const wasActive = row.status === 'active';
  const staysActive = await assertMayGoLive(row);
  // The origin applies to the version (M3) — but stays `agent` as long as content of the assistant
  // comes along unchanged (N1).
  const quelle = await quelleNachUpdate(row, parsed.manifest);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if (wasActive) {
      await removeProvides(client, parseSkillManifest(row.manifest, { pruefen: false }), seamCtx);
      if (staysActive) await applyProvides(client, parsed, seamCtx);
    }
    const updated = await client.query<SkillDbRow>(
      `UPDATE app.skill
         SET name = $2, version = $3, description = $4, author = $5, manifest = $6, signature = $7,
             source = $8,
             approved_by = NULL, approved_at = NULL, updated_at = NOW(),
             status = $9,
             installed_at = CASE WHEN $9 = 'active' THEN installed_at ELSE NULL END,
             installed_by = CASE WHEN $9 = 'active' THEN installed_by ELSE NULL END
       WHERE id = $1 RETURNING *`,
      [
        id,
        meta.name,
        meta.version,
        meta.description ?? null,
        meta.author ?? null,
        JSON.stringify(parsed.manifest),
        input.signature ?? row.signature,
        quelle,
        staysActive ? 'active' : 'draft',
      ]
    );
    await replaceGrants(client, id, parsed.manifest.requires);
    await writeVersionSnapshot(
      client,
      'skill',
      id,
      // `aktiv`: did this version go live? Later activating compares against the last active one (N4).
      { manifest: parsed.manifest, version: meta.version, source: quelle, aktiv: staysActive },
      ctx.username,
      `Update to v${meta.version}`
    );
    await client.query('COMMIT');
    await audit({
      username: ctx.username,
      action: 'update',
      objectType: 'skill',
      objectId: row.key,
      after: {
        version: meta.version,
        capabilities: parsed.manifest.requires,
        status: staysActive ? 'active' : 'draft',
        ...(wasActive && !staysActive ? { awaitingApproval: true } : {}),
        source: quelle,
        ...konnektorRechner(row.manifest, parsed.manifest),
      },
    });
    return mapSkill(updated.rows[0]!);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Roll a skill back to a previous version snapshot (transactional). If active, the current artifacts
 * are removed and the snapshot's artifacts applied; a fresh snapshot records the rollback. Like an
 * update it resets the approval (it belonged to other content), and with the governance gate on an
 * active skill returns to draft (`assertMayGoLive`, ADR 0172).
 */
export async function restoreSkillVersion(
  id: number,
  version: number,
  ctx: SkillCtx
): Promise<SkillRow> {
  const row = await getSkillDbRow(id);
  const snapRes = await pool.query<{ snapshot: Record<string, unknown> }>(
    'SELECT snapshot FROM app.skill_version WHERE skill_id = $1 AND version = $2',
    [id, version]
  );
  const snapshot = snapRes.rows[0]?.snapshot;
  if (!snapshot) throw new AppError(404, 'NOT_FOUND', 'Version not found');
  const manifest = skillManifestSchema.parse(snapshot['manifest']);
  // The origin of the restored version (M3) — older snapshots do not know it, then the current one
  // stays (never silently "manual" over a version that the assistant may have drafted).
  const quelle =
    typeof snapshot['source'] === 'string' &&
    ['manual', 'agent', 'catalog'].includes(snapshot['source'])
      ? snapshot['source']
      : row.source;
  const parsed = parseSkillManifest(manifest);
  assertCapabilitiesDeclared(parsed);
  assertCapabilitiesHeld(parsed.manifest.requires, heldCapabilities(ctx));
  const seamCtx: SkillSeamContext = { skillKey: row.key, skillId: row.id, username: ctx.username };
  const wasActive = row.status === 'active';
  const staysActive = await assertMayGoLive(row);

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if (wasActive) {
      await removeProvides(client, parseSkillManifest(row.manifest, { pruefen: false }), seamCtx);
      if (staysActive) await applyProvides(client, parsed, seamCtx);
    }
    const updated = await client.query<SkillDbRow>(
      `UPDATE app.skill SET name = $2, version = $3, description = $4, author = $5, manifest = $6,
         approved_by = NULL, approved_at = NULL, updated_at = NOW(), source = $7,
         status = $8,
         installed_at = CASE WHEN $8 = 'active' THEN installed_at ELSE NULL END,
         installed_by = CASE WHEN $8 = 'active' THEN installed_by ELSE NULL END
       WHERE id = $1 RETURNING *`,
      [
        id,
        manifest.meta.name,
        manifest.meta.version,
        manifest.meta.description ?? null,
        manifest.meta.author ?? null,
        JSON.stringify(manifest),
        quelle,
        staysActive ? 'active' : 'draft',
      ]
    );
    await replaceGrants(client, id, parsed.manifest.requires);
    const newVersion = await writeVersionSnapshot(
      client,
      'skill',
      id,
      { manifest, version: manifest.meta.version, source: quelle, aktiv: staysActive },
      ctx.username,
      `Restore from v${version}`
    );
    await client.query('COMMIT');
    await audit({
      username: ctx.username,
      action: 'restore',
      objectType: 'skill',
      objectId: row.key,
      after: {
        restoredFrom: version,
        newVersion,
        status: staysActive ? 'active' : 'draft',
        source: quelle,
        ...(wasActive && !staysActive ? { awaitingApproval: true } : {}),
        ...konnektorRechner(row.manifest, manifest),
      },
    });
    return mapSkill(updated.rows[0]!);
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
