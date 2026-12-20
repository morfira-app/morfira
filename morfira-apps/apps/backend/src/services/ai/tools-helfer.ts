import { AppError } from '../../middleware/error-handler.js';
import type { AgentToolContext } from './tools.js';

/**
 * Small helpers shared by several tool modules (`tools.ts`, `tools-daten.ts`). A file of its own,
 * so that no module has to import from `tools.ts` at runtime — that would be a cycle, because
 * `tools.ts` appends the other blocks to its list.
 */

/** The tool's app — bound to the run's app if the run is bound (ADR 0129). */
export function reqAppId(input: Record<string, unknown>, ctx: AgentToolContext): number {
  // `0` is never an app — the model writes it instead of "omit" (finding D17); it counts as not given.
  const genannt =
    typeof input['appId'] === 'number' && input['appId'] !== 0
      ? (input['appId'] as number)
      : undefined;
  if (ctx.lockedAppId != null) {
    // Reject, do not silently replace: an agent that names a foreign app has a wrong plan — it
    // should correct it, not unnoticed do the right thing.
    if (genannt != null && genannt !== ctx.lockedAppId) {
      throw new AppError(
        403,
        'FORBIDDEN',
        `This run is locked to app ${ctx.lockedAppId}; it cannot touch app ${genannt}. Omit appId.`
      );
    }
    return ctx.lockedAppId;
  }
  const id = genannt ?? ctx.appId;
  if (id == null) throw new AppError(400, 'BAD_REQUEST', 'appId is required');
  return id;
}

/**
 * Caps any value to `max` characters of JSON text — diagnostic data (step outputs,
 * before/after) can be large and would otherwise flood the agent's context window.
 * The capping is expressly marked (no silent truncation, as with the MCP tools).
 */
export function capJson(value: unknown, max: number): unknown {
  if (value == null) return value;
  const text = typeof value === 'string' ? value : JSON.stringify(value);
  if (text.length <= max) return value;
  return { truncated: true, preview: text.slice(0, max) };
}
