import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { NotebookNote } from '../notebook-model.js';

/**
 * Saving in the notebook since ADR 0520: a conflict is merged instead of decided, an
 * unsaved draft survives reloading, and a failed save is repeated.
 */

class Fehler extends Error {
  constructor(readonly status: number) {
    super(`HTTP ${status}`);
  }
}
vi.mock('../../../../lib/api-client.js', () => ({ api: {}, ApiClientError: Fehler }));
const updateNote = vi.fn();
const readNote = vi.fn();
const readRevision = vi.fn();
vi.mock('../notebook-api.js', () => ({ updateNote, readNote, readRevision }));

const { useNoteAutosave } = await import('../use-note-autosave.js');
const { readDraft, writeDraft } = await import('../note-draft.js');

const REF = { appId: 1, pageId: 2, elementId: 3 };
const MARKEN = { mine: '<<< ich', theirs: '=== andere', end: '>>>' };
const seite = (bodyMd: string, version = 1, id = 'n1') =>
  ({ id, title: 'Seite', bodyMd, version }) as unknown as NotebookNote;

type Hook = ReturnType<typeof useNoteAutosave>;
let hook: Hook;
let root: Root | undefined;
let container: HTMLElement | undefined;

function Probe({ note }: { note: NotebookNote }) {
  hook = useNoteAutosave(REF, note, 50, { markers: MARKEN });
  return null;
}
async function zeige(note: NotebookNote) {
  container = document.createElement('div');
  root = createRoot(container);
  await act(async () => root!.render(createElement(Probe, { note })));
}
const warte = (ms: number) => act(async () => void (await vi.advanceTimersByTimeAsync(ms)));

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});
beforeEach(() => {
  vi.useFakeTimers();
  window.sessionStorage.clear();
  updateNote.mockReset();
  readNote.mockReset();
  readRevision.mockReset();
});
afterEach(() => {
  act(() => root?.unmount());
  root = undefined;
  vi.useRealTimers();
});

describe('Zusammenführen bei Konflikt', () => {
  it('Änderungen an verschiedenen Stellen werden ohne Rückfrage vereint und gespeichert', async () => {
    await zeige(seite('a\nb\nc'));
    updateNote.mockRejectedValueOnce(new Fehler(409)).mockResolvedValueOnce({ version: 3 });
    readNote.mockResolvedValue({ bodyMd: 'a\nb\nc von anderen', version: 2 });
    await act(async () => hook.setText('a von mir\nb\nc'));
    await warte(60);
    await warte(500);
    expect(hook.state).toBe('saved');
    expect(hook.text).toBe('a von mir\nb\nc von anderen');
    expect(hook.mergedCount).toBe(1);
    expect(updateNote).toHaveBeenLastCalledWith(REF, 'n1', {
      bodyMd: 'a von mir\nb\nc von anderen',
      baseVersion: 2,
    });
  });

  it('dieselbe Stelle geändert: Der Konflikt bleibt stehen, bis der Mensch zusammenführt', async () => {
    await zeige(seite('Preis 100'));
    updateNote.mockRejectedValueOnce(new Fehler(409));
    readNote.mockResolvedValue({ bodyMd: 'Preis 90', version: 2 });
    await act(async () => hook.setText('Preis 120'));
    await warte(60);
    expect(hook.state).toBe('conflict');
    expect(hook.pending?.conflicts).toBe(1);
    expect(hook.text).toBe('Preis 120');
    updateNote.mockResolvedValueOnce({ version: 3 });
    await act(async () => hook.merge());
    expect(hook.text).toBe('<<< ich\nPreis 120\n=== andere\nPreis 90\n>>>');
    expect(hook.state).toBe('saved');
    expect(updateNote).toHaveBeenLastCalledWith(
      REF,
      'n1',
      expect.objectContaining({ baseVersion: 2 })
    );
  });

  it('lässt sich die fremde Fassung nicht holen, bleibt es beim Konflikt mit den alten Wegen', async () => {
    await zeige(seite('a'));
    updateNote.mockRejectedValueOnce(new Fehler(409));
    readNote.mockRejectedValue(new Error('weg'));
    await act(async () => hook.setText('b'));
    await warte(60);
    expect(hook.state).toBe('conflict');
    expect(hook.pending).toBeNull();
  });
});

