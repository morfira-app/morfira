/**
 * The key defects the server found at startup (`collectKeyWarnings`).
 *
 * Until ADR 0376 they only appeared as `console.warn` in the log — whoever runs the instance through
 * the interface never saw them. They only change with a restart (the environment is fixed then), so
 * it is enough to remember them once; `index.ts` sets them, the operations check reads them.
 */
let gemerkt: readonly string[] | null = null;

export function merkeStartWarnungen(warnungen: readonly string[]): void {
  gemerkt = [...warnungen];
}

/** `null` means: startup noticed nothing (tests, `createApp()` without `index.ts`). */
export function gemerkteStartWarnungen(): readonly string[] | null {
  return gemerkt;
}
