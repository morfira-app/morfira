import type { TFunction } from 'i18next';
import { getElement } from './registry.js';

/**
 * Translated display label for an element type. Falls back to the registry's
 * static German label (and finally the raw type) when no translation exists.
 * Centralizes the dynamic `elements.<type>` key lookup.
 */
export function elementLabel(t: TFunction, type: string): string {
  const reg = getElement(type);
  return t(`elements.${type}`, { defaultValue: reg?.label ?? type });
}