describe('Entwurfsschutz', () => {
  it('ungespeicherter Text liegt im Sitzungsspeicher und verschwindet nach dem Speichern', async () => {
    await zeige(seite('alt'));
    updateNote.mockResolvedValue({ version: 2 });
    await act(async () => hook.setText('neu'));
    await warte(410);
    expect(readDraft('n1')).toBeNull(); // saved after 50 ms — the draft is gone again
    updateNote.mockRejectedValue(new Fehler(500));
    await act(async () => hook.setText('neuer'));
    await warte(410);
    expect(hook.state).toBe('error');
    expect(readDraft('n1')?.text).toBe('neuer');
  });

  it('ein Entwurf wird beim Öffnen angeboten und auf Wunsch übernommen', async () => {
    writeDraft('n1', { text: 'aus dem Entwurf', base: 1, at: 5 });
    await zeige(seite('gespeichert'));
    expect(hook.draft?.text).toBe('aus dem Entwurf');
    expect(hook.text).toBe('gespeichert');
    updateNote.mockResolvedValue({ version: 2 });
    await act(async () => hook.restoreDraft());
    expect(hook.text).toBe('aus dem Entwurf');
    expect(hook.draft).toBeNull();
    await warte(60);
    expect(updateNote).toHaveBeenCalledWith(REF, 'n1', {
      bodyMd: 'aus dem Entwurf',
      baseVersion: 1,
    });
  });

  it('ein Entwurf, der dem gespeicherten Stand gleicht, wird nicht angeboten', async () => {
    writeDraft('n1', { text: 'gleich', base: 1, at: 5 });
    await zeige(seite('gleich'));
    expect(hook.draft).toBeNull();
    expect(readDraft('n1')).toBeNull();
  });
});

describe('gescheitertes Speichern', () => {
  it('wird von selbst wiederholt', async () => {
    await zeige(seite('alt'));
    updateNote.mockRejectedValueOnce(new Fehler(500)).mockResolvedValueOnce({ version: 2 });
    await act(async () => hook.setText('neu'));
    await warte(60);
    expect(hook.state).toBe('error');
    await warte(8100);
    expect(hook.state).toBe('saved');
    expect(updateNote).toHaveBeenCalledTimes(2);
  });
});

describe('mit KI-Hilfe (ADR 0619)', () => {
  it('der nächste Speichervorgang trägt das Merkmal, der übernächste nicht mehr — die Seite behält es', async () => {
    await zeige(seite('a'));
    expect(hook.aiAssisted).toBe(false);
    updateNote.mockResolvedValueOnce({ version: 2 }).mockResolvedValueOnce({ version: 3 });
    await act(async () => {
      hook.markAiAssisted();
      hook.setText('a mit Hilfe');
    });
    expect(hook.aiAssisted).toBe(true);
    await warte(60);
    expect(updateNote).toHaveBeenLastCalledWith(REF, 'n1', {
      bodyMd: 'a mit Hilfe',
      baseVersion: 1,
      aiAssisted: true,
    });
    await act(async () => hook.setText('a mit Hilfe und mehr'));
    await warte(60);
    expect(updateNote).toHaveBeenLastCalledWith(REF, 'n1', {
      bodyMd: 'a mit Hilfe und mehr',
      baseVersion: 2,
    });
    expect(hook.aiAssisted).toBe(true);
  });

  it('ein gescheitertes Speichern verliert es nicht, und der Entwurf nimmt es mit', async () => {
    await zeige(seite('a'));
    updateNote.mockRejectedValueOnce(new Fehler(500)).mockResolvedValueOnce({ version: 2 });
    await act(async () => {
      hook.markAiAssisted();
      hook.setText('a mit Hilfe');
    });
    await warte(60);
    expect(hook.state).toBe('error');
    await warte(450);
    expect(readDraft('n1')?.aiAssisted).toBe(true);
    await warte(8000);
    expect(hook.state).toBe('saved');
    expect(updateNote).toHaveBeenLastCalledWith(
      REF,
      'n1',
      expect.objectContaining({ aiAssisted: true })
    );
  });

  it('ein wiederhergestellter Entwurf bringt das Merkmal zurück', async () => {
    writeDraft('n1', { text: 'a aus dem Entwurf', base: 1, at: 1, aiAssisted: true });
    await zeige(seite('a'));
    expect(hook.draft?.aiAssisted).toBe(true);
    updateNote.mockResolvedValueOnce({ version: 2 });
    await act(async () => hook.restoreDraft());
    expect(hook.aiAssisted).toBe(true);
    await warte(500);
    expect(updateNote).toHaveBeenLastCalledWith(
      REF,
      'n1',
      expect.objectContaining({ bodyMd: 'a aus dem Entwurf', aiAssisted: true })
    );
  });

  it('eine geladene Seite zeigt es, eine andere Seite ohne Merkmal nicht', async () => {
    await zeige({ ...seite('a'), aiAssisted: true } as NotebookNote);
    expect(hook.aiAssisted).toBe(true);
    await act(async () => root!.render(createElement(Probe, { note: seite('b', 1, 'n2') })));
    expect(hook.aiAssisted).toBe(false);
  });
});
