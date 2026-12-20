import { Document, Page, View, Text } from '@react-pdf/renderer';
import type { ContextTree } from '@morfira/types';
import type { ReportBlock, ReportHeaderFooter } from '@morfira/zod-schemas';

import type { ReportData, ReportDocumentProps, ReportFormats, ReportImages } from './types.js';
import { pdfPageSize } from './report-util.js';
import { reportBlockRegistry } from './blocks/index.js';
import { DEFAULT_REPORT_PALETTE, type ReportPalette } from './report-palette.js';
import { resolveStr } from './blocks/shared.js';
import { reportFontFamily } from './report-fonts.js';

/**
 * Pure react-pdf document for a report template. Runs **server + client** identically (analog
 * `@morfira/token-resolver`): the backend renders it to a Buffer (`renderToBuffer`), the editor
 * renders it live in a `<PDFViewer>` — both from the same JSON template + pre-resolved data map.
 * Data resolution (SQL/Connector) happens **outside** this component; here we only lay out + format.
 *
 * A block type is **data**: its component lives in `blocks/` and is registered in `blocks/index.ts`
 * (rule 15k, like the editor counterpart `features/admin/report-block-fields/`). `BlockView`
 * below only dispatches — no `switch (block.type)`. Guard: `report-blocks.test.tsx`.
 */

// ── Header / footer (fixed, repeated on every page) ──────────────────────────────

function HeaderFooterBar({
  slot,
  ctx,
  locale,
  position,
  margin,
}: {
  slot: ReportHeaderFooter;
  ctx: ContextTree;
  locale: string;
  position: 'top' | 'bottom';
  margin: { top: number; right: number; bottom: number; left: number };
}) {
  const cells: Array<[keyof ReportHeaderFooter, 'left' | 'center' | 'right']> = [
    ['left', 'left'],
    ['center', 'center'],
    ['right', 'right'],
  ];
  return (
    <View
      fixed
      style={{
        position: 'absolute',
        left: margin.left,
        right: margin.right,
        ...(position === 'top' ? { top: margin.top / 2 } : { bottom: margin.bottom / 2 }),
        flexDirection: 'row',
      }}
    >
      {cells.map(([key, align]) => {
        const resolved = resolveStr(slot[key], ctx, locale);
        return (
          <Text
            key={key}
            style={{ flex: 1, textAlign: align, fontSize: 8, color: '#6b7280' }}
            render={({ pageNumber, totalPages }) =>
              resolved
                .replace(/\{page\}/g, String(pageNumber))
                .replace(/\{pages\}/g, String(totalPages))
            }
          />
        );
      })}
    </View>
  );
}

// ── Single block (dispatcher) ────────────────────────────────────────────────────

function BlockView({
  block,
  data,
  ctx,
  locale,
  palette,
  images,
  formats,
}: {
  block: ReportBlock;
  data: ReportData;
  ctx: ContextTree;
  locale: string;
  palette: ReportPalette;
  images: ReportImages | undefined;
  formats: ReportFormats | undefined;
}) {
  const Block = reportBlockRegistry[block.type];
  // An unknown type renders empty instead of throwing: a template from a newer version should
  // not topple the report just because a block is missing (corresponds to the former `default:` branch).
  if (!Block) return <View />;
  return (
    <Block
      block={block}
      data={data}
      ctx={ctx}
      locale={locale}
      palette={palette}
      images={images}
      formats={formats}
      renderChild={(child) => (
        <BlockView
          key={child.id}
          block={child}
          data={data}
          ctx={ctx}
          locale={locale}
          palette={palette}
          images={images}
          formats={formats}
        />
      )}
    />
  );
}

export function ReportDocument({
  template,
  data,
  context,
  locale = 'de',
  palette = DEFAULT_REPORT_PALETTE,
  images,
  formats,
}: ReportDocumentProps) {
  const { page } = template;
  return (
    <Document>
      <Page
        size={pdfPageSize(page.size)}
        orientation={page.orientation}
        style={{
          paddingTop: page.margin.top,
          paddingRight: page.margin.right,
          paddingBottom: page.margin.bottom,
          paddingLeft: page.margin.left,
          fontSize: 11,
          fontFamily: reportFontFamily(),
        }}
      >
        {page.header && (
          <HeaderFooterBar
            slot={page.header}
            ctx={context}
            locale={locale}
            position="top"
            margin={page.margin}
          />
        )}
        {page.footer && (
          <HeaderFooterBar
            slot={page.footer}
            ctx={context}
            locale={locale}
            position="bottom"
            margin={page.margin}
          />
        )}
        {template.blocks.map((block) => (
          <BlockView
            key={block.id}
            block={block}
            data={data}
            ctx={context}
            locale={locale}
            palette={palette}
            images={images}
            formats={formats}
          />
        ))}
      </Page>
    </Document>
  );
}

export default ReportDocument;
