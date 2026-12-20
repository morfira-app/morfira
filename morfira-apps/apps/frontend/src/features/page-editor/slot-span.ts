import { FACH_SPALTEN, slotSpanVon } from '@morfira/builder-shared';

/** The steps in twelfths, wide to narrow (ADR 0370); "Voll" (full) is text, not a symbol. */
export const SLOT_SPAN_STUFEN = [
  { value: '12', label: null },
  { value: '9', label: '¾' },
  { value: '8', label: '⅔' },
  { value: '6', label: '½' },
  { value: '4', label: '⅓' },
  { value: '3', label: '¼' },
] as const;

/**
 * The short form of a set width for a tile ("½", "5/12") — `null` at full width,
 * since that is the normal case and needs no note.
 */
export function slotSpanKurz(config: unknown): string | null {
  const span = slotSpanVon(config);
  if (span === null || span === FACH_SPALTEN) return null;
  return SLOT_SPAN_STUFEN.find((s) => s.value === String(span))?.label ?? `${span}/${FACH_SPALTEN}`;
}
