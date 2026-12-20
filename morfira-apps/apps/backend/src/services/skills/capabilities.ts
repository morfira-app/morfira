import { capabilityMatches } from '@morfira/zod-schemas';
import { AppError } from '../../middleware/error-handler.js';
import type { ParsedSkill } from './manifest.js';

/**
 * Capability enforcement (level B / AL3). **No new security engine** — capabilities are derived
 * statically from the manifest and checked against the declared `requires` (= granted grants).
 * Three guarantees:
 *  1. **Self-consistency** (`assertCapabilitiesDeclared`): a skill may not *use* a capability
 *     that it does not *declare* — otherwise there would be a hidden capability (no hidden capability).
 *  2. **No privilege escalation** (`assertCapabilitiesHeld`): the declared capabilities may not
 *     go beyond those of the installing admin.
 *  3. **Runtime safety net** (`assertStepWithinGrants`, used in `macro-steps.ts`): a
 *     skill-owned macro step without a matching grant fails deterministically with `status:'error'`.
 *
 * Pure (apart from the `AppError` throws) and therefore testable.
 */

/**
 * Hostname of a (possibly token-bearing) URL — `*` if it cannot be determined statically. Deliberately
 * **without port** (`hostname`, not `host`): a `:` in the capability scope would break the `domain:action:scope`
 * parsing, and plugin/HTTP allowlists are host-granular.
 */
function hostOf(url: string): string {
  if (url.includes('${')) return '*';
  try {
    return new URL(url).hostname || '*';
  } catch {
    return '*';
  }
}

type StepRecord = Record<string, unknown>;

/** Capabilities that a single core step consumes at runtime (empty = uncritical). */
const STEP_CAPABILITY_EXTRACTORS: Record<string, (s: StepRecord) => string[]> = {
  upsert_record: (s) => [`data:write:${String(s['collection'] ?? '*')}`],
  delete_record: (s) => [`data:write:${String(s['collection'] ?? '*')}`],
  query_records: (s) => [`data:read:${String(s['collection'] ?? '*')}`],
  write: () => ['data:write:*'], // raw INSERT/UPDATE/DELETE
  http_request: (s) => [`net:http:${hostOf(String(s['url'] ?? ''))}`],
  // The host lives on the connector, not in the step — not statically determinable (ADR 0440).
  connector_call: () => ['net:http:*'],
  send_email: () => ['net:email'],
  wasm_transform: () => ['compute:wasm'], // sandboxed WASM transform (AL5)
  load_resource: () => ['data:read:resource'], // reads the bytes of a stored resource (ADR 0033)
  ocr_extract: () => ['data:read:resource', 'compute:ocr'], // read resource + OCR engine
  ai_vision_extract: () => ['data:read:resource'], // read resource + vision model (LLM path ungated like ai_*)
};

export function requiredCapabilitiesForStep(step: unknown): string[] {
  if (typeof step !== 'object' || step === null) return [];
  const s = step as StepRecord;
  const extractor = STEP_CAPABILITY_EXTRACTORS[String(s['type'] ?? '')];
  return extractor ? extractor(s) : [];
}

/** Union of all capabilities that the `provides` of a skill use (incl. `seam:register:*`). */
export function manifestUsedCapabilities(parsed: ParsedSkill): string[] {
  const used = new Set<string>();
  for (const provide of parsed.provides) {
    used.add(`seam:register:${provide.seam}`);
    if (provide.seam === 'action-step-macro') {
      const body = (provide.content as { body?: unknown[] }).body ?? [];
      for (const step of body) {
        for (const cap of requiredCapabilitiesForStep(step)) used.add(cap);
      }
    }
    // Providing a WASM transform is itself a compute:wasm use (must be declared).
    if (provide.seam === 'transform-fn') used.add('compute:wasm');
    // A remote step calls its service ⇒ net:plugin:<host> must be declared (AL6).
    if (provide.seam === 'remote-step') {
      const url = (provide.content as { serviceUrl?: string }).serviceUrl ?? '';
      used.add(`net:plugin:${hostOf(url)}`);
    }
    // A build-time plugin runs with full in-process code ⇒ compute:native must be declared (AL7).
    if (provide.seam === 'build-time-plugin') used.add('compute:native');
  }
  return [...used];
}

/** Guarantee 1: every *used* capability is covered by a *declared* `requires` entry. */
export function assertCapabilitiesDeclared(parsed: ParsedSkill): void {
  const declared = parsed.manifest.requires;
  const undeclared = manifestUsedCapabilities(parsed).filter(
    (used) => !declared.some((grant) => capabilityMatches(grant, used))
  );
  if (undeclared.length > 0) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      `skill uses undeclared capabilities: ${undeclared.join(', ')}`
    );
  }
}

/** Guarantee 2: the requested capabilities lie within what the installer holds. */
export function assertCapabilitiesHeld(requested: string[], held: string[]): void {
  for (const req of requested) {
    if (!held.some((h) => capabilityMatches(h, req))) {
      throw new AppError(403, 'FORBIDDEN', `installer is not allowed to grant capability '${req}'`);
    }
  }
}

/** Guarantee 3 (runtime): throws if a body step would need a capability that was not granted. */
export function assertStepWithinGrants(step: unknown, grants: Set<string>): void {
  for (const req of requiredCapabilitiesForStep(step)) {
    if (![...grants].some((g) => capabilityMatches(g, req))) {
      throw new Error(`skill step lacks capability '${req}'`);
    }
  }
}

/**
 * Which capabilities does the installing user hold? Single tenant: an admin is the
 * trust boundary and holds everything (`*`); the guard only takes effect once more granular
 * installer roles exist. The mechanism is sharp all the same (proven by test).
 */
export function heldCapabilities(auth: { isAdmin: boolean }): string[] {
  return auth.isAdmin ? ['*'] : [];
}
