import { useTranslation } from 'react-i18next';

/** Column plus the empty left padding of the next cell — 44 px at the default spacing. */
const TABLET_BREITE =
  'max-lg:w-[calc(100%+var(--table-cell-px,0.75rem))] pointer-coarse:w-[calc(100%+var(--table-cell-px,0.75rem))]';

/**
 * Arrow that opens the detail of a row — for columns folded away (`options.responsive`) and for
 * `detailFields`. Its cell has to be `relative`.
 *
 * The glyph stands in the flow as before, so no row and no column changes its size. The button lies over
 * it and covers the whole cell: beside the 15 × 20 px glyph a tap did nothing (finding BA44), and without
 * “Für Tablet” (for tablet) this arrow is the only way to the folded columns.
 *
 * It ends at the row on purpose. A fixed 44 px target reaches into the neighbor of a compact table, where
 * the later row wins — the tap would open the wrong one.
 */
export default function RowToggle({
  open,
  onToggle,
  touch = false,
  besideCheckbox = false,
}: {
  open: boolean;
  onToggle: () => void;
  /** Glyph box of 44 px (demo finding EL14) — the row grows along. */
  touch?: boolean;
  /** The selection box follows directly: do not cover it. */
  besideCheckbox?: boolean;
}) {
  const { t } = useTranslation();
  return (
    <>
      <button
        type="button"
        data-testid="table-row-toggle"
        aria-label={t('table.toggleDetail')}
        aria-expanded={open}
        onClick={(e) => {
          e.stopPropagation();
          onToggle();
        }}
        className={`peer absolute inset-y-0 left-0 w-full ${besideCheckbox ? '' : TABLET_BREITE}`}
      />
      <span
        aria-hidden="true"
        className={`${touch ? 'inline-flex min-h-11 min-w-11 items-center justify-center text-base' : 'px-1'} text-content-faint peer-hover:text-content-strong transition-colors`}
      >
        {open ? '▾' : '▸'}
      </span>
    </>
  );
}
