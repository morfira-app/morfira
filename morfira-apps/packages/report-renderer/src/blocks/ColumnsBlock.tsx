import { View } from '@react-pdf/renderer';

import type { BlockOf, BlockViewProps } from './shared.js';

/**
 * `columns` — multi-column layout. The only block that contains others; the children go
 * back through `renderChild` into the dispatcher (see `BlockViewProps`).
 */
export default function ColumnsBlock({ block, renderChild }: BlockViewProps<BlockOf<'columns'>>) {
  return (
    <View style={{ flexDirection: 'row', marginBottom: 8 }}>
      {block.columns.map((col, ci) => (
        <View
          key={ci}
          style={{
            flexGrow: 1,
            flexBasis: 0,
            marginRight: ci < block.columns.length - 1 ? block.gap : 0,
          }}
        >
          {col.map((child) => renderChild(child))}
        </View>
      ))}
    </View>
  );
}
