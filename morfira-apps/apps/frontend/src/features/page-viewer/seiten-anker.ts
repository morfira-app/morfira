/**
 * The **anchor** of the address as a place for pure view state (ADR 0483).
 *
 * Which tab is open is a spot **within** the page — exactly what the address anchor is
 * for. A page parameter (`?x=…`) would be the wrong place: it travels with the page fetch to
 * the server and sits in the query key (`usePageData`) — every tab change fetched the whole page
 * including all data sources anew. The anchor never reaches the server; a link `#reiter=maengel` on
 * the same page changes only it, a reload keeps it, a link from another page carries it
 * along (`/arch/start#reiter=maengel`).
 *
 * Form: pairs as in a query (`#reiter=maengel&tage=7`), so that several elements of a page can each
 * carry their own name. Pure except for {@link springeZuAnker}.
 */

/** The pairs of an anchor (`#a=1&b=2` or `a=1&b=2`). */
export function ankerPaare(hash: string): URLSearchParams {
  return new URLSearchParams(hash.startsWith('#') ? hash.slice(1) : hash);
}

/** The value of a name in the anchor — `null` if it is missing or empty. */
export function ankerWert(hash: string, name: string): string | null {
  const wert = ankerPaare(hash).get(name);
  return wert === null || wert === '' ? null : wert;
}

/**
 * The anchor after setting new pairs: other names stay, an empty value removes the name
 * (like `?version=` with the page parameters, ADR 0225). Result with `#`, or `''` without pairs.
 */
export function ankerMit(hash: string, neu: string): string {
  const paare = ankerPaare(hash);
  for (const [name, wert] of ankerPaare(neu)) {
    if (wert === '') paare.delete(name);
    else paare.set(name, wert);
  }
  const text = paare.toString();
  return text ? `#${text}` : '';
}

/**
 * A target that consists **only of an anchor** (`#reiter=maengel`) means this page: the pairs go
 * into the anchor of the current address, with an entry in the history (Back selects the previous state)
 * and the `hashchange` that the elements listen to. The router and the page fetch stay untouched.
 */
export function springeZuAnker(ziel: string): void {
  const neu = ankerMit(window.location.hash, ziel);
  if (neu === window.location.hash || (neu === '' && window.location.hash === '')) return;
  // Empty anchor: `location.hash = ''` would leave a bare `#` — via the history without an anchor.
  if (neu === '') {
    window.history.pushState(
      window.history.state,
      '',
      `${window.location.pathname}${window.location.search}`
    );
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    return;
  }
  window.location.hash = neu;
}

/**
 * Update the anchor **without** a history entry — for a state the person chose on the page
 * themselves (a click on a tab): reloading and sharing keep it, "Zurück" (back) does not jump
 * through every tab click. `history.state` is preserved — the router stores its key there.
 */
export function ersetzeAnker(neu: string): void {
  const ziel = ankerMit(window.location.hash, neu);
  if (ziel === window.location.hash) return;
  window.history.replaceState(
    window.history.state,
    '',
    `${window.location.pathname}${window.location.search}${ziel}`
  );
}
