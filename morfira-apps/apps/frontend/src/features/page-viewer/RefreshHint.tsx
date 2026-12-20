/**
 * Hint "die Seite aktualisiert sich" (the page is updating) on a param/locale change of the same page (ADR 0097: the
 * old response stays in place, `placeholderData`).
 *
 * **Occupies no space** (ADR 0528): the strip stood in the flow with height and spacing and pushed
 * the page down by 14 px on every change and back again — in the notebook on every opening
 * of a page, because the note is chosen via a parameter. Now it sits in a shell of
 * height 0 above the content. It is only faded in after ~350 ms like the skeleton (`index.css`):
 * a quick change shows nothing at all.
 */
export default function RefreshHint() {
  return (
    <div className="pointer-events-none relative h-0" aria-busy="true" data-testid="page-refresh">
      <div className="absolute inset-x-0 -top-1 h-0.5 animate-skeleton-appear rounded bg-accent" />
    </div>
  );
}
