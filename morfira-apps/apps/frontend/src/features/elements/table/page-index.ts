/**
 * The page of a table after a reload (pure, testable).
 *
 * The table stays on its page when new data arrives (`autoResetPageIndex: false`) — otherwise
 * it jumped to page 1 after every row action. If the stock shrinks so that the page
 * would lie beyond the end, however, it moves to the last existing one.
 */
export function clampPageIndex(pageIndex: number, pageCount: number): number {
  if (pageCount <= 0) return 0;
  return Math.min(Math.max(pageIndex, 0), pageCount - 1);
}
