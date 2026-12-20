import { Rect, Svg, View } from '@react-pdf/renderer';

import { qrLayout } from '../report-util.js';
import { alignToFlex, resolveStr, type BlockOf, type BlockViewProps } from './shared.js';

/** `qrcode` — QR code as an SVG rectangle grid (no image encoding needed). */
export default function QrCodeBlock({ block, ctx, locale }: BlockViewProps<BlockOf<'qrcode'>>) {
  const value = resolveStr(block.value, ctx, locale);
  const { size, rects } = qrLayout(value);
  if (size === 0) return <View />;
  return (
    <View
      style={{ flexDirection: 'row', justifyContent: alignToFlex(block.align), marginBottom: 6 }}
    >
      <Svg viewBox={`0 0 ${size} ${size}`} style={{ width: block.size, height: block.size }}>
        <Rect x={0} y={0} width={size} height={size} fill="#ffffff" />
        {rects.map((r, i) => (
          <Rect key={i} x={r.x} y={r.y} width={r.w} height={r.h} fill={block.color} />
        ))}
      </Svg>
    </View>
  );
}
