import { Text, View } from '@react-pdf/renderer';

import { resolveStr, type BlockOf, type BlockViewProps } from './shared.js';

/** `kpi` — highlighted key figure with a label. */
export default function KpiBlock({ block, ctx, locale, palette }: BlockViewProps<BlockOf<'kpi'>>) {
  const label = resolveStr(block.label, ctx, locale);
  const value = resolveStr(block.value, ctx, locale);
  return (
    <View
      style={{ marginBottom: 8, padding: 8, border: `1 solid ${block.color}`, borderRadius: 4 }}
    >
      <Text style={{ fontSize: 9, color: palette.muted }}>{label}</Text>
      <Text style={{ fontSize: 20, fontWeight: 'bold', color: block.color }}>{value}</Text>
    </View>
  );
}
