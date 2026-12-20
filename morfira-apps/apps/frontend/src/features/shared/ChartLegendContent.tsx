import { isValidElement, type ReactNode } from 'react';
import { Surface, Symbols, type DefaultLegendContentProps, type LegendPayload } from 'recharts';

/**
 * Legend of a chart without the library's English text (Mehrsprachigkeit AP12).
 *
 * The default legend of recharts labels each icon `"<series> legend icon"` — fixed, without an
 * option — so a German screen reader and the accessibility tree said “Fehler legend icon”. The
 * icon only repeats the name that stands next to it, so here it is decorative (`aria-hidden`)
 * instead of translated; everything else matches `DefaultLegendContent` (classes, icon shapes,
 * `formatter`, inactive color), so the charts look as before.
 * Use: `<Legend content={ChartLegendContent} />`. Guard: `chart-legend-content.test.tsx`.
 */

const SIZE = 32;
const HALF = SIZE / 2;

function Icon({
  entry,
  iconType,
  inactiveColor,
}: {
  entry: LegendPayload;
  iconType: DefaultLegendContentProps['iconType'];
  inactiveColor: string;
}): ReactNode {
  const color = entry.inactive ? inactiveColor : entry.color;
  const type = iconType ?? entry.type;
  if (type === 'none') return null;
  if (type === 'plainline') {
    const payload = entry.payload as { strokeDasharray?: unknown } | undefined;
    const dash = payload?.strokeDasharray;
    return (
      <line
        strokeWidth={4}
        fill="none"
        stroke={color}
        strokeDasharray={dash === undefined ? undefined : String(dash)}
        x1={0}
        y1={HALF}
        x2={SIZE}
        y2={HALF}
        className="recharts-legend-icon"
      />
    );
  }
  if (type === 'line') {
    const sixth = SIZE / 6;
    const third = SIZE / 3;
    return (
      <path
        strokeWidth={4}
        fill="none"
        stroke={color}
        d={`M0,${HALF}h${third}A${sixth},${sixth},0,1,1,${2 * third},${HALF}H${SIZE}M${2 * third},${HALF}A${sixth},${sixth},0,1,1,${third},${HALF}`}
        className="recharts-legend-icon"
      />
    );
  }
  if (type === 'rect') {
    return (
      <path
        stroke="none"
        fill={color}
        d={`M0,${SIZE / 8}h${SIZE}v${(SIZE * 3) / 4}h${-SIZE}z`}
        className="recharts-legend-icon"
      />
    );
  }
  if (isValidElement(entry.legendIcon)) return entry.legendIcon;
  return (
    <Symbols
      fill={color}
      cx={HALF}
      cy={HALF}
      size={SIZE}
      sizeType="diameter"
      type={type ?? 'circle'}
    />
  );
}

export default function ChartLegendContent({
  payload,
  layout = 'horizontal',
  align = 'center',
  iconSize = 14,
  iconType,
  inactiveColor = '#ccc',
  formatter,
}: DefaultLegendContentProps): ReactNode {
  if (!payload?.length) return null;
  return (
    <ul
      className="recharts-default-legend m-0 p-0"
      style={{ textAlign: layout === 'horizontal' ? align : 'left' }}
    >
      {payload.map((entry, i) => {
        if (entry.type === 'none') return null;
        const format = entry.formatter ?? formatter;
        return (
          <li
            key={`legend-item-${i}`}
            className={`recharts-legend-item legend-item-${i} mr-2.5 ${layout === 'horizontal' ? 'inline-block' : 'block'}${entry.inactive ? ' inactive' : ''}`}
          >
            <Surface
              width={iconSize}
              height={iconSize}
              viewBox={{ x: 0, y: 0, width: SIZE, height: SIZE }}
              className="mr-1 inline-block align-middle"
              aria-hidden="true"
            >
              <Icon entry={entry} iconType={iconType} inactiveColor={inactiveColor} />
            </Surface>
            <span
              className="recharts-legend-item-text"
              style={{ color: entry.inactive ? inactiveColor : entry.color }}
            >
              {format ? format(entry.value, entry, i) : entry.value}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
