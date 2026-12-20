/**
 * At most **one** cell of a table is being edited at a time (ADR 0265).
 *
 * Every cell held its edit state for itself. A text field closed anyway, because the
 * double click into the next cell leaves it and leaving saves — a drop-down, a
 * checkbox or a cell with an error message know no “leaving = done” and stayed
 * open. So several input fields stood side by side, and none said which one applies.
 *
 * The session is deliberately not React state: it only remembers how to close the open cell.
 * A shared state “which cell is open” would have re-rendered all cells of the
 * table on every opening — and would need a row identity that is still right after reloading.
 */
export interface CellEditSession {
  /**
   * Reports a cell as open and closes the one open before. `close` must be stable per cell.
   * The deregistration comes back — it takes effect only as long as this cell is still the open one.
   */
  open(close: () => void): () => void;
}

export function createCellEditSession(): CellEditSession {
  let current: (() => void) | null = null;
  return {
    open(close) {
      if (current && current !== close) current();
      current = close;
      return () => {
        if (current === close) current = null;
      };
    },
  };
}
