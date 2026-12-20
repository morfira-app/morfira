import { useQuery } from '@tanstack/react-query';
import type { PageElement } from '@morfira/types';
import { api } from '../../lib/api-client.js';
import { getElement, type ElementRegistration } from './registry.js';

/**
 * Runtime plugin loader (G7, v1: element types). A manifest type is a **derived**
 * type: `baseType` points to a core renderer registered at build time; `defaultConfig`
 * lies **under** the element config when rendering (element wins). Resolution happens
 * on demand at the registry lookup — no code slot, no intervention in the core registry.
 */

export interface RuntimeElementType {
  typeKey: string;
  baseType: string;
  label: string;
  category: string;
  description?: string;
  defaultConfig: Record<string, unknown>;
}

export function useRuntimeElementTypes(): RuntimeElementType[] {
  const { data } = useQuery({
    queryKey: ['element-type-manifests'],
    queryFn: () => api.get<{ data: RuntimeElementType[] }>('/api/apps/element-types'),
    staleTime: 60_000,
  });
  return data?.data ?? [];
}

/** Pure: find the manifest for the type key. */
export function findRuntimeType(
  typeKey: string,
  manifests: RuntimeElementType[]
): RuntimeElementType | undefined {
  return manifests.find((m) => m.typeKey === typeKey);
}

/**
 * Pure: map an element of a manifest type onto the core renderer — `element_type` becomes
 * the `baseType`, the manifest defaults lie under the element config. Returns `null`
 * if the `baseType` has no registered core renderer (no derivation chaining).
 */
export function resolveRuntimeElement(
  element: PageElement,
  manifest: RuntimeElementType
): { registration: ElementRegistration; element: PageElement } | null {
  const registration = getElement(manifest.baseType);
  if (!registration) return null;
  return {
    registration,
    element: {
      ...element,
      element_type: manifest.baseType,
      config: { ...manifest.defaultConfig, ...element.config },
    },
  };
}
