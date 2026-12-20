/**
 * Loading surface of an element (ADR 0097): fills the grid cell and thereby mirrors the real
 * layout — the page stands, only this cell is still working. Used as the Suspense fallback
 * (code chunk loads) and for deferred data sources (data arrives afterwards via `/resolve`).
 *
 * The fade-in is deliberately delayed (`animate-skeleton-appear`, ~350 ms in `index.css`):
 * fast responses lie below the perception threshold and need no indicator —
 * a skeleton flashing up immediately made the page feel slower, not faster.
 */
export default function ElementSkeleton() {
  return (
    <div className="h-full animate-skeleton-appear" aria-busy="true">
      <div className="h-full rounded-lg bg-surface-muted animate-pulse" />
    </div>
  );
}
