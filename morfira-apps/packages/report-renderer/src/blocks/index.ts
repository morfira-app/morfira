import type { ComponentType } from 'react';
import type { ReportBlockType } from '@morfira/zod-schemas';

import type { BlockOf, BlockViewProps } from './shared.js';
import HeadingBlock from './HeadingBlock.js';
import TextBlock from './TextBlock.js';
import TableBlock from './TableBlock.js';
import ChartBlock from './ChartBlock.js';
import ImageBlock from './ImageBlock.js';
import KpiBlock from './KpiBlock.js';
import KeyValueBlock from './KeyValueBlock.js';
import ListBlock from './ListBlock.js';
import CalloutBlock from './CalloutBlock.js';
import SignatureBlock from './SignatureBlock.js';
import WatermarkBlock from './WatermarkBlock.js';
import QrCodeBlock from './QrCodeBlock.js';
import ColumnsBlock from './ColumnsBlock.js';
import SpacerBlock from './SpacerBlock.js';
import DividerBlock from './DividerBlock.js';
import PageBreakBlock from './PageBreakBlock.js';

export type { BlockViewProps, BlockOf } from './shared.js';

/**
 * One block type = one renderer component, each typed on **its** variant of the union.
 * The map type couples key and component: `heading: TableBlock` would be a compile error.
 */
type TypedBlockRegistry = {
  [T in ReportBlockType]?: ComponentType<BlockViewProps<BlockOf<T>>>;
};

const typedRegistry: TypedBlockRegistry = {
  heading: HeadingBlock,
  text: TextBlock,
  table: TableBlock,
  chart: ChartBlock,
  image: ImageBlock,
  kpi: KpiBlock,
  keyValue: KeyValueBlock,
  list: ListBlock,
  callout: CalloutBlock,
  signature: SignatureBlock,
  watermark: WatermarkBlock,
  qrcode: QrCodeBlock,
  columns: ColumnsBlock,
  spacer: SpacerBlock,
  divider: DividerBlock,
  pageBreak: PageBreakBlock,
};

/**
 * The same registry from the dispatcher's point of view, which knows only the unnarrowed `ReportBlock` — the
 * one necessary cast, encapsulated at exactly this place (reasoning as in the editor counterpart
 * `report-block-fields/index.ts`, rule 15k): a record value does not know its key, so
 * TypeScript cannot follow the coupling enforced above across the map boundary. At
 * runtime it holds, because `BlockView` picks by exactly the `block.type` with which the block
 * comes in.
 *
 * A new block type registers its component here — `ReportDocument.tsx` stays untouched.
 * Guard: `report-blocks.test.tsx`.
 */
export const reportBlockRegistry = typedRegistry as Partial<
  Record<ReportBlockType, ComponentType<BlockViewProps>>
>;
