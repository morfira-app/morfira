import { z } from 'zod';

import { CONNECTOR_TEMPLATE_FORMAT } from './connector-template.js';

/**
 * Skill manifest (Agentic Low Code, stage A / ADR 0032). A **skill** is a versioned,
 * signable bundle of **declarative** seam artifacts (`provides[]`) plus an explicit
 * permission declaration (`requires[]`). This schema is the structural single source of truth;
 * the **content** validation per `provides` entry delegates to the seam registry
 * (`services/skills/seam-registry.ts`) — hence `seam` is an **open, registry-validated**
 * string and `content` is structurally `unknown` (the respective seam handler parses it strictly).
 *
 * **No code in the manifest.** In stage A a skill carries only declarative artifacts
 * (element type manifests, macro step manifests, …); code layers (WASM/out-of-process) are added
 * **additively** in stage C as further seams, without breaking this schema.
 */

export const skillKeySchema = z
  .string()
  .min(2)
  .max(60)
  .regex(/^[a-z][a-z0-9-]*$/, 'key must be kebab-case (lowercase letters, digits, dashes)');

export const skillSemverSchema = z
  .string()
  .regex(
    /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/,
    'version must be a semver string (e.g. 1.0.0)'
  );

/**
 * Capability vocabulary (stage B / AL3). A capability is `domain:action[:scope]` from a
 * **fixed, extensible** set. It does **not** become a new security engine, but is mapped onto
 * the existing guards (RBAC, SSRF allowlist, read-only, `resolveSecret` scope). Examples:
 * `data:read:<collection>`, `data:write:<collection>`, `net:http:<host|*>`, `net:email`,
 * `secret:read:<prefix>`, `seam:register:<seam-type>`, `app:scope:<appId|any>`, `compute:wasm`.
 */
export interface ParsedCapability {
  domain: string;
  action: string;
  scope?: string;
}

/** Allowed `domain:action` pairs; `scoped` = whether a third `:scope` part is expected. */
const CAPABILITY_SHAPES: Record<string, { scoped: boolean }> = {
  'data:read': { scoped: true },
  'data:write': { scoped: true },
  'net:http': { scoped: true },
  'net:email': { scoped: false },
  'net:plugin': { scoped: true }, // out-of-process plugin host (AL6)
  'secret:read': { scoped: true },
  'seam:register': { scoped: true },
  'app:scope': { scoped: true },
  'compute:wasm': { scoped: false },
  'compute:native': { scoped: false }, // full in-process code via build-time plugin (AL7)
  'compute:ocr': { scoped: false }, // OCR engine over a scanned document (ADR 0033)
};

/** Pure capability parsing: returns the structured form or `null` for an unknown/invalid format. */
export function parseCapability(raw: string): ParsedCapability | null {
  const parts = raw.split(':');
  if (parts.length < 2 || parts.length > 3) return null;
  const [domain, action, scope] = parts;
  if (!domain || !action) return null;
  const shape = CAPABILITY_SHAPES[`${domain}:${action}`];
  if (!shape) return null;
  if (shape.scoped) {
    if (!scope) return null;
    return { domain, action, scope };
  }
  if (scope !== undefined) return null;
  return { domain, action };
}

/**
 * Does the `grant` cover the `required`? Same `domain:action`; for the scope a wildcard
 * (`*`/`any`) of the grant wins over any required scope, otherwise the scope must match exactly.
 */
export function capabilityMatches(grant: string, required: string): boolean {
  if (grant === '*') return true; // universal installer permission (single-tenant admin)
  const g = parseCapability(grant);
  const r = parseCapability(required);
  if (!g || !r) return false;
  if (g.domain !== r.domain || g.action !== r.action) return false;
  if (g.scope === undefined && r.scope === undefined) return true;
  if (g.scope === '*' || g.scope === 'any') return true;
  return g.scope === r.scope;
}

/** A requested capability — format validated against the vocabulary (AL3). */
export const skillCapabilitySchema = z
  .string()
  .min(1)
  .max(150)
  .refine((s) => parseCapability(s) !== null, {
    message: 'unknown capability (expected e.g. data:write:<collection>, net:http:<host>, …)',
  });

/** A single declarative seam artifact; `content` is validated by the seam registry. */
export const skillProvideSchema = z.object({
  seam: z
    .string()
    .min(2)
    .max(60)
    .regex(/^[a-z][a-z0-9-]*$/, 'seam must be a kebab-case seam type'),
  content: z.unknown(),
});
export type SkillProvide = z.infer<typeof skillProvideSchema>;

/**
 * Content of a `transform-fn` seam (stage C / AL5): a pure WASM transform function. `wasm` is
 * the base64-encoded module (imports `env.memory`, exports `transform(i32)->i32`); it runs
 * sandboxed with the `compute:wasm` grant — no network/FS/time.
 */
export const transformFnKeySchema = z
  .string()
  .min(2)
  .max(60)
  .regex(/^[a-z][a-z0-9-]*$/, 'fnKey must be kebab-case');

export const transformFnContentSchema = z.object({
  fnKey: transformFnKeySchema,
  /** base64-encoded WASM module (upper limit ~1.5 MB binary). */
  wasm: z.string().min(1).max(2_000_000),
  description: z.string().max(500).optional(),
});
export type TransformFnContent = z.infer<typeof transformFnContentSchema>;

/**
 * Content of a `remote-step` seam (stage C / AL6): a step whose logic runs in a **separate
 * service**. `serviceUrl` is the http(s) plugin endpoint; the call is capability-gated via
 * `net:plugin:<host>`, optionally with `secretRef` auth (secrets seam).
 */
