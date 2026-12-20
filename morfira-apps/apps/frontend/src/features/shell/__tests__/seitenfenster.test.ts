// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { seitenfensterKlasse } from '../seitenfenster.js';

/**
 * GUARD for ADR 0495: the collapsed assistant window casts no
 * shadow into the screen. It stands shifted to the right by its width beside the screen; its
 * `shadow-2xl` reached about 38 px in — the gray gradient at the right edge of every page.
 */

const SRC = resolve(process.cwd(), 'src');

describe('Seitenfenster der Assistenten', () => {
  it('geschlossen: verschoben und ohne Schatten', () => {
    const k = seitenfensterKlasse(false).split(' ');
    expect(k).toContain('translate-x-full');
    expect(k).toContain('shadow-none');
    expect(k).not.toContain('shadow-2xl');
  });

  it('offen: an seinem Platz, mit Schatten', () => {
    const k = seitenfensterKlasse(true).split(' ');
    expect(k).toContain('translate-x-0');
    expect(k).toContain('shadow-2xl');
  });

  it('beide Assistenten nehmen die Klasse von hier — keiner trägt den Schatten selbst', () => {
    for (const datei of [
      'features/shell/AiAssistantPanel.tsx',
      'features/assistant/UserAssistantPanel.tsx',
    ]) {
      const text = readFileSync(resolve(SRC, datei), 'utf8');
      expect(text, datei).toContain('className={seitenfensterKlasse(open)}');
      expect(text, datei).not.toContain('shadow-2xl');
    }
  });
});
