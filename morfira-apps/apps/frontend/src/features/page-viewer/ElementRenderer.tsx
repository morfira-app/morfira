import { Suspense } from 'react';
import type { PageElement } from '@morfira/types';
import { getElement, type ElementProps } from '../elements/registry.js';
import {
  useRuntimeElementTypes,
  findRuntimeType,
  resolveRuntimeElement,
} from '../elements/runtime-types.js';
import { ElementWrapper } from './ElementWrapper.js';
import ElementErrorBoundary from './ElementErrorBoundary.js';
import ElementSkeleton from './ElementSkeleton.js';

interface Props {
  element: PageElement;
  initialData: unknown[];
  appId: number;
  pageId: number;
  /** Personal display state from the page load (ADR 0075). */
  layout?: Record<string, unknown>;
}

function UnknownElement({ type }: { type: string }) {
  return (
    <div className="h-full flex items-center justify-center rounded-lg border-2 border-dashed border-gray-200 dark:border-gray-700 text-sm text-gray-400 dark:text-gray-500">
      Unbekannter Typ: {type}
    </div>
  );
}

export function ElementRenderer({ element, initialData, appId, pageId, layout }: Props) {
  // Runtime plugin loader (G7): unknown types are mapped on demand via the manifest to
  // their core renderer (defaultConfig under the element config, element wins).
  const manifests = useRuntimeElementTypes();
  let registration = getElement(element.element_type);
  let resolvedElement = element;

  if (!registration) {
    const manifest = findRuntimeType(element.element_type, manifests);
    const resolved = manifest ? resolveRuntimeElement(element, manifest) : null;
    if (resolved) {
      registration = resolved.registration;
      resolvedElement = resolved.element;
    }
  }

  if (!registration) {
    return <UnknownElement type={element.element_type} />;
  }

  const Component = registration.component;
  const props: ElementProps = {
    element: resolvedElement,
    initialData,
    appId,
    pageId,
    ...(layout ? { layout } : {}),
  };

  return (
    <ElementWrapper element={element} rows={initialData}>
      <ElementErrorBoundary {...(element.ref_name ? { refName: element.ref_name } : {})}>
        <Suspense fallback={<ElementSkeleton />}>
          <Component {...props} />
        </Suspense>
      </ElementErrorBoundary>
    </ElementWrapper>
  );
}
