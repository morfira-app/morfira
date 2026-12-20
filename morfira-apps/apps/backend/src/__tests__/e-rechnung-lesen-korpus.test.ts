import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it, expect } from 'vitest';

import { readEInvoiceFile } from '../services/e-invoice/read/index.js';
import type { BtObject } from '../services/e-invoice/read/bt.js';

/**
 * Spike V2 as a guard (ADR 0319): the reader against the **entire** XRechnung test suite of KoSIT.
 * Runs only with `EINVOICE_KORPUS_DIR` (the unpacked archive, e.g. `xrechnung-3.0.2-testsuite-2026-08-31`);
 * without it, it is skipped, not passed. The suite is not in the repo (≈ 3 MB, its own cadence).
 *
 * Measured on 2026-10-24 (test suite 2026-08-31): 86 files, all read; every mandatory field
 * present; no calculation deviation in any of the 80 EN 16931 files; unread only elements outside
 * the standard (extensions under `instances/extension/`, one exemption note per line item).
 */

const dir = process.env['EINVOICE_KORPUS_DIR'];
const files = (d: string): string[] =>
  readdirSync(d).flatMap((f) =>
    statSync(join(d, f)).isDirectory() ? files(join(d, f)) : [join(d, f)]
  );

const MANDATORY = [
  'BT-1',
  'BT-2',
  'BT-3',
  'BT-5',
  'BT-24',
  'BT-27',
  'BT-40',
  'BT-44',
  'BT-55',
  'BT-106',
  'BT-109',
  'BT-112',
  'BT-115',
];
const LINE = ['BT-126', 'BT-129', 'BT-130', 'BT-131', 'BT-146', 'BT-151', 'BT-153'];

describe.skipIf(!dir)('KoSIT-Testsuite vollständig lesen', () => {
  it('jede Rechnung: gelesen, Pflichtangaben vollständig, Summen stimmig', async () => {
    const xmls = files(join(dir!, 'instances')).filter((f) => f.endsWith('.xml'));
    expect(xmls.length).toBeGreaterThan(80);
    const fehler: string[] = [];
    for (const f of xmls) {
      const r = await readEInvoiceFile(readFileSync(f));
      const name = f.slice(dir!.length + 1);
      if (r.kind !== 'e-invoice') {
        fehler.push(`${name}: ${r.reason}`);
        continue;
      }
      const inv = r.invoice;
      for (const k of MANDATORY) if (inv[k] === undefined) fehler.push(`${name}: ${k} fehlt`);
      for (const [i, l] of ((inv['BG-25'] as BtObject[] | undefined) ?? []).entries()) {
        for (const k of LINE)
          if (l[k] === undefined) fehler.push(`${name}: BG-25[${i}].${k} fehlt`);
      }
      const extension = name.includes('/extension/');
      if (!extension) {
        for (const i of r.issues.filter((x) => x.rule.startsWith('BR-CO')))
          fehler.push(`${name}: ${i.message}`);
        // Outside the extensions, at most the exemption note per line item remains unread.
        for (const u of r.unread.filter(
          (p) => !p.endsWith('SpecifiedLineTradeSettlement/ApplicableTradeTax/ExemptionReason')
        )) {
          fehler.push(`${name}: ungelesen ${u}`);
        }
      }
    }
    expect(fehler).toEqual([]);
  }, 120_000);
});
