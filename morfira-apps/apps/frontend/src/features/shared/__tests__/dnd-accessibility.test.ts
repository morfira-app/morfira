// @vitest-environment node
import { describe, expect, it } from 'vitest';
import i18next from 'i18next';
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Active, Over } from '@dnd-kit/core';
import de from '../../../locales/de.json';
import en from '../../../locales/en.json';
import { dndAccessibility } from '../dnd-accessibility.js';

/**
 * Guard: drag and drop speaks to a screen reader in the reader's language (Mehrsprachigkeit AP12).
 *
 * `@dnd-kit` brings English instructions and announcements; every `<DndContext>` replaces them.
 */

const SRC = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');

async function texts(lng: 'de' | 'en') {
  const instance = i18next.createInstance();
  await instance.init({
    lng,
    fallbackLng: false,
    resources: { de: { translation: de }, en: { translation: en } },
  });
  const config = dndAccessibility(instance.t);
  const active = { id: 'el-17' } as unknown as Active;
  const over = { id: 'slot-3' } as unknown as Over;
  const a = config.announcements!;
  return [
    config.screenReaderInstructions!.draggable,
    a.onDragStart({ active }),
    a.onDragOver({ active, over }),
    a.onDragOver({ active, over: null }),
    a.onDragEnd({ active, over }),
    a.onDragEnd({ active, over: null }),
    a.onDragCancel({ active, over: null }),
  ];
}

describe.each(['de', 'en'] as const)('drag-and-drop texts in %s', (lng) => {
  it('are real texts and name no internal id', async () => {
    const all = await texts(lng);
    expect(all.filter((s) => !s || s.startsWith('dragDrop.'))).toEqual([]);
    expect(all.filter((s) => s!.includes('el-17') || s!.includes('slot-3'))).toEqual([]);
  });
});

it('the German instruction is German', async () => {
  const [instruction] = await texts('de');
  expect(instruction).toContain('Leertaste');
});

function files(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) return name === '__tests__' ? [] : files(path);
    return name.endsWith('.tsx') ? [path] : [];
  });
}

describe('every drag-and-drop area', () => {
  it('passes its own accessibility texts to <DndContext>', () => {
    const contexts = files(SRC).filter((f) => /<DndContext\b/.test(readFileSync(f, 'utf8')));
    expect(contexts.length).toBeGreaterThan(0);
    const without = contexts
      .filter((f) => {
        const text = readFileSync(f, 'utf8');
        return text.split(/<DndContext\b/).length !== text.split(/\baccessibility=\{/).length;
      })
      .map((f) => relative(SRC, f));
    expect(without).toEqual([]);
  });
});
