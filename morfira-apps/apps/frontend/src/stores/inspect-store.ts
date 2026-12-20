import { create } from 'zustand';
import { begrenzeHoehe, leseHoehe } from './diagnose-schublade.js';

/**
 * Runtime inspection mode for admins: when it is active, the page viewer shows on every
 * element a cogwheel that jumps directly into the page builder to exactly this element.
 * The store is deliberately cross-cutting (stores/), so that header (AppShell) and viewer
 * (ElementWrapper) can share it without violating the editor/viewer isolation (ADR 0025).
 */
interface InspectState {
  /** Inspection mode on/off (button in the build tools of the header, ADR 0338). */
  enabled: boolean;
  toggle: () => void;
  setEnabled: (value: boolean) => void;

  /**
   * The diagnostics window (ADR 0142). The header button switches **both** on — cogwheels and
   * window (since ADR 0188 initially as a bar) —, but the window can be closed individually: whoever needs only the cogwheels to
   * find an element should not have half the page covered.
   */
  panelOpen: boolean;
  setPanelOpen: (value: boolean) => void;

  /**
   * Expanded or only the bar (ADR 0188). Switching on inspection **always** collapses it:
   * you often need the cogwheels, rarely the full window — and the bar says with its
   * counters whether expanding is worthwhile.
   */
  panelExpanded: boolean;
  setPanelExpanded: (value: boolean) => void;

  /** Height of the open drawer in vh — dragged at the top edge, remembered per browser. */
  panelHeightVh: number;
  setPanelHeightVh: (value: number) => void;

  /** The ref whose element view is open — exactly one, otherwise they cover the whole page. */
  openElementRef: string | null;
  setOpenElementRef: (ref: string | null) => void;

  /**
   * Element that should be preselected after the jump into the page builder. The EditorShell
   * consumes the value after the page has loaded and then resets it.
   */
  pendingSelectElementId: number | null;
  requestSelect: (elementId: number) => void;
  clearSelect: () => void;
}

export const useInspectStore = create<InspectState>((set) => ({
  enabled: false,
  // Switching on shows the bar again — otherwise it would stay gone forever after being closed once —,
  // but collapsed (ADR 0188). An open element view ends with the mode: otherwise it would hang
  // in the store and, on switching on again, mark a cogwheel as open that shows nothing.
  toggle: () =>
    set((s) => ({
      enabled: !s.enabled,
      panelOpen: !s.enabled,
      panelExpanded: false,
      openElementRef: null,
    })),
  setEnabled: (value) =>
    set({
      enabled: value,
      openElementRef: null,
      ...(value ? { panelOpen: true, panelExpanded: false } : {}),
    }),

  panelOpen: true,
  setPanelOpen: (value) => set({ panelOpen: value }),

  panelExpanded: false,
  setPanelExpanded: (value) => set({ panelExpanded: value }),

  panelHeightVh: leseHoehe(),
  setPanelHeightVh: (value) => set({ panelHeightVh: begrenzeHoehe(value) }),

  openElementRef: null,
  setOpenElementRef: (ref) => set({ openElementRef: ref }),

  pendingSelectElementId: null,
  requestSelect: (elementId) => set({ pendingSelectElementId: elementId }),
  clearSelect: () => set({ pendingSelectElementId: null }),
}));
