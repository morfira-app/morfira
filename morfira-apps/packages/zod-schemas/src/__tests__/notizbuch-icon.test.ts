import { describe, it, expect } from 'vitest';
import { isNotebookIcon, notebookFolderStyleSchema, NOTEBOOK_SECTION_COLORS } from '../notebook.js';

/**
 * Icons and colors in the notebook (ADR 0529, Core ADR-091): Apps and Core check with the same rule —
 * what passes here must not be rejected by Core with a 400, otherwise the person would see an error message
 * for a choice that the interface offered. The cases mirror
 * `morfira-core/backend/tests/test_notizbuch_abschnitt_stil.py`.
 */
describe('isNotebookIcon', () => {
  it('nimmt Emojis und Icons aus der Registry', () => {
    for (const gut of ['📁', '✉️', '👩‍💻', '🇩🇪', '★', 'boxicons:bx-home', 'set-1:Name_2']) {
      expect(isNotebookIcon(gut), gut).toBe(true);
    }
  });

  it('weist Wörter, Leerraum, Steuer- und Richtungszeichen, Markup und Überlängen ab', () => {
    for (const schlecht of [
      'Haus',
      '1',
      '📁 ',
      ' ',
      '',
      '<svg>',
      '#ff0000',
      '📁\n',
      '‮📁',
      '‎',
      '📁'.repeat(17),
      'Boxicons:bx-home',
      'boxicons:',
      `x:${'a'.repeat(60)}`,
      42,
      null,
    ]) {
      expect(isNotebookIcon(schlecht), String(schlecht)).toBe(false);
    }
  });
});

describe('notebookFolderStyleSchema', () => {
  const ref = { pageId: 1, elementId: 2, path: 'Kunden' };
  it('nur Farben der Palette, `null` löscht', () => {
    for (const c of NOTEBOOK_SECTION_COLORS)
      expect(notebookFolderStyleSchema.safeParse({ ...ref, color: c, icon: null }).success).toBe(
        true
      );
    expect(notebookFolderStyleSchema.safeParse({ ...ref, color: null, icon: null }).success).toBe(
      true
    );
    expect(
      notebookFolderStyleSchema.safeParse({ ...ref, color: '#2563eb', icon: null }).success
    ).toBe(false);
    expect(
      notebookFolderStyleSchema.safeParse({ ...ref, color: null, icon: 'Ordner' }).success
    ).toBe(false);
  });
});
