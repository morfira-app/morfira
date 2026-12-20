import { Text, View } from '@react-pdf/renderer';

import { resolveStr, type BlockOf, type BlockViewProps } from './shared.js';
import PdfText from './PdfText.js';

/** `keyValue` — zweispaltige Beschriftung/Wert-Liste. */
export default function KeyValueBlock({ block, ctx, locale }: BlockViewProps<BlockOf<'keyValue'>>) {
  return (
    <View style={{ marginBottom: 8 }}>
      {block.rows.map((r, i) => (
        <View key={i} style={{ flexDirection: 'row', marginBottom: 2 }}>
          <Text
            style={{
              width: block.labelWidth,
              fontSize: block.fontSize,
              fontWeight: 'bold',
              color: block.color,
            }}
          >
            {resolveStr(r.label, ctx, locale)}
          </Text>
          <PdfText
            style={{ flexGrow: 1, flexBasis: 0, fontSize: block.fontSize, color: block.color }}
          >
            {resolveStr(r.value, ctx, locale)}
          </PdfText>
        </View>
      ))}
    </View>
  );
}
