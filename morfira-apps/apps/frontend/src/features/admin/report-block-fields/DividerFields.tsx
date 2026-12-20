import { ColorField, type BlockOf, type ReportBlockFieldsProps } from './shared.js';

/** Fields of the `divider` block (only the line color). */
export default function DividerFields({
  block,
  update,
}: ReportBlockFieldsProps<BlockOf<'divider'>>) {
  return <ColorField value={block.color} onChange={(v) => update({ color: v })} />;
}
