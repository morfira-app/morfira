import { useContext, useEffect, useMemo } from 'react';
import type { PageElement } from '@morfira/types';

import { PageContext } from '../page-context/PageContextProvider.js';
import { datensatzAus, registerDatensatzLeser } from '../../stores/offener-datensatz.js';

/**
 * Reports to the "Mein Assistent" (My assistant) bar which record is open on this page (ADR 0557).
 * Renders nothing; it is only read when the person sends something in the bar.
 */
export function DatensatzLeser({
  seite,
  elemente,
}: {
  seite: string;
  elemente: readonly PageElement[];
}) {
  const ctx = useContext(PageContext);
  // Which table an element with a name shows — only for a source of kind `record`. For a
  // query it is open which table a `record_key` belongs to; then only the key travels.
  const tabelleJeRef = useMemo(() => {
    const m = new Map<string, string>();
    for (const el of elemente) {
      const ds = el.data_source as Record<string, unknown> | null;
      const tabelle = typeof ds?.['collection'] === 'string' ? ds['collection'].trim() : '';
      if (el.ref_name && ds?.['type'] === 'record' && tabelle) m.set(el.ref_name, tabelle);
    }
    return m;
  }, [elemente]);

  useEffect(() => {
    if (!ctx) return;
    return registerDatensatzLeser(() => {
      const d = datensatzAus(ctx.getTree(), tabelleJeRef);
      return d ? { seite, ...d } : null;
    });
  }, [ctx, seite, tabelleJeRef]);

  return null;
}
