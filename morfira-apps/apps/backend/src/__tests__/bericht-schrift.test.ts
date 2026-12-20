import { describe, it, expect, vi } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import type { ContextTree } from '@morfira/types';

const queryMock = vi.fn();
vi.mock('../db/pool.js', () => ({
  pool: { query: (...args: unknown[]) => queryMock(...args), on: vi.fn() },
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { renderReport } = await import('../services/report-service.js');
const { fontsNotEmbedded, inspectVisualPdf } = await import('../services/e-invoice/pdf.js');

/**
 * GUARD (ADR 0318): the report that `render_report` returns embeds every font — otherwise it is no good
 * as the visual part of a ZUGFeRD invoice. Checked via `renderReport`, i.e. the production path:
 * if the font registration were missing there, the report would silently use Helvetica again,
 * and only `e_invoice` would reject it (`PDFA-6.2.11.4.1`).
 */

describe('render_report setzt in der eingebetteten Berichtsschrift', () => {
  it('jede Schrift steckt im PDF — regulär, fett, kursiv, fett-kursiv', async () => {
    queryMock.mockImplementation(async (sql: string) => {
      if (sql.includes('FROM app.application_report')) {
        return {
          rows: [
            {
              name: 'Rechnung',
              config: {
                blocks: [
                  { id: 'h', type: 'heading', content: 'Rechnung „RE-1“ über 12 €', level: 1 },
                  { id: 't1', type: 'text', content: 'kursiv', italic: true },
                  { id: 't2', type: 'text', content: 'fett kursiv', bold: true, italic: true },
                ],
              },
            },
          ],
        };
      }
      return { rows: [] };
    });
    const context = {
      sys: { LOCALE: 'de' },
      user: { IS_ADMIN: false, USERNAME: 'buero' },
      app: { APP_ID: 1, APP_NAME: 'x' },
      page: { PAGE_ID: 0, elements: {} },
      params: {},
      flow: {},
      vars: {},
    } as unknown as ContextTree;

    const out = await renderReport({ appId: 1, reportId: 1, context });
    const bytes = Buffer.from(out.base64, 'base64');
    expect(fontsNotEmbedded(await PDFDocument.load(bytes))).toEqual([]);
    expect(await inspectVisualPdf(bytes, out.filename)).toEqual([]);
    expect(bytes.toString('latin1')).toContain('LiberationSans-BoldItalic');
  }, 30_000);
});
