import { Suspense } from 'react';
import React from 'react';
import type { PageElement } from '@morfira/types';
import type { ElementProps } from './registry.js';
import { getElement } from './registry.js';
import { ElementWrapper } from '../page-viewer/ElementWrapper.js';
import type { KindHuelle } from './fach-raster.js';

interface Props {
  elementId: number;
  childData: unknown[];
  appId: number;
  pageId: number;
  /** Space in the slot (ADR 0370) — columns in the grid or base width in the row. */
  huelle?: KindHuelle | undefined;
}

/**
 * Renders a single page element by ID using the element registry. Shared by the
 * `container` and `form` elements, both of which keep their children as a list of
 * element IDs in `config.children`. The full element list is published on
 * `window.__appHubPageElements` by the PageRenderer for this lookup.
 */
export default function ElementChild({ elementId, childData, appId, pageId, huelle }: Props) {
  const elements = (window as unknown as Record<string, unknown>)['__appHubPageElements'] as
    | Array<{ id: number; element_type: string }>
    | undefined;

  const el = elements?.find((e) => e.id === elementId);
  if (!el) {
    return (
      <div className="p-2 text-xs text-red-400 bg-red-50 dark:bg-red-950/40 rounded border border-red-100">
        Element {elementId} nicht gefunden
      </div>
    );
  }

  const reg = getElement(el.element_type);
  if (!reg) {
    return (
      <div className="p-2 text-xs text-gray-400 dark:text-gray-500 bg-gray-50 dark:bg-gray-900 rounded border border-gray-100 dark:border-gray-700">
        Unbekannter Typ: {el.element_type}
      </div>
    );
  }

  const Component = reg.component as React.ComponentType<ElementProps>;
  const asElement = el as unknown as PageElement;

  return (
    <div
      className={huelle?.className ? `min-w-0 ${huelle.className}` : 'min-w-0'}
      style={huelle?.style}
    >
      <ElementWrapper element={asElement} rows={childData}>
        {/* `aria-busy` (GL4, ADR 0501): The view waits until nothing is loading anymore — at this placeholder
            it saw nothing and photographed the table of a tab as a gray bar while its
            building block (lazy) was still on the way. The assistant then reported a loading problem. */}
        <Suspense
          fallback={
            <div
              className="h-8 bg-gray-100 dark:bg-gray-700 animate-pulse rounded"
              aria-busy="true"
            />
          }
        >
          <Component element={asElement} initialData={childData} appId={appId} pageId={pageId} />
        </Suspense>
      </ElementWrapper>
    </div>
  );
}
