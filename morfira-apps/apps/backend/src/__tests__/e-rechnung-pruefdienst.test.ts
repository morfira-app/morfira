import { describe, it, expect } from 'vitest';
import type { EInvoiceInput } from '@morfira/zod-schemas';

import { config } from '../config.js';
import { readFileSync } from 'node:fs';
import { createEInvoice } from '../services/e-invoice/index.js';
import { receiveEInvoice } from '../services/e-invoice/receive.js';
import { renderSichtteil } from './helpers/sichtteil.js';
import {
  gemischt,
  normalfall,
  paragraph13b,
  schlussrechnung,
} from './helpers/e-invoice-fixtures.js';

/**
 * ADR 0315/0316 — the counter-run against a **real** validator. Runs only with
 * `EINVOICE_VALIDATOR_URL` (e.g. a KoSIT daemon from the overlay or
 * `docker run … validator.jar -D`); without it the suite is skipped, not passed.
 *
 * What is here, the phase 1 build passed on 2026-10-23 against KoSIT 1.6.3 with the
 * XRechnung configuration 2026-08-31: every invoice of the demo in every format is accepted
 * without errors — the proof that invoice and mapping are right, not just the pre-check.
 */

const url = config.einvoiceValidatorUrl;
const faelle: Record<string, EInvoiceInput> = {
  normalfall,
  paragraph13b,
  schlussrechnung,
  gemischt,
};
const FORMATE = ['xrechnung-cii', 'xrechnung-ubl', 'cii', 'zugferd', 'zugferd-xrechnung'] as const;
const pdfFormat = (f: string) => f.startsWith('zugferd');

describe.skipIf(!url)('e_invoice gegen den Prüfdienst', () => {
  for (const [name, data] of Object.entries(faelle)) {
    for (const format of FORMATE) {
      it(`${name} als ${format} ist gültig`, async () => {
        const r = await createEInvoice({
          data,
          format,
          validation: 'required',
          // ZUGFeRD (ADR 0318): what is checked is the XML the step reads back from the finished PDF.
          ...(pdfFormat(format)
            ? {
                pdf: {
                  filename: 'bericht.pdf',
                  contentType: 'application/pdf',
                  content: await renderSichtteil(String(data['BT-1'])),
                },
              }
            : {}),
        });
        expect(r.status).toBe('valid');
        expect(r.issues.filter((i) => i.level === 'error')).toEqual([]);
        expect(r.reportFile).toBeDefined();
      }, 60_000);
    }
  }

  // BG-24 was silently dropped in CII until 2026-10-24 (ADR 0318) — now KoSIT must see attachment
  // and reference and still accept: order and TypeCode 916 are correct.
  for (const format of FORMATE) {
    it(`Schlussrechnung mit Leistungsverzeichnis und Verweis als ${format} ist gültig`, async () => {
      const lv = await renderSichtteil('LV-2026-0110');
      const r = await createEInvoice({
        data: {
          ...schlussrechnung,
          'BG-24': [
            { 'BT-122': 'Aufmaß-7', 'BT-123': 'Aufmaß', 'BT-124': 'https://example.org/a' },
          ],
          // BT-13 and BT-11 are added by the step itself in Factur-X EN 16931 (ADR 0319) — KoSIT must accept them.
          'BT-13': 'Bestellung 4711',
        },
        format,
        validation: 'required',
        attachments: [
          { filename: 'Leistungsverzeichnis.pdf', contentType: 'application/pdf', content: lv },
        ],
        ...(pdfFormat(format)
          ? { pdf: { filename: 'bericht.pdf', contentType: 'application/pdf', content: lv } }
          : {}),
      });
      expect(r.status).toBe('valid');
      expect(r.issues.filter((i) => i.level === 'error')).toEqual([]);
    }, 60_000);
  }

  // Reading (ADR 0319): what the step generates and reads back, the validator accepts — and foreign
  // invoices from the KoSIT test suite too.
  for (const format of FORMATE) {
    it(`eine gelesene ${format}-Rechnung prüft der Dienst als gültig`, async () => {
      const made = await createEInvoice({
        data: schlussrechnung,
        format,
        validation: 'required',
        ...(pdfFormat(format)
          ? {
              pdf: {
                filename: 'b.pdf',
                contentType: 'application/pdf',
                content: await renderSichtteil('RE-2026-0110'),
              },
            }
          : {}),
      });
      const r = await receiveEInvoice({
        file: {
          filename: made.file.filename,
          contentType: made.file.mimeType,
          content: Buffer.from(made.file.base64, 'base64'),
        },
        validation: 'required',
      });
      expect(r).toMatchObject({ kind: 'e-invoice', status: 'valid' });
    }, 60_000);
  }
  it('fremde Rechnungen der KoSIT-Testsuite sind beim Lesen gültig', async () => {
    for (const f of [
      '01.01a-INVOICE_ubl.xml',
      '01.01a-INVOICE_uncefact.xml',
      '01.05_minimal_test_ubl.xml',
    ]) {
      const content = readFileSync(new URL(`./helpers/eingang/${f}`, import.meta.url));
      const r = await receiveEInvoice({
        file: { filename: f, contentType: 'application/xml', content },
        validation: 'required',
      });
      expect(r.kind === 'e-invoice' && r.status, f).toBe('valid');
    }
  }, 60_000);

  it('§ 13b mit Handelsregister statt USt-IdNr. (BT-47) genügt BR-AE-02', async () => {
    const data = { ...paragraph13b, 'BT-48': undefined, 'BT-47': 'HRA 200001' };
    const r = await createEInvoice({ data, format: 'xrechnung-cii', validation: 'required' });
    expect(r.status).toBe('valid');
  }, 60_000);

  it('§ 13b ohne Kennung: der Prüfdienst lehnt mit BR-AE-02 ab, die Freigabe macht „freigegeben“', async () => {
    const data = { ...paragraph13b, 'BT-48': undefined };
    const r = await createEInvoice({
      data,
      format: 'xrechnung-cii',
      validation: 'required',
      allowRules: ['BR-AE-02'],
    });
    expect(r.status).toBe('released');
    expect(r.issues.filter((i) => i.source === 'validator').map((i) => i.rule)).toContain(
      'BR-AE-02'
    );
  }, 60_000);

  it('alle Rechnungsarten des Vertrags werden angenommen', async () => {
    for (const type of ['326', '384', '386', '875', '876', '877'] as const) {
      const data = {
        ...normalfall,
        'BT-3': type,
        ...(type === '384' ? { 'BG-3': [{ 'BT-25': 'RE-2026-0099', 'BT-26': '2026-10-01' }] } : {}),
      };
      const r = await createEInvoice({ data, format: 'xrechnung-cii', validation: 'required' });
      expect(r.status, type).toBe('valid');
    }
  }, 120_000);
});
