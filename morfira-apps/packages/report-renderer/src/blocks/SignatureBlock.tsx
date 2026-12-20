import { Text, View } from '@react-pdf/renderer';

import { alignToFlex, resolveStr, type BlockOf, type BlockViewProps } from './shared.js';

/** `signature` — signature line with a label below it. */
export default function SignatureBlock({
  block,
  ctx,
  locale,
  palette,
}: BlockViewProps<BlockOf<'signature'>>) {
  const label = resolveStr(block.label, ctx, locale);
  return (
    <View
      style={{
        flexDirection: 'row',
        justifyContent: alignToFlex(block.align),
        marginTop: 24,
        marginBottom: 8,
      }}
    >
      <View style={{ width: block.width }}>
        <View style={{ borderTopWidth: 1, borderTopColor: palette.text }} />
        <Text style={{ fontSize: 8, color: palette.muted, marginTop: 2 }}>{label}</Text>
      </View>
    </View>
  );
}
