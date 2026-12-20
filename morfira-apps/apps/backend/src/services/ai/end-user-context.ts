import { AsyncLocalStorage } from 'node:async_hooks';
import { normalizeLocale } from '../locale.js';

/**
 * Who is making the request right now — available to the whole call tree of a request.
 *
 * Morfira Core has enforced the permissions on knowledge **fail-closed** since ADR-018: without
 * an identity passed along, a caller sees only public documents. So Apps has to pass the logged-in user
 * down to the Core call — and that sits many layers below the route (route →
 * runChat → llm-client → provider), reachable from ai-chat elements, AI action steps, workflows
 * and skills alike.
 *
 * Deliberately as context instead of as a parameter through every signature: a passed-through parameter will
 * sooner or later be forgotten on some path, and “forgotten” would here mean silently losing the identity
 * — exactly the pattern that led to finding S-02 in Core. It is the counterpart to
 * Core's `current_principal` ContextVar.
 *
 * No process-wide state: the storage lives per request and disappears with it; it holds
 * nothing authoritative that would stand in the way of a later multi-replica capability.
 */
export interface EndUser {
  /** Login name — becomes the author of a note in Core and the ACL attribute `user:<name>`. */
  username: string;
  /** Groups/roles from the identity source — in Core the ACL attributes of retrieval. */
  groups: string[];
  /**
   * The language the person reads in (two letters, ADR 0589; Mehrsprachigkeit AP9) — Core answers
   * and writes for them in it (Core ADR-112, header `X-End-User-Language`). Missing: Core falls back
   * to `Accept-Language`, then to its own instance language. Old Cores ignore the header.
   */
  language?: string;
}

const storage = new AsyncLocalStorage<EndUser>();

/** Runs `fn` while `identity` counts as the current end user (the duration of a request). */
export function runWithEndUser<T>(identity: EndUser, fn: () => T): T {
  return storage.run(identity, fn);
}

/** The end user of the running request, or `undefined` outside one. */
export function getEndUser(): EndUser | undefined {
  return storage.getStore();
}

/**
 * Identity headers for a server-to-server call to Core (ADR-018). Intentionally empty without an active
 * end user: then Apps claims no identity, and Core answers with what is
 * public — instead of accidentally with the rights of the server key.
 *
 * Works only if the Apps→Core key carries the permission scope `act_as`; otherwise Core
 * ignores the headers (a key alone must not claim a foreign identity).
 */
export function endUserHeaders(): Record<string, string> {
  const user = getEndUser();
  if (!user) return {};
  const headers: Record<string, string> = { 'X-End-User': user.username };
  if (user.groups.length > 0) headers['X-End-User-Groups'] = user.groups.join(',');
  const language = normalizeLocale(user.language);
  if (language) headers['X-End-User-Language'] = language;
  return headers;
}
