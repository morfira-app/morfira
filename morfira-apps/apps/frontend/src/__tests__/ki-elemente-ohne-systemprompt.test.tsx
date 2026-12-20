import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { ContextTree, PageElement } from '@morfira/types';

/**
 * The runtime AI elements no longer send a system prompt, only their identifier (ADR 0178).
 *
 * The server loads the prompt via `pageId` + `elementId` from the stored configuration and
 * substitutes its tokens itself; it rejects a prompt sent along by a non-admin. For that, the
 * element only supplies the values of the page elements that the prompt names — as with
 * reloading via `/resolve`.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de' } }),
}));
const postMock = vi.fn();
vi.mock('../lib/api-client.js', () => ({
  ApiClientError: class ApiClientError extends Error {},
  api: { post: (...args: unknown[]) => postMock(...args), get: vi.fn() },
}));

const { promptElementValues } = await import('../features/elements/prompt-element-values.js');
const { default: AiSummaryElement } =
  await import('../features/elements/ai-summary/AiSummaryElement.js');
const { default: CouncilElement } = await import('../features/elements/council/CouncilElement.js');
const { PageContextProvider } = await import('../features/page-context/PageContextProvider.js');

const PROMPT = 'Fasse für Region ${page.elements.region.value} zusammen, Stand ${sys.TODAY}.';
const REGION = { value: 'Nord', _type: 'input' };
const TABELLE = { value: null, _type: 'table', rows: [{ id: 1 }, { id: 2 }] };

const kontext = {
  params: { projekt: 'P-7' },
  page: {
    PAGE_ID: 5,
    PAGE_NAME: 'Test',
    PAGE_SLUG: 'test',
    elements: { region: REGION, tabelle: TABELLE },
  },
  user: { USERNAME: 'betrachter' },
  app: { APP_ID: 1, APP_NAME: 'Test' },
  sys: { TODAY: '2026-09-24' },
  flow: {},
} as unknown as ContextTree;

describe('promptElementValues', () => {
  it('liefert genau die Elemente, die der Prompt nennt — nicht die ganze Seite', () => {
    expect(promptElementValues(PROMPT, kontext.page.elements)).toEqual({ region: REGION });
  });

  it('erkennt auch die unpräfixierte Form und Ersatzwerte', () => {
    expect(promptElementValues('${elements.tabelle.rows|leer}', kontext.page.elements)).toEqual({
      tabelle: TABELLE,
    });
  });

  it('ohne Prompt oder ohne genanntes Element: nichts', () => {
    expect(promptElementValues(undefined, kontext.page.elements)).toBeUndefined();
    expect(promptElementValues('Sei knapp.', kontext.page.elements)).toBeUndefined();
    expect(
      promptElementValues('${page.elements.fehlt.value}', kontext.page.elements)
    ).toBeUndefined();
    expect(
      promptElementValues('${page.elements.__proto__}', kontext.page.elements)
    ).toBeUndefined();
  });
});

let container: HTMLDivElement;
let root: Root;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  postMock.mockReset();
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

async function rendere(
  Komponente: (props: never) => unknown,
  typ: string,
  config: Record<string, unknown>
) {
  const element = {
    id: 9,
    app_id: 1,
    page_id: 5,
    element_type: typ,
    ref_name: 'ki',
    config,
    data_source: null,
  } as unknown as PageElement;
  await act(async () => {
    root.render(
      createElement(PageContextProvider, {
        initialContext: kontext,
        children: createElement(Komponente as never, {
          element,
          initialData: [],
          appId: 1,
          pageId: 5,
        }),
      })
    );
  });
  for (let i = 0; i < 5; i++) await act(async () => new Promise((r) => setTimeout(r, 5)));
}

describe('die Elemente nennen sich statt ihres Prompts', () => {
  it('ai-summary: Kennung und genannte Werte, kein systemPrompt', async () => {
    postMock.mockResolvedValue({ data: { reply: 'Zusammenfassung' } });
    await rendere(AiSummaryElement as never, 'ai-summary', { systemPrompt: PROMPT });

    const [pfad, body] = postMock.mock.calls[0] as [string, Record<string, unknown>];
    expect(pfad).toBe('/api/apps/1/ai/chat');
    expect(body).not.toHaveProperty('systemPrompt');
    expect(body).toMatchObject({ pageId: 5, elementId: 9, elements: { region: REGION } });
  });

  it('council: Kennung und genannte Werte, kein systemPrompt', async () => {
    postMock.mockResolvedValue({
      data: {
        answer: 'ok',
        council: { turns: [], agreements: [], disagreements: [], stances: {}, failed: [] },
      },
    });
    await rendere(CouncilElement as never, 'council', {
      question: 'Was tun?',
      model: '@env/rat',
      systemPrompt: PROMPT,
    });
    await act(async () => {
      (container.querySelector('button') as HTMLButtonElement).click();
    });

    const [pfad, body] = postMock.mock.calls[0] as [string, Record<string, unknown>];
    expect(pfad).toBe('/api/apps/1/ai/council');
    expect(body).not.toHaveProperty('systemPrompt');
    expect(body).toMatchObject({ pageId: 5, elementId: 9, elements: { region: REGION } });
  });
});

/** All source files under `features/elements`, without tests. */
function quellen(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const pfad = join(dir, name);
    if (statSync(pfad).isDirectory()) return name === '__tests__' ? [] : quellen(pfad);
    return /\.tsx?$/.test(name) ? [pfad] : [];
  });
}

describe('Quelltext-Wächter', () => {
  it('kein Laufzeit-Element setzt `systemPrompt` in eine Anfrage (ai-chat, Blatt & alle künftigen)', () => {
    const wurzel = join(dirname(fileURLToPath(import.meta.url)), '..', 'features', 'elements');
    // `systemPrompt?: string` (configuration type) does not count, `systemPrompt:` as a key does.
    const treffer = quellen(wurzel).filter((datei) =>
      /\bsystemPrompt\s*:/.test(readFileSync(datei, 'utf8'))
    );
    expect(treffer).toEqual([]);
  });
});
