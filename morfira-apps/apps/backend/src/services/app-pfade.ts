/**
 * Fixed paths to an app (`/<shortcode>/<page>…`) in configurations — `navigate` targets, tile and
 * row `url`, links in texts. Two ways rewrite them: renaming an app (ADR 0269, in
 * all apps) and importing a bundle under a different shortcode (ADR 0497, only in the bundle). Paths with
 * `${app.APP_SLUG}` follow by themselves anyway.
 */

/**
 * `/<old>` at the start of a value or as the target of a Markdown link — followed by `/ ? # )` or the end.
 * `nurAmAnfang`: only at the start of a value (ADR 0500) — a Markdown link stays as it is.
 */
function pathPattern(slug: string, nurAmAnfang = false): RegExp {
  // A shortcode from a foreign bundle is unchecked — search for it as text, not as a pattern.
  const text = slug.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return nurAmAnfang
    ? new RegExp(`(^)/${text}(?=[/?#]|$)`)
    : new RegExp(`(^|\\]\\()/${text}(?=[/?#)]|$)`, 'g');
}

/** Replace fixed paths to the app in a value; counts the hits and names the old values. */
export function rewritePaths(
  value: unknown,
  from: string,
  to: string,
  opts: { nurAmAnfang?: boolean } = {}
): { value: unknown; hits: number; vorher: string[] } {
  let hits = 0;
  const vorher: string[] = [];
  const re = pathPattern(from, opts.nurAmAnfang);
  const walk = (node: unknown): unknown => {
    if (typeof node === 'string') {
      const neu = node.replace(re, (_m, lead: string) => {
        hits += 1;
        return `${lead}/${to}`;
      });
      if (neu !== node) vorher.push(node);
      return neu;
    }
    if (Array.isArray(node)) return node.map(walk);
    if (node && typeof node === 'object') {
      return Object.fromEntries(Object.entries(node).map(([k, v]) => [k, walk(v)]));
    }
    return node;
  };
  const out = walk(value);
  return { value: hits > 0 ? out : value, hits, vorher };
}

/** The placeholder for the shortcode of the app in which a page runs (`${app.APP_SLUG}`). */
export const APP_SLUG_PLATZHALTER = '${app.APP_SLUG}';

/**
 * Write fixed jump targets with the **own** shortcode (`/elektro/auftraege`) as `/${app.APP_SLUG}/…`
 * (ADR 0500, follow-up G3) — when building by the assistant, so that the app works under every
 * shortcode (import, copy, rename). Only at the start of a value: there the elements resolve the
 * placeholder (tile, button, row/header action, link, `navigate`); a Markdown link stays,
 * as when creating a template (ADR 0493), and the import translates it anyway (ADR 0497).
 */
export function eigeneSprungzieleNeutral(
  value: unknown,
  appSlug: string
): { value: unknown; hits: number; vorher: string[] } {
  return rewritePaths(value, appSlug, APP_SLUG_PLATZHALTER, { nurAmAnfang: true });
}
