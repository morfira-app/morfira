/**
 * Three-way merge of two versions of a page (notebook editor, D1) — pure, line by line.
 *
 * If someone saves in between, there used to be only “keep mine” or “reload” — one of the two
 * pieces of work was lost. If both changed **different** places, the versions can be united
 * without asking; only where both touched the same place does a conflict remain, and it then
 * stands visibly in the text instead of being silently decided in favor of one side.
 */

export interface MergeMarkers {
  mine: string;
  theirs: string;
  end: string;
}

export interface MergeResult {
  text: string;
  /** Places where both versions changed the same thing. */
  conflicts: number;
}

/** Upper limit of the comparison table — above it the middle part counts as one changed place. */
const MAX_CELLS = 4_000_000;

/**
 * Matching of equal lines (longest common subsequence): `match[i]` is the line in `b` that
 * corresponds to line `i` of `a`, or −1. Common start and end are split off beforehand.
 */
export function matchLines(a: readonly string[], b: readonly string[]): number[] {
  const match = new Array<number>(a.length).fill(-1);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) {
    match[start] = start;
    start += 1;
  }
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA -= 1;
    endB -= 1;
    match[endA] = endB;
  }
  const n = endA - start;
  const m = endB - start;
  if (n === 0 || m === 0 || n * m > MAX_CELLS) return match;
  const width = m + 1;
  const table = new Uint32Array((n + 1) * width);
  for (let i = n - 1; i >= 0; i -= 1) {
    for (let j = m - 1; j >= 0; j -= 1) {
      table[i * width + j] =
        a[start + i] === b[start + j]
          ? (table[(i + 1) * width + j + 1] ?? 0) + 1
          : Math.max(table[(i + 1) * width + j] ?? 0, table[i * width + j + 1] ?? 0);
    }
  }
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[start + i] === b[start + j]) {
      match[start + i] = start + j;
      i += 1;
      j += 1;
    } else if ((table[(i + 1) * width + j] ?? 0) >= (table[i * width + j + 1] ?? 0)) i += 1;
    else j += 1;
  }
  return match;
}

const same = (a: readonly string[], b: readonly string[]) =>
  a.length === b.length && a.every((line, i) => line === b[i]);

/**
 * Unite `mine` and `theirs`, both starting from `base`. A conflict stands with the markers
 * in the text: first the own, then the foreign version of the place.
 */
export function merge3(
  base: string,
  mine: string,
  theirs: string,
  markers: MergeMarkers
): MergeResult {
  if (mine === theirs || theirs === base) return { text: mine, conflicts: 0 };
  if (mine === base) return { text: theirs, conflicts: 0 };
  const b = base.split('\n');
  const m = mine.split('\n');
  const t = theirs.split('\n');
  const toMine = matchLines(b, m);
  const toTheirs = matchLines(b, t);
  const out: string[] = [];
  let conflicts = 0;
  let bi = 0;
  let mi = 0;
  let ti = 0;
  const resolve = (bEnd: number, mEnd: number, tEnd: number) => {
    const baseChunk = b.slice(bi, bEnd);
    const mineChunk = m.slice(mi, mEnd);
    const theirChunk = t.slice(ti, tEnd);
    if (same(mineChunk, baseChunk)) out.push(...theirChunk);
    else if (same(theirChunk, baseChunk) || same(mineChunk, theirChunk)) out.push(...mineChunk);
    else {
      conflicts += 1;
      out.push(markers.mine, ...mineChunk, markers.theirs, ...theirChunk, markers.end);
    }
  };
  for (let i = 0; i < b.length; i += 1) {
    const inMine = toMine[i] ?? -1;
    const inTheirs = toTheirs[i] ?? -1;
    if (inMine < mi || inTheirs < ti) continue; // preserved in only one version — no anchor point
    resolve(i, inMine, inTheirs);
    out.push(b[i] ?? '');
    bi = i + 1;
    mi = inMine + 1;
    ti = inTheirs + 1;
  }
  resolve(b.length, m.length, t.length);
  return { text: out.join('\n'), conflicts };
}
