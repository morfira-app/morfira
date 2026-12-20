import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

/**
 * Dictation in the notebook (ADR 0522): the button appears only if the service is there; the audio goes with
 * page and element to the route, the text arrives at the caret; without a microphone the button
 * says why.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de-DE' } }),
}));
const getMock = vi.fn();
const postFileMock = vi.fn();
vi.mock('../../../../lib/api-client.js', () => ({
  api: { get: getMock, postFile: postFileMock },
  ApiClientError: class extends Error {},
}));
const verfuegbar = vi.fn(() => true);
const starten = vi.fn();
class MikrofonFehler extends Error {
  constructor(readonly grund: string) {
    super(grund);
  }
}
vi.mock('../../../../lib/mikrofon.js', () => ({
  mikrofonVerfuegbar: () => verfuegbar(),
  aufnahmeStarten: () => starten(),
  MikrofonFehler,
}));

const { default: NoteDictation } = await import('../NoteDictation.js');
const { aufnahmeZeit, dictationInsert } = await import('../note-dictation.js');

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

let root: Root | undefined;
let container: HTMLElement;
const onText = vi.fn();
const warte = () => act(async () => void (await new Promise((r) => setTimeout(r, 0))));
async function zeige() {
  container = document.createElement('div');
  document.body.appendChild(container);
  root = createRoot(container);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  await act(async () =>
    root!.render(
      createElement(
        QueryClientProvider,
        { client },
        createElement(NoteDictation, { appId: 3, pageId: 2, elementId: 9, onText })
      )
    )
  );
  await warte();
}
const knopf = (id: string) => container.querySelector<HTMLButtonElement>(`[data-testid="${id}"]`);

beforeEach(() => {
  getMock.mockReset();
  postFileMock.mockReset();
  starten.mockReset();
  onText.mockReset();
  verfuegbar.mockReturnValue(true);
  getMock.mockResolvedValue({ data: { available: true, maxSeconds: 300 } });
});
afterEach(() => {
  act(() => root?.unmount());
  container.remove();
});

describe('der Knopf', () => {
  it('fehlt, wenn es den Dienst nicht gibt', async () => {
    getMock.mockResolvedValue({ data: { available: false, maxSeconds: 300 } });
    await zeige();
    expect(knopf('note-dictation-start')).toBeNull();
    expect(getMock).toHaveBeenCalledWith('/api/apps/3/ai/dictation/status');
  });

  it('nennt den Grund, wenn der Browser kein Mikrofon hergibt (ohne HTTPS)', async () => {
    verfuegbar.mockReturnValue(false);
    await zeige();
    const k = knopf('note-dictation-start')!;
    expect(k.disabled).toBe(true);
    expect(k.title).toBe('noteEditor.dictationMic.unsicher');
  });
});

describe('aufnehmen, stoppen, Text an die Schreibmarke', () => {
  it('schickt den Ton mit Seite, Element und Sprache und reicht den Text weiter', async () => {
    const ton = new Blob(['ton'], { type: 'audio/webm' });
    starten.mockResolvedValue({ stoppen: () => Promise.resolve(ton), abbrechen: vi.fn() });
    postFileMock.mockResolvedValue({ data: { text: 'Das Gerüst steht.' } });
    await zeige();
    await act(async () => knopf('note-dictation-start')!.click());
    await warte();
    expect(knopf('note-dictation-stop')).not.toBeNull();
    await act(async () => knopf('note-dictation-stop')!.click());
    await warte();
    expect(postFileMock).toHaveBeenCalledWith(
      '/api/apps/3/ai/dictation?pageId=2&elementId=9&language=de',
      ton
    );
    expect(onText).toHaveBeenCalledWith('Das Gerüst steht.');
    expect(knopf('note-dictation-start')).not.toBeNull();
  });

  it('keeps the recording when the transcription fails, and sends it again on request', async () => {
    const ton = new Blob(['ton'], { type: 'audio/webm' });
    starten.mockResolvedValue({ stoppen: () => Promise.resolve(ton), abbrechen: vi.fn() });
    postFileMock.mockRejectedValueOnce(new Error('service down'));
    await zeige();
    await act(async () => knopf('note-dictation-start')!.click());
    await warte();
    await act(async () => knopf('note-dictation-stop')!.click());
    await warte();
    expect(container.querySelector('[role="alert"]')).not.toBeNull();
    expect(knopf('note-dictation-retry')).not.toBeNull();

    postFileMock.mockResolvedValueOnce({ data: { text: 'Zweiter Versuch.' } });
    await act(async () => knopf('note-dictation-retry')!.click());
    await warte();
    expect(postFileMock).toHaveBeenCalledTimes(2);
    expect(postFileMock.mock.calls[1]![1]).toBe(ton);
    expect(onText).toHaveBeenCalledWith('Zweiter Versuch.');
    expect(knopf('note-dictation-retry')).toBeNull();
    expect(knopf('note-dictation-start')).not.toBeNull();
  });

  it('a kept recording can be discarded', async () => {
    starten.mockResolvedValue({
      stoppen: () => Promise.resolve(new Blob(['ton'])),
      abbrechen: vi.fn(),
    });
    postFileMock.mockRejectedValueOnce(new Error('service down'));
    await zeige();
    await act(async () => knopf('note-dictation-start')!.click());
    await warte();
    await act(async () => knopf('note-dictation-stop')!.click());
    await warte();
    await act(async () => knopf('note-dictation-discard')!.click());
    expect(knopf('note-dictation-retry')).toBeNull();
    expect(knopf('note-dictation-start')).not.toBeNull();
    expect(postFileMock).toHaveBeenCalledTimes(1);
  });

  it('verwerfen gibt das Mikrofon frei und schickt nichts', async () => {
    const abbrechen = vi.fn();
    starten.mockResolvedValue({ stoppen: vi.fn(), abbrechen });
    await zeige();
    await act(async () => knopf('note-dictation-start')!.click());
    await warte();
    const verwerfen = container.querySelector<HTMLButtonElement>(
      '[aria-label="noteEditor.dictationCancel"]'
    )!;
    await act(async () => verwerfen.click());
    expect(abbrechen).toHaveBeenCalled();
    expect(postFileMock).not.toHaveBeenCalled();
  });

  it('eine verweigerte Erlaubnis und eine leere Aufnahme werden gesagt, nicht verschluckt', async () => {
    starten.mockRejectedValueOnce(new MikrofonFehler('verweigert'));
    await zeige();
    await act(async () => knopf('note-dictation-start')!.click());
    await warte();
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      'noteEditor.dictationMic.verweigert'
    );
    starten.mockResolvedValue({ stoppen: () => Promise.resolve(new Blob([])), abbrechen: vi.fn() });
    await act(async () => knopf('note-dictation-start')!.click());
    await warte();
    await act(async () => knopf('note-dictation-stop')!.click());
    await warte();
    expect(container.querySelector('[role="alert"]')?.textContent).toBe(
      'noteEditor.dictationEmpty'
    );
    expect(onText).not.toHaveBeenCalled();
  });
});

describe('die Bausteine (rein)', () => {
  it('der Text bekommt den Abstand, den die Stelle braucht, und einen dahinter', () => {
    expect(dictationInsert('Satz.', ' Das Gerüst   steht. ')).toBe(' Das Gerüst steht. ');
    expect(dictationInsert(' ', 'Weiter.')).toBe('Weiter. ');
    expect(dictationInsert('', 'Anfang.')).toBe('Anfang. ');
    expect(dictationInsert('x', '   ')).toBe('');
  });
  it('die Aufnahmezeit als m:ss', () => {
    expect(aufnahmeZeit(0)).toBe('0:00');
    expect(aufnahmeZeit(75.4)).toBe('1:15');
  });
});
