// F6: removes empty query parameters (`key=` without a value) from a resolved URL. Pure & tested.
// Bare flags without `=` (`?verbose`) are kept; an optional `#hash` is respected. If the
// result is empty, the `?` is dropped. Deliberately manual (instead of URLSearchParams) to leave the existing
// encoding of the remaining parameters unchanged.
export function stripEmptyQueryParams(url: string): string {
  const qi = url.indexOf('?');
  if (qi === -1) return url;
  const base = url.slice(0, qi);
  const hashIdx = url.indexOf('#', qi);
  const query = hashIdx === -1 ? url.slice(qi + 1) : url.slice(qi + 1, hashIdx);
  const hash = hashIdx === -1 ? '' : url.slice(hashIdx);
  const kept = query.split('&').filter((pair) => {
    if (pair === '') return false;
    const eq = pair.indexOf('=');
    if (eq === -1) return true; // bare flag (`verbose`) → keep
    return pair.slice(eq + 1) !== ''; // `key=` without a value → discard
  });
  return kept.length > 0 ? `${base}?${kept.join('&')}${hash}` : `${base}${hash}`;
}