export const remoteStepKeySchema = z
  .string()
  .min(2)
  .max(60)
  .regex(/^[a-z][a-z0-9-]*$/, 'stepKey must be kebab-case');

export const remoteStepContentSchema = z.object({
  stepKey: remoteStepKeySchema,
  serviceUrl: z
    .string()
    .url()
    .regex(/^https?:\/\//i, 'serviceUrl must be http(s)'),
  secretRef: z.string().max(200).optional(),
  description: z.string().max(500).optional(),
});
export type RemoteStepContent = z.infer<typeof remoteStepContentSchema>;

/**
 * Content of a `build-time-plugin` seam (stage C / AL7, optional). A skill **declares** a
 * dependency on a classic in-process npm plugin that the operator hooks into the
 * build-time registries at deployment (`BACKEND_PLUGINS`). The skill brings **no** code — the
 * manifest refers only to the `pluginKey`; on activation the seam checks whether the plugin
 * is actually loaded (otherwise error). Full in-process power ⇒ `compute:native` capability +
 * redeploy price; deliberately the **escalation level**, not the standard path (see ADR 0003/0032).
 */
export const buildTimePluginKeySchema = z
  .string()
  .min(2)
  .max(60)
  .regex(/^[a-z][a-z0-9-]*$/, 'pluginKey must be kebab-case');

export const buildTimePluginContentSchema = z.object({
  pluginKey: buildTimePluginKeySchema,
  /** npm package name / module specifier (documentation/diagnostics only — the operator loads it via BACKEND_PLUGINS). */
  packageName: z.string().min(1).max(200).optional(),
  version: skillSemverSchema.optional(),
  /** Human-readable list of what the plugin registers (e.g. "action-step: geocode"). */
  provides: z.array(z.string().min(1).max(120)).max(50).default([]),
  description: z.string().max(500).optional(),
});
export type BuildTimePluginContent = z.infer<typeof buildTimePluginContentSchema>;

/**
 * Content of an `http-connector` seam (ADR 0449): **one
 * connector template** — the same file that “From template” accepts as a file and the export produces
 * (`connectorTemplateSchema`, ADR 0447), unchanged. A skill thus supplies only a **selectable
 * template**; a connector is created from it only by a human — switched off.
 *
 * Deliberately **lenient**: here only brand, identifier and size are checked. The strict check against the
 * template format runs on install/activate (seam hook `pruefen`) **and** on every load of the
 * selection — so a skill whose template no longer passes a later, stricter rule stays
 * removable (removal reads the stored manifest with exactly this schema).
 */
export const HTTP_CONNECTOR_SKILL_VORLAGE_MAX_BYTES = 256 * 1024;
/** At most this many connector templates per skill. */
export const HTTP_CONNECTOR_SKILL_VORLAGEN_MAX = 10;

export const httpConnectorSkillContentSchema = z.record(z.unknown()).superRefine((v, ctx) => {
  if (v['format'] !== CONNECTOR_TEMPLATE_FORMAT)
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['format'],
      message: `content must be a Morfira connector template ("format": "${CONNECTOR_TEMPLATE_FORMAT}")`,
    });
  if (typeof v['key'] !== 'string' || v['key'].length === 0 || v['key'].length > 64)
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['key'],
      message: 'content needs the template key (1–64 characters)',
    });
  if (JSON.stringify(v).length > HTTP_CONNECTOR_SKILL_VORLAGE_MAX_BYTES)
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      message: `a connector template in a skill is at most ${HTTP_CONNECTOR_SKILL_VORLAGE_MAX_BYTES / 1024} KiB`,
    });
});
export type HttpConnectorSkillContent = z.infer<typeof httpConnectorSkillContentSchema>;

/** Optional asset reference (bytes via application_resource, R5) — placeholder, enforced from stage B. */
export const skillAssetSchema = z.object({
  key: z.string().min(1).max(100),
  resourceRef: z.string().min(1).max(200),
});

export const skillManifestSchema = z.object({
  meta: z.object({
    key: skillKeySchema,
    version: skillSemverSchema,
    name: z.string().min(1).max(120),
    description: z.string().max(2000).optional(),
    author: z.string().max(120).optional(),
    /** Allowed engine version range (placeholder, enforced from stage B). */
    engineVersion: z.string().max(40).optional(),
  }),
  provides: z.array(skillProvideSchema).min(1).max(50),
  requires: z.array(skillCapabilitySchema).max(50).default([]),
  assets: z.array(skillAssetSchema).max(50).default([]),
});
export type SkillManifest = z.infer<typeof skillManifestSchema>;

export const skillSourceSchema = z.enum(['manual', 'agent', 'catalog']);
export type SkillSource = z.infer<typeof skillSourceSchema>;

/** Create a skill (draft): the manifest + origin; activation (apply) is a separate step. */
export const installSkillSchema = z.object({
  manifest: skillManifestSchema,
  source: skillSourceSchema.default('manual'),
  signature: z.string().max(4000).optional(),
  /** Activate right after creation (apply). Default false — the draft stays inactive. */
  activate: z.boolean().default(false),
});
export type InstallSkillInput = z.infer<typeof installSkillSchema>;

/** Update a skill to a new manifest version (same `key`, semver ≥) (stage B / AL4). */
export const updateSkillSchema = z.object({
  manifest: skillManifestSchema,
  signature: z.string().max(4000).optional(),
});
export type UpdateSkillInput = z.infer<typeof updateSkillSchema>;
