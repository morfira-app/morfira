import { createContext, useContext } from 'react';

/**
 * Reports to the frame (`ElementWrapper`) the place where the inspection gear in the header
 * of the element should stand (ADR 0337). `null` means: no frame or inspection off — then there is
 * no place either.
 */
export const GearSlotContext = createContext<((slot: HTMLElement | null) => void) | null>(null);

/**
 * The gear's place in an element header — **always last** in the row, so that it stands
 * at the far right and the element's buttons sit flush to the left of it.
 *
 * An element without a header provides no place; then the frame puts the gear above
 * the element (ADR 0142). Outside inspection the place renders nothing, the row stays
 * unchanged.
 */
export default function ElementGearSlot() {
  const melden = useContext(GearSlotContext);
  if (!melden) return null;
  return <span ref={melden} data-gear-slot="" className="inline-flex shrink-0" />;
}
