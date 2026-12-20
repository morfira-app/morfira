import type { TFunction } from 'i18next';

/**
 * Name of the connection the server builds from its environment (`envConnection` in the backend's
 * `services/ai/llm-connections.ts`). Like every server text it is English and stable (ADR 0591);
 * `verbindungs-name.test.ts` keeps both spellings the same.
 */
export const ENV_CONNECTION_NAME = 'Environment (.env)';

/**
 * Pure: a connection name — or a text that contains one (a detail line, a list of names) — with the
 * built-in env connection in the person's language (Mehrsprachigkeit AP12). Every other name is the
 * operator's own and stays as written.
 */
export function verbindungsName(t: TFunction, text: string): string {
  return text.includes(ENV_CONNECTION_NAME)
    ? text.split(ENV_CONNECTION_NAME).join(t('llm.envConnectionName'))
    : text;
}
