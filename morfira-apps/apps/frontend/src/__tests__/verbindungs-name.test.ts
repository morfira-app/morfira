// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import i18next from 'i18next';
import {
  ENV_CONNECTION_NAME,
  verbindungsName,
} from '../features/admin/connections/verbindungs-name.js';
import { checkDetailText } from '../features/admin/betriebs-check-detail.js';

/**
 * The connection the server builds from its environment has an English, stable name (ADR 0591); the
 * frontend shows it in the person's language (Mehrsprachigkeit AP12 — the English walkthrough found
 * „Umgebung (.env)“ on the operations page and in the grants of an app).
 */
const SRC = resolve(import.meta.dirname, '..');
const de = JSON.parse(readFileSync(resolve(SRC, 'locales/de.json'), 'utf8')) as object;
const en = JSON.parse(readFileSync(resolve(SRC, 'locales/en.json'), 'utf8')) as object;

async function tFor(lng: string) {
  const instance = i18next.createInstance();
  await instance.init({
    lng,
    fallbackLng: 'de',
    resources: { de: { translation: de }, en: { translation: en } },
  });
  return instance.t;
}

describe('verbindungsName', () => {
  it('names the env connection exactly as the backend does', () => {
    const backend = readFileSync(
      resolve(SRC, '../../backend/src/services/ai/llm-connections.ts'),
      'utf8'
    );
    expect(backend).toContain(`export const ENV_CONNECTION_NAME = '${ENV_CONNECTION_NAME}';`);
  });

  it('shows the env connection in the person’s language, also inside a longer text', async () => {
    const tDe = await tFor('de');
    expect(verbindungsName(tDe, ENV_CONNECTION_NAME)).toBe('Umgebung (.env)');
    expect(verbindungsName(tDe, `${ENV_CONNECTION_NAME}, OpenRouter`)).toBe(
      'Umgebung (.env), OpenRouter'
    );
    expect(verbindungsName(await tFor('en'), ENV_CONNECTION_NAME)).toBe('Environment (.env)');
  });

  it('leaves the operator’s own names as written', async () => {
    expect(verbindungsName(await tFor('de'), 'Morfira Core')).toBe('Morfira Core');
  });

  it('the operations check formulates the connection in the person’s language', async () => {
    const tDe = await tFor('de');
    const befund = {
      detail: `${ENV_CONNECTION_NAME} · 9 checks`,
      detailKey: 'coreVerbunden',
      detailWerte: { verbindung: ENV_CONNECTION_NAME, anzahl: 9 },
    };
    expect(checkDetailText(befund, tDe, 'de-DE')).toBe('Umgebung (.env) · 9 Prüfungen');
    expect(checkDetailText({ detail: befund.detail }, tDe, 'de-DE')).toBe(
      'Umgebung (.env) · 9 checks'
    );
  });
});
