import { z } from 'zod';

/**
 * LLM connections (migration 108, ADR 0065): **which** language model backend this instance talks to.
 *
 * As with the connector (ADR 0021) the database holds only connection metadata — the key travels
 * as `secretRef` (`env:KEY` | `db:KEY`) via the secrets seam (G1) and is resolved only at runtime.
 * The `provider` is a registry type (`registerLlmProvider`), not a hard-wired
 * vendor name: OpenRouter, Morfira Core and a local Ollama are all `openai-compatible` and
 * differ only in base URL, key and headers.
 */

/**
 * The slug appears in the model identifier (`@<slug>/<model>`) and thereby travels into stored
 * configs. Hence narrowly defined: lowercase letters, digits, hyphen — no `/` (it separates slug
 * and model) and no `@` (it introduces the identifier).
 */
export const llmConnectionSlugSchema = z
  .string()
  .min(2)
  .max(60)
  .regex(/^[a-z0-9][a-z0-9-]*$/, 'slug must be lowercase letters, digits and hyphens');

export const llmConnectionConfigSchema = z.object({
  /** Base URL of the gateway, incl. version (`https://openrouter.ai/api/v1`). */
  baseUrl: z.string().url().optional(),
  /** Default model of this connection when a call names none (without `@slug/` prefix). */
  defaultModel: z.string().max(200).optional(),
  /** Additional headers per request (e.g. OpenRouter's `HTTP-Referer`/`X-Title`). No secrets. */
  headers: z.record(z.string()).optional(),
  timeoutSeconds: z.number().int().positive().max(3600).optional(),
  agentMaxTokens: z.number().int().positive().max(200_000).optional(),
  chatMaxTokens: z.number().int().positive().max(200_000).optional(),
  /**
   * Send the end user's identity along (`X-End-User`). Necessary for Morfira Core so that its
   * knowledge ACL applies fail-closed (ADR-018) — for a third-party cloud vendor a baseless
   * disclosure of personal data. Hence off unless explicitly set.
   */
  forwardEndUser: z.boolean().optional(),
  /**
   * Does this connection leave the house? (ADR 0186.) If the
   * field is missing, the default from the address applies (`defaultDataLocation` in `@morfira/builder-shared`:
   * loopback, private networks, bundle service names ⇒ `local`, otherwise `external`); if set it is the
   * admin's decision and wins. PII protection (`piiAction`) hangs on `external`.
   */
  dataLocation: z.enum(['local', 'external']).optional(),
  /**
   * What happens to personal-data patterns before a call leaves the house (ADR 0255).
   * If the field is missing, `external` defaults to `pseudonymize`; on a local connection it has
   * no effect. The same list as `PII_ACTIONS` in `@morfira/builder-shared` (guard in the tests).
   */
  piiAction: z.enum(['pseudonymize', 'redact', 'block', 'measure', 'off']).optional(),
  /**
   * Whether images and PDFs may go to this connection (ADR 0256). If the field is missing,
   * `external` defaults to `block`: a text filter cannot
   * protect a scan. On a local connection it has no effect. The same list as `FILE_ACTIONS`.
   */
  fileAction: z.enum(['block', 'allow']).optional(),
  /**
   * How this service turns off a model's thinking (ADR 0550). Local models think before
   * answering, and the thinking counts as output — a call for two sentences then consumes
   * thousands of tokens or runs into the time limit. There is no uniform field for this:
   * `reasoning_effort` sends `"reasoning_effort": "none"`, `enable_thinking` sends
   * `"chat_template_kwargs": {"enable_thinking": false}`. If unspecified, Morfira sends nothing —
   * a service that does not know the field must not fail because of it.
   */
  denkenAus: z.enum(['reasoning_effort', 'enable_thinking']).optional(),
});
export type LlmConnectionConfigInput = z.infer<typeof llmConnectionConfigSchema>;

/**
 * **Is this the connection to Morfira Core?** An OpenAI-compatible connection that sends the user's
 * identity along (`forwardEndUser`) — the same property that marks it as an own installation
 * (ADR-018: a third-party vendor never gets it). One rule for server and UI:
 * the commissioning status asks the Core via this connection (`findCoreConnection`), and the
 * list of LLM connections leads from it to the tab “Modelle im Core” (models in Core) (ADR 0459, 0462).
 */
export function istCoreVerbindung(verbindung: {
  provider: string;
  config: Record<string, unknown>;
}): boolean {
  return (
    verbindung.provider === 'openai-compatible' && verbindung.config['forwardEndUser'] === true
  );
}

/**
 * A secret **reference**, not a secret: `env:NAME` | `db:NAME`.
 *
 * The check exists because exactly that went wrong: a real OpenRouter key landed in the field “Schlüssel-Referenz” (key reference),
 * was stored as a reference — i.e. in **plaintext** in the database —
 * and at call time was looked up as the *name of an environment variable*. Result: a plaintext secret in the
 * DB **and** a 401 whose cause is not apparent from the error text. A field into which one can
 * plausibly enter the wrong thing must reject the wrong thing.
 *
 * Deliberately stricter than the general `secretRefSchema` (`secret.ts`): there a string without a prefix
 * is a valid `env` reference — backward compatible with the earlier `secret_env_key`, and
 * connectors have such legacy data. LLM connections are new; there is nothing to
 * tolerate here, and precisely the tolerance let the plaintext key through.
 */
export const strictSecretRefSchema = z
  .string()
  .regex(
    /^(env|db):.+$/,
    'secretRef muss eine Referenz sein (env:NAME oder db:NAME), nicht das Geheimnis selbst'
  );

/**
 * The key in plaintext — **only on the way in**. The server stores it encrypted in the
 * secret store and keeps only the resulting reference on the connection; it is never
 * returned. This is the path the UI offers: whoever has an API key should be able to
 * enter it without first creating a secret and typing out its name.
 */
const apiKeySchema = z.string().min(8).max(500);

export const createLlmConnectionSchema = z.object({
  name: z.string().min(1).max(100),
  slug: llmConnectionSlugSchema,
  provider: z.string().min(1).max(40),
  config: llmConnectionConfigSchema,
  secretRef: strictSecretRefSchema.optional(),
  apiKey: apiKeySchema.optional(),
});
export type CreateLlmConnectionInput = z.infer<typeof createLlmConnectionSchema>;

export const updateLlmConnectionSchema = z.object({
  name: z.string().min(1).max(100).optional(),
  provider: z.string().min(1).max(40).optional(),
  config: llmConnectionConfigSchema.optional(),
  secretRef: strictSecretRefSchema.optional(),
  apiKey: apiKeySchema.optional(),
  isActive: z.boolean().optional(),
});
export type UpdateLlmConnectionInput = z.infer<typeof updateLlmConnectionSchema>;
