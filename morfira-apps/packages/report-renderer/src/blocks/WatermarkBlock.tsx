import { Text, View } from '@react-pdf/renderer';

import { resolveStr, type BlockOf, type BlockViewProps } from './shared.js';

/** `watermark` — diagonal background text, repeated on every page (`fixed`). */
export default function WatermarkBlock({
  block,
  ctx,
  locale,
}: BlockViewProps<BlockOf<'watermark'>>) {
  const text = resolveStr(block.text, ctx, locale);
  return (
    <View
      fixed
      style={{
        position: 'absolute',
        top: 0,
        left: 0,
        right: 0,
        bottom: 0,
        justifyContent: 'center',
        alignItems: 'center',
      }}
    >
      <Text
        style={{
          fontSize: block.fontSize,
          fontWeight: 'bold',
          color: block.color,
          opacity: 0.5,
          transform: `rotate(${block.rotate}deg)`,
        }}
      >
        {text}
      </Text>
    </View>
  );
}
