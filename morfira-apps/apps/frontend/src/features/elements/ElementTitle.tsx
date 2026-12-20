import { useContext, useEffect, useReducer } from 'react';
import ElementGearSlot from './ElementGearSlot.js';
import { ABSCHNITT_TITEL, useImKartenKopf } from './abschnitt.js';
import { PageContext } from '../page-context/PageContextProvider.js';

const TITLE_CLS = 'text-sm font-medium text-content';

/**
 * The heading of an element (O12/O14).
 *
 * Until now `table`, `chart` and `metric-group` carried a `title` in their configuration that was
 * **rendered nowhere** — eight such fields stood alone in the Core Console bundle.
 * In the editor they feigned a label that never appeared; whoever wanted one put a
 * `markdown` element next to it. That is one more element in the layout, one more row of height and one more
 * reference that can slip when re-sorting.
 *
 * Deliberately plain and without own outer spacing: It sits **in** the element, not in front of it,
 * so that the layout grid stays untouched. As a row of its own it carries on the right the place of the
 * inspection gear (ADR 0337); `inline` gives only the text, for a bar that itself carries buttons
 * and gear place (table).
 *
 * **In the head of a section card** (from look generation 2, ADR 0479) it is the title row of the
 * card: a heading (`<h2>`) in size, weight and color from the card's tokens, as tall as
 * a row with buttons. Outside a card it stays as it was.
 */
/**
 * The heading with placeholders substituted (ADR 0494, A3): `Aufträge: ${params.status}` stood there
 * literally — the title bypassed the resolver, unlike text, button and page header. If a
 * placeholder stays unresolved, it stands as it does everywhere else (fallback value: `${params.status|Alle}`).
 * Without placeholders and without page context (preview of single building blocks) the text stays as it is —
 * and the heading does not react to any change of value.
 */
function useAufgeloesterTitel(vorlage: string): string {
  const ctx = useContext(PageContext);
  const [, neuZeichnen] = useReducer((n: number) => n + 1, 0);
  const mitPlatzhalter = vorlage.includes('${');
  useEffect(
    () => (ctx && mitPlatzhalter ? ctx.subscribeAny(neuZeichnen) : undefined),
    [ctx, mitPlatzhalter]
  );
  return ctx && mitPlatzhalter ? ctx.resolve(vorlage) : vorlage;
}

export default function ElementTitle({
  children,
  inline = false,
}: {
  children: string;
  inline?: boolean;
}) {
  const imKopf = useImKartenKopf();
  const text = useAufgeloesterTitel(children);
  if (imKopf) {
    if (inline) return <h2 className={`min-w-0 ${ABSCHNITT_TITEL}`}>{text}</h2>;
    return (
      <div className="mb-3 flex min-h-[1.625rem] shrink-0 items-center gap-2">
        <h2 className={`min-w-0 flex-1 ${ABSCHNITT_TITEL}`}>{text}</h2>
        <ElementGearSlot />
      </div>
    );
  }
  if (inline) return <span className={TITLE_CLS}>{text}</span>;
  return (
    <div className="mb-2 flex items-center gap-2">
      <div className={`min-w-0 flex-1 ${TITLE_CLS}`}>{text}</div>
      <ElementGearSlot />
    </div>
  );
}
