import { createElement } from 'react';
import { renderToBuffer } from '@react-pdf/renderer';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { ReportDocument } from '@morfira/report-renderer';
import type { ContextTree } from '@morfira/types';
import type { ReportConfig } from '@morfira/zod-schemas';

import { registerServerReportFonts } from '../../services/report-fonts.js';
import { buildSystemContextTree } from '../../services/context.js';

/**
 * Visible parts for the ZUGFeRD tests (ADR 0318): an invoice report, typeset as in production
 * (`ReportDocument` with the embedded report font), and as a counterpart a PDF in Helvetica,
 * as the report wrote it until phase 2 — the font is only named there, not embedded.
 */

const rechnung: ReportConfig = {
  page: {
    size: 'A4',
    orientation: 'portrait',
    margin: { top: 40, right: 40, bottom: 40, left: 40 },
    footer: {
      left: 'Dachdeckerei Muster · IBAN DE02 1203 0000 0000 2020 51',
      center: '',
      right: 'Seite {page}/{pages}',
    },
  },
  blocks: [
    {
      id: 'h',
      type: 'heading',
      content: 'Rechnung ${vars.nummer}',
      level: 1,
      align: 'left',
      color: '#111827',
    },
    {
      id: 't1',
      type: 'text',
      content: 'Gerüst „pauschal“ — Zahlbetrag ${vars.betrag} €',
      fontSize: 11,
      bold: true,
      italic: true,
      align: 'left',
      color: '#111827',
    },
    {
      id: 'tab',
      type: 'table',
      sourceKey: 'positionen',
      columns: [
        { field: 'leistung', header: 'Leistung', align: 'left', format: 'text', summary: 'none' },
        { field: 'betrag', header: 'Betrag', align: 'right', format: 'currency', summary: 'sum' },
      ],
      fontSize: 9,
      striped: true,
      showSummary: true,
    },
    {
      id: 'kv',
      type: 'keyValue',
      rows: [{ label: 'Leistungszeitraum', value: 'Oktober 2026' }],
      labelWidth: 120,
      fontSize: 10,
      color: '#111827',
    },
    {
      id: 'qr',
      type: 'qrcode',
      value: 'BCD\n002\n1\nSCT',
      size: 80,
      align: 'left',
      color: '#111827',
    },
    { id: 'wm', type: 'watermark', text: 'KOPIE', fontSize: 60, rotate: -45, color: '#9ca3af' },
  ],
};

export async function renderSichtteil(nummer = 'RE-2026-0101'): Promise<Buffer> {
  return renderReport(rechnung, nummer);
}

async function renderReport(template: ReportConfig, nummer: string): Promise<Buffer> {
  registerServerReportFonts();
  const context: ContextTree = buildSystemContextTree({ appId: 4, username: 'buero' });
  context.vars = { nummer, betrag: '2.455,33' };
  const element = createElement(ReportDocument, {
    template,
    data: {
      positionen: [
        { leistung: 'Gerüst Anfahrt und Stellung', betrag: 480 },
        { leistung: 'Dachrinne erneuern', betrag: 1583.3 },
      ],
    },
    context,
    locale: 'de',
  }) as Parameters<typeof renderToBuffer>[0];
  return renderToBuffer(element);
}

/** An RGBA PNG (1×1, with alpha channel) — transparency must survive the path to PDF/A (SMask). */
const PNG_ALPHA =
  'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

/**
 * A report with **every** building block (Spike V1: "not `ReportDocument` itself — belongs in phase 2"):
 * charts, image with alpha channel, watermark with opacity, bold and italic, columns. It is the
 * visible part with which veraPDF in CI sees whether the real report becomes PDF/A-3.
 */
const alleBausteine: ReportConfig = {
  page: rechnung.page,
  blocks: [
    ...rechnung.blocks,
    {
      id: 'b1',
      type: 'chart',
      chartType: 'bar',
      title: 'Balken',
      sourceKey: 'positionen',
      labelField: 'leistung',
      valueField: 'betrag',
      height: 120,
      color: '#2563eb',
    },
    {
      id: 'b2',
      type: 'chart',
      chartType: 'pie',
      title: 'Kreis',
      sourceKey: 'positionen',
      labelField: 'leistung',
      valueField: 'betrag',
      height: 120,
      color: '#16a34a',
    },
    {
      id: 'b3',
      type: 'chart',
      chartType: 'line',
      title: 'Linie',
      sourceKey: 'positionen',
      labelField: 'leistung',
      valueField: 'betrag',
      height: 120,
      color: '#ea580c',
    },
    { id: 'b4', type: 'kpi', label: 'Zahlbetrag', value: '2.455,33 €', color: '#2563eb' },
    {
      id: 'b5',
      type: 'list',
      items: ['Erster Punkt', 'Zweiter Punkt'],
      ordered: true,
      fontSize: 10,
      color: '#111827',
    },
    {
      id: 'b6',
      type: 'callout',
      title: 'Hinweis',
      content: 'Zahlbar ohne Abzug.',
      background: '#eff6ff',
      borderColor: '#2563eb',
      color: '#1e3a8a',
      fontSize: 10,
    },
    { id: 'b7', type: 'signature', label: 'Unterschrift', align: 'right', width: 180 },
    {
      id: 'b8',
      type: 'columns',
      gap: 12,
      columns: [
        [
          {
            id: 'c1',
            type: 'text',
            content: 'Links',
            fontSize: 10,
            bold: false,
            italic: true,
            align: 'left',
            color: '#111827',
          },
        ],
        [{ id: 'c2', type: 'kpi', label: 'Rechts', value: '42', color: '#16a34a' }],
      ],
    },
    { id: 'b9', type: 'image', src: PNG_ALPHA, width: 40, height: 40, align: 'center' },
    { id: 'b10', type: 'spacer', height: 20 },
    { id: 'b11', type: 'divider', color: '#d1d5db' },
    { id: 'b12', type: 'pageBreak' },
    {
      id: 'b13',
      type: 'text',
      content: 'Seite zwei',
      fontSize: 11,
      bold: false,
      italic: false,
      align: 'left',
      color: '#111827',
    },
  ],
};

/** The block types a report uses (also in columns) — as proof of "every building block". */
export function blockTypes(config: ReportConfig = alleBausteine): Set<string> {
  const out = new Set<string>();
  const walk = (blocks: ReportConfig['blocks']) => {
    for (const b of blocks) {
      out.add(b.type);
      if (b.type === 'columns') for (const col of b.columns) walk(col);
    }
  };
  walk(config.blocks);
  return out;
}

export async function renderAlleBausteine(nummer = 'RE-2026-0101'): Promise<Buffer> {
  return renderReport(alleBausteine, nummer);
}

/** A PDF in Helvetica (standard font, not embedded) — the visible part that does not become PDF/A. */
export async function helveticaPdf(): Promise<Buffer> {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  doc.addPage().drawText('Rechnung RE-2026-0101', { x: 50, y: 750, font, size: 14 });
  return Buffer.from(await doc.save());
}
