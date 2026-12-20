// ── The model of the runtime AI comes from the element's configuration (ADR 0172) ──
// `ai-chat`, `ai-summary`, `knowledge` and `council` send their model in the request body, because
// it may carry tokens that only the browser knows (`@env/${page.elements.auswahl.value}` — a
// choice field controls the model). If the server took it over unchecked, every viewer would pick any
// model of any connection — even the most expensive. Now: a model in the body needs the element
// that configured it, and must match its stored template. Where the template carries a
// browser token, the admin deliberately gave the choice to the user — there any value fits,
// but only at that place in the template (the connection before the first `/` stays fixed, and
// `resolveLlm` restricts it to the global ones and the app's own anyway).

import type { ContextTree } from '@morfira/types';
import { AppError } from '../../middleware/error-handler.js';
import type { ScopedElement } from '../app-scope.js';

/** Which configuration field of each runtime AI element carries the model. */
export const MODELL_FELD: Readonly<Record<string, string>> = {
  'ai-chat': 'model',
  'ai-summary': 'model',
  knowledge: 'knowledgeBase',
  council: 'model',
};

/**
 * The elements that use `/ai/chat` and `/ai/chat/stream`. `spreadsheet` (AI column fill,
 * ADR 0053) has called itself that since ADR 0178, because its fixed system prompt lives on the server; it does not
 * configure a model (no entry in `MODELL_FELD`).
 */
export const CHAT_ELEMENTE: ReadonlySet<string> = new Set([
  'ai-chat',
  'ai-summary',
  'knowledge',
  'spreadsheet',
]);
/** The element that uses `/ai/council`. */
export const COUNCIL_ELEMENTE: ReadonlySet<string> = new Set(['council']);

const TOKEN = /\$\{([^}]*)\}/g;

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/**
 * Value of a `${app.<KEY>}` token, if the server knows it (app variables). Everything else —
 * `page.*`, `params.*`, `flow.*`, unprefixed paths — is determined by the browser, and an empty or
 * unknown app value can turn out differently there (the server does not know, e.g., the app name here):
 * such tokens count as free, so that nothing valid is rejected.
 */
function serverWert(ausdruck: string, context: ContextTree): string | undefined {
  const pfad = (ausdruck.split('|')[0] ?? '').trim();
  if (!pfad.startsWith('app.')) return undefined;
  const wert = (context.app as Record<string, unknown>)[pfad.slice('app.'.length)];
  return typeof wert === 'string' && wert !== '' ? wert : undefined;
}

/**
 * Does `model` match the stored template? Fixed parts must match literally, app variables
 * are substituted with the server's value, every other token stands for arbitrary text.
 */
export function modelMatchesTemplate(
  template: string,
  model: string,
  context: ContextTree
): boolean {
  let muster = '';
  let rest = 0;
  for (const m of template.matchAll(TOKEN)) {
    muster += escapeRegex(template.slice(rest, m.index));
    const wert = serverWert(m[1] ?? '', context);
    muster += wert !== undefined ? escapeRegex(wert) : '[\\s\\S]*';
    rest = m.index + m[0].length;
  }
  muster += escapeRegex(template.slice(rest));
  return new RegExp(`^${muster}$`).test(model);
}

/**
 * The model the request may run with — or `undefined` (then the default chain applies).
 *
 * - No model in the body: nothing to check.
 * - Global admin: free. They create connections and elements themselves anyway; the
 *   validation harness calls the endpoint that way.
 * - Otherwise: only together with the element whose stored template allows the model. An
 *   element without a model template allows none — the user then gets the default model.
 */
export function allowedModel(
  element: ScopedElement | undefined,
  model: string | undefined,
  context: ContextTree,
  isAdmin: boolean
): string | undefined {
  if (model === undefined || model === '') return undefined;
  if (isAdmin) return model;
  if (!element) {
    throw new AppError(
      403,
      'FORBIDDEN',
      'A model may only be chosen through the element that configures it (pageId + elementId)'
    );
  }
  const feld = MODELL_FELD[element.element_type];
  const vorlage = feld ? element.config?.[feld] : undefined;
  if (typeof vorlage !== 'string' || vorlage === '') {
    throw new AppError(403, 'FORBIDDEN', 'This element does not configure a model');
  }
  if (!modelMatchesTemplate(vorlage, model, context)) {
    throw new AppError(403, 'FORBIDDEN', 'The model is not allowed by the element configuration');
  }
  return model;
}
