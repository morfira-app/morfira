import { createElement } from 'react';
import { describe, it, expect } from 'vitest';
import { renderToBuffer } from '@react-pdf/renderer';
import { reportBlockSchema, type ReportBlockType } from '@morfira/zod-schemas';

import { ReportDocument } from '../ReportDocument.js';
import { reportBlockRegistry } from '../blocks/index.js';
import { template, data, context } from './fixture.js';

/**
 * Guard for the registry dispatch in the PDF renderer (rule 15k). `ReportDocument.tsx` was a
 * `switch (block.type)` over 16 block types — the same anti-pattern that `engine-dispatch.test.ts`
 * forbids for the backend engines and `report-block-fields.test.ts` for the editor.
 *
 * The renderer had **not a single test** (only the pure helpers in `report-util.test.ts`
 * were covered) — so this test checks not only the registry but really renders the
 * fixture template with **all** block types to a PDF. That way it shows up when a
 * block renderer breaks at runtime, not only at the customer's.
 */

type DiscriminatedLiteralUnion = {
  options: ReadonlyArray<{ shape: { type: { value: string } } }>;
};
const BLOCK_TYPES = (reportBlockSchema as unknown as DiscriminatedLiteralUnion).options.map(
  (o) => o.shape.type.value
);

describe('report block registry ⇔ Zod union', () => {
  it('every block type has a renderer component', () => {
    const missing = BLOCK_TYPES.filter((t) => !reportBlockRegistry[t as ReportBlockType]).sort();
    expect(missing, 'block types without a renderer').toEqual([]);
  });

  it('registers no renderer for a type outside the schema union', () => {
    const known = new Set(BLOCK_TYPES);
    const extra = Object.keys(reportBlockRegistry)
      .filter((t) => !known.has(t))
      .sort();
    expect(extra, 'renderers for unknown block types').toEqual([]);
  });

  it('the fixture template exercises every block type', () => {
    const used = new Set<string>();
    const walk = (blocks: readonly { type: string; columns?: unknown }[]): void => {
      for (const b of blocks) {
        used.add(b.type);
        if (b.type === 'columns' && Array.isArray(b.columns)) {
          for (const col of b.columns) walk(col as { type: string }[]);
        }
      }
    };
    walk(template.blocks);
    const uncovered = BLOCK_TYPES.filter((t) => !used.has(t)).sort();
    expect(uncovered, 'block types missing from the render fixture').toEqual([]);
  });
});

describe('ReportDocument renders every block type', () => {
  it('produces a PDF without throwing', async () => {
    // `renderToBuffer` nominally expects a `ReactElement<DocumentProps>`; our component
    // only returns the `<Document>` internally. The double cast is the documented special case
    // (rule 6) and affects only the test boundary, not the renderer itself.
    const element = createElement(ReportDocument, {
      template,
      data,
      context,
      locale: 'de',
    }) as unknown as Parameters<typeof renderToBuffer>[0];
    const buf = await renderToBuffer(element);
    // A PDF header and more than an empty scaffold — a broken block renderer throws
    // beforehand, an empty one produces a conspicuously small document.
    expect(buf.subarray(0, 5).toString()).toBe('%PDF-');
    expect(buf.length).toBeGreaterThan(4000);
  }, 60000);
});

describe('Bild-Block mit vorab geladenen Bildern (ADR 0170)', () => {
  const render = async (images: Record<string, { src: string } | { failure: 'blocked' }>) => {
    const vorlage = {
      ...template,
      // The template's address points to a file — it must never reach `@react-pdf`.
      blocks: [{ id: 'bild', type: 'image' as const, src: '/etc/hostname', align: 'left' as const }],
    };
    const element = createElement(ReportDocument, {
      template: vorlage,
      data,
      context,
      locale: 'de',
      images,
    }) as unknown as Parameters<typeof renderToBuffer>[0];
    return (await renderToBuffer(element)).toString('latin1');
  };

  it('zeigt nur das vorab Geladene, nie die Adresse der Vorlage', async () => {
    const png =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
    expect(await render({ bild: { src: png } })).toContain('/Subtype /Image');
  }, 60000);

  it('ein abgelehntes Bild wird zum Platzhalter statt zum Abruf', async () => {
    expect(await render({ bild: { failure: 'blocked' } })).not.toContain('/Subtype /Image');
  }, 60000);
});
