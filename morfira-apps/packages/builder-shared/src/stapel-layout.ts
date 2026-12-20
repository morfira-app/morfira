/**
 * **Phone layout from the desktop layout** (ADR 0455, variant A) — pure, so that bundle scripts,
 * guards and later the editor read the same calculation.
 *
 * At 390 px a column of the 12-column grid is a good 20 px wide: two elements side by side become
 * unreadably narrow. Stacking is therefore done in reading order — top before bottom, left before right
 * (`y`, then `x`) —, every element across the full width (`x: 0`, `w` = column count of the grid).
 * The height `h` stays, as does every further field (`fitContent`, `fillY`, `minH` …); `y` runs
 * consecutively, without gap and without overlap. Fields of the layout itself (`gap`, `rowHeight`,
 * `version`, `fit`) are taken over unchanged by the result.
 *
 * Deliberately **not** in the renderer (variant B): that would then restack every page of every customer app
 * without its own phone layout — a change that only the customer may decide.
 */

export interface StapelPlatz {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface StapelLayout {
  gridCols?: number;
  items: readonly StapelPlatz[];
}

export function stapelLayout<L extends StapelLayout>(defaultLayout: L): L {
  const spalten =
    typeof defaultLayout.gridCols === 'number' && defaultLayout.gridCols > 0
      ? defaultLayout.gridCols
      : 12;
  // `sort` is stable: equal places keep their order in the bundle.
  const geordnet = [...defaultLayout.items].sort((a, b) => a.y - b.y || a.x - b.x);
  let y = 0;
  const items = geordnet.map((platz) => {
    const gestapelt = { ...platz, x: 0, y, w: spalten };
    y += platz.h;
    return gestapelt;
  });
  return { ...defaultLayout, items };
}
