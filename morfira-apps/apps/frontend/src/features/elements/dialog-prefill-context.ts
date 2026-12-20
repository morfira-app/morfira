import { createContext, useContext } from 'react';

/**
 * F8 — dialog→child prefill: a `dialog` element provides the row passed along on opening (event
 * `payload` of a table row action) via this context; a `record-form` child with
 * `prefillFromDialog` fills its fields from it (also nested dict/list values via the
 * json field). That way editing works for resources without a GET-one endpoint, without URL params
 * (which objects values do not survive). Deliberately slim: only the payload, no further state.
 */
export interface DialogPrefillValue {
  payload: Record<string, unknown> | null;
}

export const DialogPrefillContext = createContext<DialogPrefillValue>({ payload: null });

export function useDialogPrefill(): DialogPrefillValue {
  return useContext(DialogPrefillContext);
}
