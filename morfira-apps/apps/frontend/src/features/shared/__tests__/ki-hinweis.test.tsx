import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/**
 * **The AI notice** under every place where a person talks to an AI: that an AI produces the
 * answers and that they can be wrong. It is fixed in the product — no label an app builder sets
 * removes it — so the guard below also checks that each chat surface still renders it.
 */

const SRC = resolve(import.meta.dirname, '../../..');
const de = JSON.parse(readFileSync(resolve(SRC, 'locales/de.json'), 'utf8')) as {
  common: Record<string, string>;
};
const en = JSON.parse(readFileSync(resolve(SRC, 'locales/en.json'), 'utf8')) as {
  common: Record<string, string>;
};

const { deText } = vi.hoisted(() => ({ deText: { wert: '' } }));
deText.wert = de.common['kiHinweis'] ?? '';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string) => (key === 'common.kiHinweis' ? deText.wert : key),
  }),
}));

let KiHinweis: typeof import('../KiHinweis.js').default;
let container: HTMLDivElement;
let root: Root;

beforeAll(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  KiHinweis = (await import('../KiHinweis.js')).default;
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

describe('KI-Hinweis', () => {
  it('sagt auf Deutsch, dass eine KI antwortet und sich irren kann', () => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root.render(createElement(KiHinweis)));
    const p = container.querySelector('[data-testid="ki-hinweis"]');
    expect(p?.textContent).toContain('KI');
    expect(p?.textContent).toContain('falsch');
  });

  it('steht in beiden Sprachen', () => {
    expect(de.common['kiHinweis']).toMatch(/KI/);
    expect(en.common['kiHinweis']).toMatch(/\bAI\b/);
    expect(en.common['kiHinweis']).toMatch(/wrong/);
  });

  it.each([
    'features/mein-assistent/MeinAssistentPanel.tsx',
    'features/assistant/UserAssistantChat.tsx',
    'features/elements/ai-chat/AiChatElement.tsx',
    'features/elements/agent/AgentElement.tsx',
    'features/elements/council/CouncilElement.tsx',
  ])('%s zeigt den Hinweis', (datei) => {
    const quelle = readFileSync(resolve(SRC, datei), 'utf8');
    expect(quelle).toMatch(/<KiHinweis\b/);
  });
});
