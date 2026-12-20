import { View } from '@react-pdf/renderer';

import type { BlockOf, BlockViewProps } from './shared.js';

/** `spacer` — vertikaler Leerraum. */
export default function SpacerBlock({ block }: BlockViewProps<BlockOf<'spacer'>>) {
  return <View style={{ height: block.height }} />;
}
