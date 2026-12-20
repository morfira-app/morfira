import type { ReactNode } from 'react';
import { Path, Rect, Svg, Text, View } from '@react-pdf/renderer';

import { cellText, chartPoints, niceMax, selectRows } from '../report-util.js';
import { paletteColor, resolveStr, type BlockOf, type BlockViewProps } from './shared.js';

/** Drawing area of the bar/line charts (the pie computes in its own coordinates). */
const W = 500;

/**
 * `chart` — bar, line or pie chart from SVG primitives. Recharts or the like is out:
 * `@react-pdf` knows only its own `Svg` elements, no DOM.
 */
export default function ChartBlock({
  block,
  data,
  ctx,
  locale,
  palette,
}: BlockViewProps<BlockOf<'chart'>>) {
  const points = chartPoints(selectRows(data, block), block.labelField, block.valueField);
  const title = resolveStr(block.title, ctx, locale);
  const H = block.height;

  let chart: ReactNode;
  if (points.length === 0) {
    chart = (
      <Text style={{ fontSize: 9, color: '#9ca3af', fontStyle: 'italic' }}>
        {locale.startsWith('de') ? 'Keine Daten' : 'No data'}
      </Text>
    );
  } else if (block.chartType === 'pie') {
    const total = points.reduce((s, p) => s + Math.max(p.value, 0), 0);
    const r = H / 2 - 2;
    const cx = r + 2;
    const cy = r + 2;
    let angle = -Math.PI / 2;
    const segs = points.map((p, i) => {
      const frac = total > 0 ? Math.max(p.value, 0) / total : 0;
      const start = angle;
      const end = angle + frac * 2 * Math.PI;
      angle = end;
      const x1 = cx + r * Math.cos(start);
      const y1 = cy + r * Math.sin(start);
      const x2 = cx + r * Math.cos(end);
      const y2 = cy + r * Math.sin(end);
      const large = end - start > Math.PI ? 1 : 0;
      // A near-full circle can't be a single arc; nudge the end point so the arc still closes.
      const d =
        frac >= 0.9999
          ? `M ${cx} ${cy - r} A ${r} ${r} 0 1 1 ${cx - 0.01} ${cy - r} Z`
          : `M ${cx} ${cy} L ${x1} ${y1} A ${r} ${r} 0 ${large} 1 ${x2} ${y2} Z`;
      return { d, color: paletteColor(i, palette.accent) };
    });
    chart = (
      <View style={{ flexDirection: 'row', alignItems: 'center' }}>
        <Svg viewBox={`0 0 ${2 * cx} ${2 * cy}`} style={{ width: H, height: H }}>
          {segs.map((s, i) => (
            <Path key={i} d={s.d} fill={s.color} />
          ))}
        </Svg>
        <View style={{ marginLeft: 12 }}>
          {points.map((p, i) => (
            <View key={i} style={{ flexDirection: 'row', alignItems: 'center', marginBottom: 2 }}>
              <View
                style={{
                  width: 8,
                  height: 8,
                  marginRight: 4,
                  backgroundColor: paletteColor(i, palette.accent),
                }}
              />
              <Text style={{ fontSize: 8, color: '#374151' }}>
                {p.label} ({cellText(p.value)})
              </Text>
            </View>
          ))}
        </View>
      </View>
    );
  } else {
    const max = niceMax(Math.max(...points.map((p) => p.value), 0));
    const labels = (
      <View style={{ flexDirection: 'row', marginTop: 2 }}>
        {points.map((p, i) => (
          <Text key={i} style={{ flex: 1, textAlign: 'center', fontSize: 7, color: palette.muted }}>
            {p.label}
          </Text>
        ))}
      </View>
    );
    if (block.chartType === 'line') {
      const stepX = points.length > 1 ? W / (points.length - 1) : W;
      const d = points
        .map((p, i) => {
          const y = max > 0 ? H - (p.value / max) * (H - 4) : H;
          return `${i === 0 ? 'M' : 'L'} ${i * stepX} ${y}`;
        })
        .join(' ');
      chart = (
        <>
          <Svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: H }}>
            <Path d={d} fill="none" stroke={block.color} strokeWidth={2} />
          </Svg>
          {labels}
        </>
      );
    } else {
      const gap = 6;
      const bw = (W - gap * (points.length + 1)) / points.length;
      chart = (
        <>
          <Svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', height: H }}>
            {points.map((p, i) => {
              const bh = max > 0 ? (p.value / max) * (H - 4) : 0;
              return (
                <Rect
                  key={i}
                  x={gap + i * (bw + gap)}
                  y={H - bh}
                  width={bw}
                  height={bh}
                  fill={block.color}
                />
              );
            })}
          </Svg>
          {labels}
        </>
      );
    }
  }

  return (
    <View style={{ marginBottom: 8 }} wrap={false}>
      {title ? (
        <Text style={{ fontSize: 11, fontWeight: 'bold', marginBottom: 4, color: palette.text }}>
          {title}
        </Text>
      ) : null}
      {chart}
    </View>
  );
}
