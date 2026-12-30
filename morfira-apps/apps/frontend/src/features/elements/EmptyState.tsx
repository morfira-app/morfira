import { createContext, useContext } from 'react';
import { useNavigate, useParams } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { CloudOff, Database, Filter, Hourglass, Inbox, Settings2 } from 'lucide-react';
import type { PageElement } from '@morfira/types';

import { useIstAdmin } from '../../stores/ansicht-store.js';
import { useInspectStore } from '../../stores/inspect-store.js';
import { useBestandteilImCache } from '../shared/bestandteil-im-cache.js';
import { useAkzent } from './akzent.js';

/**
 * Why a data element shows nothing — as a cause, not as a symptom.
 *
 * Before, every empty element carried the same sentence (“Keine Daten vorhanden”, no data available) — in the chart even
 * as a German literal bypassing i18n. That made the most frequent case while building indistinguishable
 * from the rarest:
 *
 * - **No data source configured** — the element was dropped in and never connected. By far the
 *   most frequent reason, and the only one where “no data” is plainly wrong: None
 *   was ever requested.
 * - **Source delivers nothing** — the query ran, the result is empty. That can be perfectly correct
 *   (no orders yet) or due to a filter.
 *
 * For administrators a button leads directly to the place where it can be fixed — the same
 * path as the gear of inspection mode (preselection via the inspect store). End users are not
 * offered it: They cannot change the build, and a button into a 403 helps nobody.
 */

export type EmptyReason = 'no-source' | 'no-rows' | 'filtered' | 'failed' | 'waiting';

interface Props {
  reason: EmptyReason;
  /** For the “im Builder öffnen” (open in builder) button; if missing, the button is omitted. */
  element?: PageElement;
  /** Overrides the default text (e.g. `options.pendingParamsMessage` of the table). */
  message?: string;
  /** Compact presentation for small elements (KPI tile, sparkline). */
  compact?: boolean;
}

const ICONS: Record<EmptyReason, typeof Inbox> = {
  'no-source': Database,
  'no-rows': Inbox,
  filtered: Filter,
  failed: CloudOff,
  waiting: Hourglass,
};

/**
 * Has the data source of the surrounding element failed? (ADR 0277)
 *
 * Set by the `ElementWrapper`, which draws the error bar. Without it, under “Die Daten
 * konnten nicht geladen werden” (the data could not be loaded) stood the configured empty text — in the roofer demo “Nichts zum
 * Abrechnen – alles erledigt.”: An error looked like good news. An empty element with a
 * failed source does not know whether it is empty; it therefore says only that.
 */
export const SourceFailedContext = createContext(false);

/**
 * Was the source of the surrounding element **not queried at all** because a value is missing (a token
 * of the address, a required parameter of an operation, ADR 0443)? Then “was queried and
 * delivered nothing” is not true — and an own empty text (“alles erledigt”, all done) even less so (acceptance check).
 */
export const SourceWaitingContext = createContext(false);

/** Does the element carry a configured data source? Decides between the two main cases. */
export function hasDataSource(element: Pick<PageElement, 'data_source'>): boolean {
  const source = element.data_source as Record<string, unknown> | null | undefined;
  return Boolean(source && typeof source['type'] === 'string' && source['type'] !== '');
}

/** The fitting reason for an element without rows — pure, so the rule stays testable. */
export function emptyReason(
  element: Pick<PageElement, 'data_source'>,
  opts: { hasActiveFilter?: boolean } = {}
): EmptyReason {
  if (!hasDataSource(element)) return 'no-source';
  return opts.hasActiveFilter ? 'filtered' : 'no-rows';
}

export default function EmptyState({ reason: grund, element, message: text, compact }: Props) {
  const { t } = useTranslation();
  const akzent = useAkzent();
  const navigate = useNavigate();
  const params = useParams({ strict: false }) as { appSlug?: string };
  const isAdmin = useIstAdmin();
  const requestSelect = useInspectStore((s) => s.requestSelect);

  // A failed source beats every empty reason and every own empty text: Whether there really is
  // nothing is unknown.
  const failed = useContext(SourceFailedContext);
  const waiting = useContext(SourceWaitingContext);
  // `no-source` stays: Without a source there is nothing to wait for.
  const reason: EmptyReason = failed
    ? 'failed'
    : waiting && grund !== 'no-source'
      ? 'waiting'
      : grund;
  const message = failed || reason === 'waiting' ? undefined : text;
  const Icon = ICONS[reason];
  // Only where there is actually something to fix: An empty result set is not a build error.
  // A built-in part of Morfira (ADR 0450) is not repaired in the builder — the jump ended there.
  const bestandteil = useBestandteilImCache(params.appSlug);
  const canFix =
    isAdmin && reason === 'no-source' && element !== undefined && !!params.appSlug && !bestandteil;

  const openInBuilder = () => {
    if (!element || !params.appSlug) return;
    requestSelect(element.id);
    void navigate({
      to: '/$appSlug/page-builder/$pageId',
      params: { appSlug: params.appSlug, pageId: String(element.page_id) },
    });
  };

  // For the look at the page (Blick, ADR 0637 addendum): empty because it waits, not by its layout.
  const wartet = reason === 'waiting' ? { 'data-wartet': '' } : {};

  if (compact) {
    return (
      <span
        {...wartet}
        className="flex items-center gap-1.5 text-xs text-gray-400 dark:text-gray-500"
      >
        <Icon className="h-3.5 w-3.5 shrink-0" />
        {message ?? t(`emptyState.${reason}.title`)}
      </span>
    );
  }

  return (
    <div
      {...wartet}
      className="flex h-full min-h-24 flex-col items-center justify-center gap-1.5 px-4 py-6 text-center"
    >
      <Icon className="h-6 w-6 text-gray-300 dark:text-gray-600" />
      <p className="text-sm text-gray-500 dark:text-gray-400">
        {message ?? t(`emptyState.${reason}.title`)}
      </p>
      {!message && (
        <p className="max-w-sm text-xs leading-relaxed text-gray-400 dark:text-gray-500">
          {t(`emptyState.${reason}.hint`)}
        </p>
      )}
      {canFix && (
        <button
          onClick={openInBuilder}
          className={`mt-2 inline-flex items-center gap-1.5 rounded border border-gray-200 px-2.5 py-1 text-xs font-medium transition-colors dark:border-gray-700 ${akzent('verweisKnopf')}`}
        >
          <Settings2 className="h-3.5 w-3.5" />
          {t('emptyState.configure')}
        </button>
      )}
    </div>
  );
}
