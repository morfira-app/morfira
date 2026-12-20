import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';
import { reportBlockSchema, type EInvoiceInput } from '@morfira/zod-schemas';

import { createEInvoice } from '../services/e-invoice/index.js';
import {
  gemischt,
  normalfall,
  paragraph13b,
  schlussrechnung,
} from './helpers/e-invoice-fixtures.js';
import { blockTypes, renderAlleBausteine, renderSichtteil } from './helpers/sichtteil.js';

/**
 * ADR 0318 (spike V1, condition A6) — the samples for the PDF/A check in CI. With
 * `ZUGFERD_PROBEN_DIR` this run writes ZUGFeRD invoices into the directory;
 * `scripts/check-zugferd-pdfa.sh` then checks them with veraPDF (PDF/A-3b) and Mustang (Factur-X
 * profile rules). Without the variable it is skipped — and the check script aborts if it finds no
 * samples: skipped does not mean passed.
 *
 * Generation goes through the same path as in operation (`createEInvoice` with a report from
 * `ReportDocument` as the visual part), not through rebuilt PDFs — the product is what should be
 * checked.
 */

const dir = process.env['ZUGFERD_PROBEN_DIR'];
const faelle: Record<string, EInvoiceInput> = {
  normalfall,
  paragraph13b,
  // With order number (BT-13) and project (BT-11): in Factur-X EN 16931 the step adds both
  // itself (ADR 0319) — Mustang checks that the profile allows them.
  schlussrechnung: { ...schlussrechnung, 'BT-13': 'Bestellung 4711' },
  gemischt,
};

const pdf = (content: Buffer, filename: string) => ({
  filename,
  contentType: 'application/pdf',
  content,
});

describe.skipIf(!dir)('ZUGFeRD-Proben für veraPDF und Mustang', () => {
  it('der Sichtteil „alle Bausteine“ enthält wirklich jeden Block-Typ', () => {
    type Union = { options: ReadonlyArray<{ shape: { type: { value: string } } }> };
    const alle = (reportBlockSchema as unknown as Union).options.map((o) => o.shape.type.value);
    expect([...blockTypes()].sort()).toEqual([...alle].sort());
  });

  it('schreibt jede Rechnung in beiden ZUGFeRD-Formaten', async () => {
    mkdirSync(dir!, { recursive: true });
    const lv = await renderSichtteil('LV-2026-0110');
    const proben: Array<{ name: string; data: EInvoiceInput; sicht: Buffer; anlagen?: Buffer[] }> =
      Object.entries(faelle).map(([name, data]) => ({ name, data, sicht: Buffer.alloc(0) }));
    for (const p of proben) p.sicht = await renderSichtteil(String(p.data['BT-1']));
    proben.find((p) => p.name === 'schlussrechnung')!.anlagen = [lv];
    proben.push({
      name: 'alle-bausteine',
      data: normalfall,
      sicht: await renderAlleBausteine(),
    });

    let geschrieben = 0;
    for (const p of proben) {
      for (const format of ['zugferd', 'zugferd-xrechnung'] as const) {
        const r = await createEInvoice({
          data: p.data,
          format,
          validation: 'auto',
          pdf: pdf(p.sicht, `${p.name}.pdf`),
          ...(p.anlagen
            ? { attachments: p.anlagen.map((a) => pdf(a, 'Leistungsverzeichnis.pdf')) }
            : {}),
        });
        writeFileSync(join(dir!, `${p.name}.${format}.pdf`), Buffer.from(r.file.base64, 'base64'));
        geschrieben += 1;
      }
    }
    expect(geschrieben).toBe(10);
  }, 120_000);
});
