/**
 * Pure helpers of the header bar (ADR 0338).
 */

/**
 * Does the browser run on an Apple device? There the key of the quick search is ⌘, everywhere
 * else Ctrl. The header bar used to always show ⌘K — on Linux and Windows a key that does not
 * exist on the keyboard, while the tooltip next to it said “Strg+K”.
 */
export function istApple(platform: string): boolean {
  return /Mac|iPhone|iPad|iPod/i.test(platform);
}
