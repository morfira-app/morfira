import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';

/**
 * Filing mail (ADR 0525): the element recognizes a mail by extension or type. The dialog files
 * “nur für mich” (only for me) as long as nobody chooses “Geteilt” (shared), one after another into the chosen section,
 * reports per mail note, duplicate, omitted items or error — and returns the titles for the links
 * in the text (E6), also that of an already filed mail.
 */

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, o?: Record<string, unknown>) => (o ? `${key}:${JSON.stringify(o)}` : key),
    i18n: { language: 'de' },
  }),
}));
const postFile = vi.fn();
vi.mock('../../../../lib/api-client.js', () => ({
  api: { get: vi.fn(), post: vi.fn(), put: vi.fn(), patch: vi.fn(), delete: vi.fn(), postFile },
  ApiClientError: class extends Error {},
}));

const { isMailFile, mailLinks } = await import('../notebook-mail.js');
const { default: NotebookMailDialog } = await import('../NotebookMailDialog.js');
const { ApiClientError } = await import('../../../../lib/api-client.js');
// Re-created in the test: an error with text, as the real class makes it from the response.
const Fehler = ApiClientError as unknown as new (message: string) => Error;

beforeAll(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
});

describe('was eine Mail ist', () => {
  it('Endung oder Typ — Thunderbird, Outlook, gespeicherte Dateien', () => {
    expect(isMailFile({ name: 'Angebot.eml', type: '' })).toBe(true);
    expect(isMailFile({ name: 'Angebot.MSG', type: '' })).toBe(true);
    expect(isMailFile({ name: 'Betreff', type: 'message/rfc822' })).toBe(true);
    expect(isMailFile({ name: 'x', type: 'application/vnd.ms-outlook' })).toBe(true);
    expect(isMailFile({ name: 'bild.png', type: 'image/png' })).toBe(false);
    expect(mailLinks(['A', 'B'])).toBe('[[A]] [[B]]');
  });
});

let container: HTMLElement | undefined;
let root: Root | undefined;
const onFiled = vi.fn();
const onOpen = vi.fn();

async function zeige(files: File[], fixedVisibility?: 'shared' | 'private') {
  const c = document.createElement('div');
  document.body.appendChild(c);
  container = c;
  const r = createRoot(c);
  root = r;
  await act(async () => {
    r.render(
      createElement(NotebookMailDialog, {
        nbRef: { appId: 3, pageId: 9, elementId: 5 },
        files,
        folder: 'Post',
        sections: ['Post', 'Kunden'],
        ...(fixedVisibility ? { fixedVisibility } : {}),
        onFiled,
        onOpen,
        onClose: vi.fn(),
      })
    );
  });
}

const datei = (name: string) => new File(['From: a@b\r\n\r\nx'], name, { type: 'message/rfc822' });
const ergebnis = (title: string, duplicate = false) => ({
  data: {
    duplicate,
    note: { id: `id-${title}`, title, folder: 'Post' },
    attachments: duplicate ? [] : ['a.pdf'],
    original: null,
    skipped: duplicate ? [] : [{ name: 'setup.exe', reason: 'type' }],
  },
});

async function klick(el: Element | null | undefined) {
  if (!el) throw new Error('Element fehlt');
  await act(async () => {
    (el as HTMLElement).click();
    await new Promise((r) => setTimeout(r, 0));
  });
}

afterEach(() => {
  const r = root;
  if (r) act(() => r.unmount());
  container?.remove();
  root = undefined;
  container = undefined;
  postFile.mockReset();
  onFiled.mockReset();
  onOpen.mockReset();
});

describe('NotebookMailDialog (ADR 0525)', () => {
  it('legt privat in den vorbelegten Abschnitt ab, nacheinander, und meldet je Mail', async () => {
    postFile
      .mockResolvedValueOnce(ergebnis('Angebot'))
      .mockResolvedValueOnce(ergebnis('Angebot', true))
      .mockRejectedValueOnce(new Fehler('Not a readable mail'));
    await zeige([datei('a.eml'), datei('a-kopie.eml'), datei('kaputt.eml')]);
    await klick(container!.querySelector('[data-testid="notebook-mail-run"]'));

    const pfade = postFile.mock.calls.map((c) => String(c[0]));
    expect(pfade).toHaveLength(3);
    expect(pfade[0]).toContain('/knowledge/notebook/mail?pageId=9&elementId=5');
    expect(pfade[0]).toContain('visibility=private');
    expect(pfade[0]).toContain('folder=Post');
    expect(pfade[0]).toContain('filename=a.eml');

    const zeilen = [...container!.querySelectorAll('[data-testid="notebook-mail-row"]')].map(
      (z) => z.textContent ?? ''
    );
    expect(zeilen[0]).toContain('notebook.mailDone');
    expect(zeilen[0]).toContain('setup.exe');
    expect(zeilen[1]).toContain('notebook.mailDuplicate');
    expect(zeilen[2]).toContain('Not a readable mail');
    // The already filed one also gets its link in the text — the broken one does not.
    expect(onFiled).toHaveBeenCalledWith(['Angebot', 'Angebot']);
  });

  it('geteilt nur, wenn gewählt; anderer Abschnitt; fest eingestellt heißt keine Wahl', async () => {
    postFile.mockResolvedValue(ergebnis('X'));
    await zeige([datei('x.eml')]);
    await klick(container!.querySelector('[data-testid="notebook-mail-shared"]'));
    const ziel = container!.querySelector<HTMLSelectElement>('[data-testid="notebook-mail-target"]')!;
    act(() => {
      ziel.value = '';
      ziel.dispatchEvent(new Event('change', { bubbles: true }));
    });
    await klick(container!.querySelector('[data-testid="notebook-mail-run"]'));
    const pfad = String(postFile.mock.calls[0]![0]);
    expect(pfad).toContain('visibility=shared');
    expect(pfad).not.toContain('folder=');

    const r = root!;
    act(() => r.unmount());
    container!.remove();
    await zeige([datei('x.eml')], 'shared');
    expect(container!.querySelector('[data-testid="notebook-mail-shared"]')).toBeNull();
  });

  it('Öffnen führt zur Notiz', async () => {
    postFile.mockResolvedValue(ergebnis('Angebot'));
    await zeige([datei('a.eml')]);
    await klick(container!.querySelector('[data-testid="notebook-mail-run"]'));
    const oeffnen = [...container!.querySelectorAll('button')].find(
      (b) => b.textContent === 'notebook.mailOpen'
    );
    await klick(oeffnen);
    expect(onOpen).toHaveBeenCalledWith('id-Angebot');
  });
});
