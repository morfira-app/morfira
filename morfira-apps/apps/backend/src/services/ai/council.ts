import { councilResultSchema, type CouncilResult } from '@morfira/zod-schemas';

import { AppError } from '../../middleware/error-handler.js';
import { antwortIn } from './antwort-sprache.js';
import { antwortSpracheZuEigenemPrompt } from './chat.js';
import { createChatMessage } from './llm-client.js';

/**
 * Runtime council for the `council` page element (Core ADR-020, Apps ADR 0090).
 *
 * The same design as `runChat` for `ai-chat`: a thin shell around the provider-neutral
 * LLM facade, without an HTTP path of its own to Core. The only difference from the workflow step is the
 * caller — the evaluation is the same, so that the two paths cannot drift apart.
 */
export interface RunCouncilOptions {
  /**
   * The question as **text** — the browser has already resolved the element's template (ADR 0184).
   * Deliberately no context any more at this point: without it nobody can resolve further here.
   */
  question: string;
  model: string;
  /** Already resolved — see `runtimeSystemPrompt` (ADR 0178). */
  systemPrompt?: string;
  appId: number;
  /** The language of the person who asks (`resolveLocale(req)`) — the answer is written in it. */
  sprache: string;
}

export interface CouncilRunOutput {
  /** The answer as text — what a caller sees who only wants to read. */
  answer: string;
  council: CouncilResult;
  /** The answer ended at Core's output limit (ADR 0496) — noted in the run log. */
  truncated?: true;
}

export async function runCouncil(opts: RunCouncilOptions): Promise<CouncilRunOutput> {
  // Question and system prompt arrive already resolved, and **nothing** is resolved further here: the question
  // is resolved by the element in the browser (that is where the values of the other elements live), the prompt by the
  // route from the configuration (ADR 0178). A second pass would evaluate inserted values again
  // — `${app.X}`, typed into a text field, would thus have reached the model as an app variable
  // (ADR 0173, ADR 0184).
  const question = opts.question;
  const system = opts.systemPrompt
    ? `${opts.systemPrompt}\n\n${antwortSpracheZuEigenemPrompt(opts.sprache)}`
    : `Answer the question put to the council. ${antwortIn(opts.sprache)}`;

  const response = await createChatMessage(
    { system, messages: [{ role: 'user', content: question }], model: opts.model },
    'generate',
    { appId: opts.appId, kind: 'council' }
  );

  const parsed = councilResultSchema.safeParse(response.council);
  if (!parsed.success) {
    // The same announcement as in the workflow step: an ordinary model delivers no voices, and
    // a comparison view with a single column would simply be broken for the user.
    throw new AppError(
      502,
      'AI_NO_COUNCIL_RESULT',
      `The selected model "${opts.model}" returned no council result — is it a setup with mode 'council' in Morfira Core?`
    ).withMessageKey('serverErrors.council.noResult', { model: opts.model });
  }
  return {
    answer: response.text,
    council: parsed.data,
    ...(response.truncated ? { truncated: true as const } : {}),
  };
}
