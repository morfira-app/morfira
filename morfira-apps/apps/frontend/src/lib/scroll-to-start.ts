/**
 * Scrolls the nearest scrollable ancestor so that `el` sits at its top edge.
 *
 * Deliberately not `scrollIntoView`: it scrolls **every** ancestor along, even an outer column that
 * overflows by just one pixel by chance — and with `block: 'center'` you land in the middle of a
 * long form instead of at its start. The distance is computed at the moment of the call;
 * the caller therefore calls **after** layout (effect after the commit), when collapsed
 * parts above have already disappeared.
 *
 * @param gap Space above the element in px, so that it does not stick to the edge.
 * @returns whether a scrollable ancestor was found.
 */
export function scrollToStart(el: HTMLElement, gap = 4): boolean {
  const container = scrollContainerOf(el);
  if (!container) return false;
  const delta = el.getBoundingClientRect().top - container.getBoundingClientRect().top - gap;
  container.scrollTop = Math.max(0, container.scrollTop + delta);
  return true;
}

/** The nearest ancestor that can scroll vertically (`overflow-y: auto|scroll` and overflows). */
export function scrollContainerOf(el: HTMLElement): HTMLElement | null {
  for (let p = el.parentElement; p; p = p.parentElement) {
    const { overflowY } = getComputedStyle(p);
    if ((overflowY === 'auto' || overflowY === 'scroll') && p.scrollHeight > p.clientHeight) {
      return p;
    }
  }
  return null;
}
