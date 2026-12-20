import { Text, View } from '@react-pdf/renderer';

import { resolveStr, type BlockOf, type BlockViewProps } from './shared.js';

/** `list` — numbered or bulleted list. */
export default function ListBlock({ block, ctx, locale }: BlockViewProps<BlockOf<'list'>>) {
  return (
    <View style={{ marginBottom: 6 }}>
      {block.items.map((item, i) => (
        <View key={i} style={{ flexDirection: 'row', marginBottom: 2 }}>
          <Text style={{ width: 16, fontSize: block.fontSize, color: block.color }}>
            {block.ordered ? `${i + 1}.` : '•'}
          </Text>
          <Text style={{ flexGrow: 1, flexBasis: 0, fontSize: block.fontSize, color: block.color }}>
            {resolveStr(item, ctx, locale)}
          </Text>
        </View>
      ))}
    </View>
  );
}
