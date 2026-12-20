import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { bestandteilOrteDesEintrags } from '@morfira/zod-schemas';

import AdminTabs, { type AdminTab } from '../admin/AdminTabs.js';
import VerwaltungRahmen from './VerwaltungRahmen.js';
import {
  BestandteilHinweisBox,
  bestandteilReiterTab,
  useBestandteilApp,
  useBestandteilSeitenTitel,
} from './BestandteilReiter.js';
import { verwaltungsEintrag } from './register.js';

/**
 * **An entry of the Core administration in the Administration** (ADR 0452): frame with title, tab
 * bar from the one outline (`BESTANDTEIL_SEITEN_ORTE`,
 * ADR 0461), below it the page of the bundle — the pages stay configuration (E1), only place, frame
 * and outline change.
 *
 * - **Every tab is a `BestandteilReiter`** (ADR 0461): it resolves the app itself and renders the
 *   page; the same component stands in mixed entries next to tabs of the apps.
 * - **If the app is missing, the sentence stands in place of the page** — here, where all tabs are
 *   pages of the same built-in part, once for the whole entry instead of identically in every tab
 *   (and without a tab bar of bare short names).
 * - **One title.** The frame carries it; the renderer does not show `meta.heading` (`hideHeading`).
 * - **Tab switching without foreign parameters** — the tab rule of the bundle pages
 *   (`parameter: 'keine'`, `bestandteilReiterTab`): parameters of one page (`?vid=5`, `?edit_id=3`)
 *   do not migrate to the next.
 * - **Full width, no `AdminPageShell`.** The pages bring their own grid (tables, dialogs, filling
 *   elements); a text column of `max-w-5xl` would cut them off. Deliberate exception to ADR 0098
 *   (“every tab renders in `AdminPageShell`”) — named in the ADR and in the guard
 *   `admin-page-shell.test.ts`. Padding comes once from the shell's `<main>`, scrolling happens only
 *   in the content area below the tab bar (`AdminTabs`).
 */
export default function BestandteilEintragSeite({ eintragKey }: { eintragKey: string }) {
  const { t } = useTranslation();
  const eintrag = verwaltungsEintrag(eintragKey);
  const orte = useMemo(() => bestandteilOrteDesEintrags(eintragKey), [eintragKey]);
  const bestandteil = eintrag?.bestandteilSeiten?.schluessel ?? null;
  const { app, hinweis } = useBestandteilApp(bestandteil);
  // The titles of the tabs are in the bundle (`meta.title`) — the same query as an app's menu.
  const titel = useBestandteilSeitenTitel(bestandteil);

  const tabs = useMemo<AdminTab[]>(
    () => orte.map((o) => bestandteilReiterTab(o, titel?.get(o.seite) ?? o.seite)),
    [orte, titel]
  );

  if (!eintrag || !bestandteil) return null;

  if (hinweis) {
    return (
      <div className="flex flex-col" data-testid="bestandteil-eintrag-hinweis">
        <VerwaltungRahmen bereich={eintrag.key} />
        <BestandteilHinweisBox hinweis={hinweis} testid="bestandteil-eintrag-hinweis-text" />
      </div>
    );
  }

  // Render only with the names of the tabs — otherwise the short names would briefly stand there.
  // If `/nav` fails (`null`), the tabs carry their short name; the page itself loads anyway.
  if (!app || titel === undefined) {
    return (
      <div className="flex flex-col">
        <VerwaltungRahmen bereich={eintrag.key} />
        <div className="text-sm text-content-faint">{t('common.loading')}</div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col" data-testid={`bestandteil-eintrag-${eintrag.key}`}>
      <AdminTabs tabs={tabs} bereich={eintrag.key} />
    </div>
  );
}
