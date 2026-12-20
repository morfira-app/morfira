import type { ComponentType } from 'react';
import type { ReportBlockType } from '@morfira/zod-schemas';

import type { BlockOf, ReportBlockFieldsProps } from './shared.js';
import HeadingFields from './HeadingFields.js';
import TextFields from './TextFields.js';
import TableFields from './TableFields.js';
import ChartFields from './ChartFields.js';
import ImageFields from './ImageFields.js';
import KpiFields from './KpiFields.js';
import KeyValueFields from './KeyValueFields.js';
import ListFields from './ListFields.js';
import CalloutFields from './CalloutFields.js';
import SignatureFields from './SignatureFields.js';
import WatermarkFields from './WatermarkFields.js';
import QrCodeFields from './QrCodeFields.js';
import ColumnsFields from './ColumnsFields.js';
import SpacerFields from './SpacerFields.js';
import DividerFields from './DividerFields.js';
import PageBreakFields from './PageBreakFields.js';

export type { ReportBlockFieldsProps, ConnectorOption, BlockOf } from './shared.js';

/**
 * One block type = one field component, each typed to **its** variant of the union.
 * This map type couples key and component: `heading: TableFields` would be a compile error,
 * because `TableFields` requires `BlockOf<'table'>`, but the key yields `BlockOf<'heading'>`.
 * The mapping is thereby fully type-checked.
 */
type TypedBlockFieldRegistry = {
  [T in ReportBlockType]?: ComponentType<ReportBlockFieldsProps<BlockOf<T>>>;
};

const typedRegistry: TypedBlockFieldRegistry = {
  heading: HeadingFields,
  text: TextFields,
  table: TableFields,
  chart: ChartFields,
  image: ImageFields,
  kpi: KpiFields,
  keyValue: KeyValueFields,
  list: ListFields,
  callout: CalloutFields,
  signature: SignatureFields,
  watermark: WatermarkFields,
  qrcode: QrCodeFields,
  columns: ColumnsFields,
  spacer: SpacerFields,
  divider: DividerFields,
  pageBreak: PageBreakFields,
};

/**
 * The same registry from the point of view of the dispatcher, which only knows the unnarrowed `ReportBlock`.
 *
 * The cast sits **in this one place** instead of in 16 components: a record value does not know its
 * own key, which is why TypeScript cannot follow the coupling enforced above (key ⇔
 * block variant) across the map boundary. At runtime it is valid, because
 * `ReportBlockFields` selects the component by exactly the `block.type` with which the block
 * comes in — so the narrowing happens through the mapping itself.
 *
 * A new block type registers its component here — `ReportBlockFields.tsx` stays untouched.
 * Guard: `report-block-fields.test.ts` (coverage of the Zod union + no `switch` in the dispatcher).
 */
export const reportBlockFieldRegistry = typedRegistry as Partial<
  Record<ReportBlockType, ComponentType<ReportBlockFieldsProps>>
>;
