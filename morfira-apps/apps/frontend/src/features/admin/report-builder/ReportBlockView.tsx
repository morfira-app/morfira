import type { ReportBlock } from '@morfira/zod-schemas';

interface Props {
  block: ReportBlock;
  /** For `columns`: the currently selected (child) block id, to highlight a selected child. */
  selectedId?: string | null;
  /** For `columns`: select a child block when it is clicked in the canvas. */
  onSelectChild?: (id: string) => void;
}

/**
 * HTML approximation of a single report block as it appears on the A4 canvas (WYSIWYG). Purely
 * presentational — the real PDF look comes from `@morfira/report-renderer`; this mirrors it closely
 * enough for layout/editing. The A4 sheet is intentionally light in dark mode (Coding-Regel 19b
 * documented exception — it represents printed paper); dynamic colours/sizes via inline style.
 */
export default function ReportBlockView({ block, selectedId, onSelectChild }: Props) {
  switch (block.type) {
    case 'heading': {
      const size = block.level === 1 ? 'text-2xl' : block.level === 2 ? 'text-lg' : 'text-base';
      return (
        <p className={`${size} font-bold`} style={{ textAlign: block.align, color: block.color }}>
          {text(block.content) || placeholder('Überschrift')}
        </p>
      );
    }
    case 'text':
      return (
        <p
          style={{
            textAlign: block.align,
            color: block.color,
            fontSize: block.fontSize,
            fontWeight: block.bold ? 700 : 400,
            fontStyle: block.italic ? 'italic' : 'normal',
          }}
        >
          {text(block.content) || placeholder('Textabsatz …')}
        </p>
      );
    case 'table': {
      const cols =
        block.columns.length > 0
          ? block.columns
          : [{ field: '', header: '—', align: 'left' as const }];
      return (
        <div className="overflow-hidden rounded border border-gray-200">
          <table className="w-full border-collapse" style={{ fontSize: block.fontSize }}>
            <thead>
              <tr className="bg-gray-800 text-white">
                {cols.map((c, i) => (
                  <th
                    key={i}
                    className="px-2 py-1 text-left font-semibold"
                    style={{ textAlign: c.align }}
                  >
                    {c.header || c.field || '—'}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[0, 1].map((r) => (
                <tr key={r} className={block.striped && r % 2 === 1 ? 'bg-gray-100' : 'bg-white'}>
                  {cols.map((_, i) => (
                    <td key={i} className="px-2 py-1 text-gray-400">
                      …
                    </td>
                  ))}
                </tr>
              ))}
              {block.showSummary && (
                <tr className="bg-gray-200 font-semibold text-gray-600">
                  {cols.map((c, i) => (
                    <td key={i} className="px-2 py-1" style={{ textAlign: c.align }}>
                      {'summary' in c && c.summary && c.summary !== 'none' ? 'Σ' : ''}
                    </td>
                  ))}
                </tr>
              )}
            </tbody>
          </table>
        </div>
      );
    }
    case 'image': {
      const justify =
        block.align === 'center'
          ? 'justify-center'
          : block.align === 'right'
            ? 'justify-end'
            : 'justify-start';
      return (
        <div className={`flex ${justify}`}>
          {block.src ? (
            <img
              src={block.src}
              alt=""
              style={{ width: block.width ?? 160, height: block.height }}
              className="max-w-full object-contain"
            />
          ) : (
            <div
              className="flex items-center justify-center rounded border border-dashed border-gray-300 bg-gray-50 text-xs text-gray-400"
              style={{ width: block.width ?? 160, height: block.height ?? 90 }}
            >
              🖼
            </div>
          )}
        </div>
      );
    }
    case 'kpi':
      return (
        <div className="inline-block rounded border px-3 py-2" style={{ borderColor: block.color }}>
          <p className="text-xs text-gray-500">{text(block.label) || placeholder('Label')}</p>
          <p className="text-2xl font-bold" style={{ color: block.color }}>
            {block.value || placeholder('${vars.…}')}
          </p>
        </div>
      );
    case 'keyValue':
      return (
        <div style={{ fontSize: block.fontSize, color: block.color }}>
          {block.rows.length === 0 && (
            <p className="text-gray-400">{placeholder('Feld: Wert …')}</p>
          )}
          {block.rows.map((r, i) => (
            <div key={i} className="flex py-0.5">
              <span className="font-semibold" style={{ width: block.labelWidth }}>
                {text(r.label) || '—'}
              </span>
              <span className="flex-1">{r.value || '…'}</span>
            </div>
          ))}
        </div>
      );
    case 'list': {
      const items = block.items.length > 0 ? block.items : ['…'];
      const Tag = block.ordered ? 'ol' : 'ul';
      return (
        <Tag
          className={block.ordered ? 'list-decimal pl-5' : 'list-disc pl-5'}
          style={{ fontSize: block.fontSize, color: block.color }}
        >
          {items.map((it, i) => (
            <li key={i}>{text(it) || placeholder('Listenpunkt')}</li>
          ))}
        </Tag>
      );
    }
    case 'callout':
      return (
        <div
          className="rounded p-2"
          style={{
            background: block.background,
            borderLeft: `3px solid ${block.borderColor}`,
            color: block.color,
            fontSize: block.fontSize,
          }}
        >
          {text(block.title) && <p className="font-bold">{text(block.title)}</p>}
          <p>{text(block.content) || placeholder('Hinweistext …')}</p>
        </div>
      );
    case 'signature': {
      const justify =
        block.align === 'center'
          ? 'justify-center'
          : block.align === 'right'
            ? 'justify-end'
            : 'justify-start';
      return (
        <div className={`flex pt-6 ${justify}`}>
          <div style={{ width: block.width }}>
            <div className="border-t border-gray-800" />
            <p className="mt-0.5 text-[10px] text-gray-500">
              {text(block.label) || placeholder('Datum, Unterschrift')}
            </p>
          </div>
        </div>
      );
    }
    case 'watermark':
      return (
        <div className="flex items-center justify-center rounded border border-dashed border-gray-200 bg-gray-50/60 py-4">
          <span
            className="font-bold opacity-50"
            style={{
              color: block.color,
              fontSize: Math.min(block.fontSize, 28),
              transform: `rotate(${block.rotate}deg)`,
            }}
          >
            {text(block.text) || 'ENTWURF'}
          </span>
          <span className="ml-2 text-[10px] text-gray-400">(Wasserzeichen, jede Seite)</span>
        </div>
      );
    case 'chart': {
      const bars = [0.5, 0.8, 0.35, 0.65, 0.45];
      return (
        <div>
          {text(block.title) && <p className="mb-1 text-sm font-semibold">{text(block.title)}</p>}
          {block.chartType === 'pie' ? (
            <div
              className="rounded-full"
              style={{
                width: Math.min(block.height, 120),
                height: Math.min(block.height, 120),
                background: `conic-gradient(${block.color} 0 40%, #93c5fd 40% 70%, #c7d2fe 70% 100%)`,
              }}
            />
          ) : (
            <div
              className="flex items-end gap-1 border-b border-l border-gray-300"
              style={{ height: Math.min(block.height, 140) }}
            >
              {bars.map((b, i) => (
                <div
                  key={i}
                  className="flex-1 rounded-t"
                  style={{ height: `${b * 100}%`, background: block.color, opacity: 0.85 }}
                />
              ))}
            </div>
          )}
          <p className="mt-1 text-[10px] text-gray-400">
            {block.chartType} · {block.sourceKey ? `\${vars.${block.sourceKey}}` : 'Datenquelle'} ·{' '}
            {block.labelField}/{block.valueField}
          </p>
        </div>
      );
    }
    case 'qrcode': {
      const justify =
        block.align === 'center'
          ? 'justify-center'
          : block.align === 'right'
            ? 'justify-end'
            : 'justify-start';
      return (
        <div className={`flex ${justify}`}>
          <div
            className="flex items-center justify-center rounded border border-gray-300 bg-white text-3xl"
            style={{ width: block.size, height: block.size, color: block.color }}
            title={block.value || ''}
          >
            🔳
          </div>
        </div>
      );
    }
    case 'columns':
      return (
        <div className="flex" style={{ gap: block.gap }}>
          {block.columns.map((col, ci) => (
            <div
              key={ci}
              className="min-w-0 flex-1 space-y-1 rounded border border-dashed border-gray-200 p-1"
            >
              {col.length === 0 && (
                <p className="py-3 text-center text-[10px] text-gray-300">Spalte {ci + 1}</p>
              )}
              {col.map((child) => (
                <div
                  key={child.id}
                  onClick={(e) => {
                    e.stopPropagation();
                    onSelectChild?.(child.id);
                  }}
                  className={[
                    'cursor-pointer rounded p-0.5 transition-colors',
                    child.id === selectedId ? 'ring-1 ring-blue-400' : 'hover:bg-gray-50',
                  ].join(' ')}
                >
                  <ReportBlockView block={child} />
                </div>
              ))}
            </div>
          ))}
        </div>
      );
    case 'spacer':
      return (
        <div
          className="rounded border border-dashed border-gray-200 bg-gray-50/50 text-center text-[10px] leading-none text-gray-300"
          style={{ height: block.height }}
        >
          {block.height}px
        </div>
      );
    case 'divider':
      return <hr style={{ borderColor: block.color }} />;
    case 'pageBreak':
      return (
        <div className="flex items-center gap-2 text-[10px] uppercase tracking-wider text-gray-400">
          <span className="h-px flex-1 bg-gray-300" />
          Seitenumbruch
          <span className="h-px flex-1 bg-gray-300" />
        </div>
      );
  }
}

/** localizableString is a plain string in v1; fall back to '' for `$i18n` objects. */
function text(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function placeholder(label: string): string {
  return label;
}
