import { createContext, useContext } from 'react';

/**
 * Marks the subtree rendered inside a `form` element. Input elements (datepicker,
 * dropdown, multiselect) check for its presence: when inside a form they register
 * their value but **defer** the reload — the form's "Anwenden" button applies all
 * filters at once instead of each input triggering its own round-trip.
 */
export interface FormContextValue {
  /** Bumped by the form's reset button; inputs remount on change to clear to defaults. */
  resetNonce: number;
}

export const FormContext = createContext<FormContextValue | null>(null);

/** Returns the enclosing form context, or `null` when the element is not inside a form. */
export function useOptionalFormContext(): FormContextValue | null {
  return useContext(FormContext);
}
