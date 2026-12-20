import { View } from '@react-pdf/renderer';

import type { BlockOf, BlockViewProps } from './shared.js';

/** `divider` — waagerechte Trennlinie. */
export default function DividerBlock({ block }: BlockViewProps<BlockOf<'divider'>>) {
  return (
    <View style={{ borderBottomWidth: 1, borderBottomColor: block.color, marginVertical: 6 }} />
  );
}
