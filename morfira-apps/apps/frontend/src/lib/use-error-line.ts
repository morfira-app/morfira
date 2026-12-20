import { useCallback, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { apiErrorLine } from './api-error-text.js';

/**
 * `apiErrorLine` as a **stable** function for effects and callbacks that load data (ADR 0591). With `t`
 * in their dependencies, such an effect would load again on a language switch — and, with a test double
 * that hands out a new `t` per render, endlessly (state → render → new `t` → effect …). The function
 * always formulates with the current `t`, but its identity never changes.
 */
export function useErrorLine(): (err: unknown) => string {
  const { t } = useTranslation();
  const aktuell = useRef(t);
  aktuell.current = t;
  return useCallback((err: unknown) => apiErrorLine(err, aktuell.current), []);
}
