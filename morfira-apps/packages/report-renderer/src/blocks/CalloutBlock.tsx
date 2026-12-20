import { Text, View } from '@react-pdf/renderer';

import { resolveStr, type BlockOf, type BlockViewProps } from './shared.js';
import PdfText from './PdfText.js';

/** `callout` — highlighted box with a colored border. */
export default function CalloutBlock({ block, ctx, locale }: BlockViewProps<BlockOf<'callout'>>) {
  const title = resolveStr(block.title, ctx, locale);
  const content = resolveStr(block.content, ctx, locale);
  return (
    <View
      style={{
        marginBottom: 8,
        padding: 8,
        backgroundColor: block.background,
        borderLeft: `3 solid ${block.borderColor}`,
        borderRadius: 2,
      }}
      wrap={false}
    >
      {title ? (
        <Text
          style={{
            fontSize: block.fontSize + 1,
            fontWeight: 'bold',
            color: block.color,
            marginBottom: 2,
          }}
        >
          {title}
        </Text>
      ) : null}
      {content ? (
        <PdfText style={{ fontSize: block.fontSize, color: block.color }}>{content}</PdfText>
      ) : null}
    </View>
  );
}
