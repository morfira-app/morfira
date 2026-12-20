import type { ReactNode } from 'react';
import { Link, useParams } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';

/**
 * Shared building blocks of the connection sections. The tabs bundle several lists on **one**
 * page (instead of a separate page per list) — the same header and the same inherited marker
 * everywhere, so that the sections do not drift apart visually.
 */

/** Header of a section: title + explanatory subtitle + one primary action. */
export function SectionHeader({
  title,
  subtitle,
  actionLabel,
  onAction,
  extraActions,
  actionTestId,
}: {
  title: string;
  subtitle: string;
  actionLabel?: string;
  onAction?: () => void;
  /** Further buttons to the left of the main action (e.g. “Aus Vorlage” (from template), ADR 0447). */
  extraActions?: ReactNode;
  /** Identifier of the main button — the dialog it opens returns focus there (ADR 0449, K5). */
  actionTestId?: string;
}) {
  return (
    <>
      <div className="flex items-center justify-between mb-1">
        <h2 className="text-base font-semibold text-content">{title}</h2>
        <div className="flex items-center gap-2">
          {extraActions}
          {actionLabel && onAction && (
            <button
              onClick={onAction}
              {...(actionTestId ? { 'data-testid': actionTestId } : {})}
              className="px-3 py-1.5 bg-blue-600 text-white text-xs rounded-lg hover:bg-blue-700 transition-colors"
            >
              {actionLabel}
            </button>
          )}
        </div>
      </div>
      <p className="text-xs text-content-faint mb-4">{subtitle}</p>
    </>
  );
}

/**
 * Marks an entry that comes from the cross-app level (migration 107). Without this
 * sign an app would see a connection without an edit button and nobody would know why.
 */
export function InheritedBadge() {
  const { t } = useTranslation();
  return (
    <span
      className="ml-2 text-[10px] px-1.5 py-0.5 rounded-full bg-indigo-100 dark:bg-indigo-900/40 text-indigo-700 dark:text-indigo-300 align-middle"
      title={t('connections.inheritedHint')}
    >
      {t('connections.inherited')}
    </span>
  );
}

type GlobalGepflegt = 'data-sources' | 'llm' | 'llm-grants';

/**
 * Where an inherited entry is maintained: data sources under “Verbindungen” of the instance, the
 * LLM connections since ADR 0462 under “KI & Wissen › KI-Modelle” (“Verbindungen” tab).
 */
const GLOBAL_GEPFLEGT: Record<GlobalGepflegt, { to: string; tab: string }> = {
  'data-sources': { to: '/admin-global/connections', tab: 'data-sources' },
  llm: { to: '/admin-global/ai-models', tab: 'connections' },
  // The grants of global AI connections — since ADR 0468 a matrix of the instance.
  'llm-grants': { to: '/admin-global/ai-models', tab: 'grants' },
};

/**
 * Instead of edit/delete on an inherited entry: the way to where it is maintained. Before, the
 * buttons were simply missing, and the app page did not say where to change the connection.
 */
export function EditGloballyLink({
  tab,
  testid = 'edit-globally',
  label,
}: {
  tab: GlobalGepflegt;
  testid?: string;
  /** Own wording, where not an inherited entry but a setting of the instance is meant. */
  label?: string;
}) {
  const { t } = useTranslation();
  // Only on the “Diese App” level (there an entry inherits); the target is the app-less instance page
  // (ADR 0434) — the shell remembers the way back into this app.
  const { appSlug } = useParams({ strict: false }) as { appSlug?: string };
  if (!appSlug) return null;
  const ziel = GLOBAL_GEPFLEGT[tab];
  return (
    <Link
      to={ziel.to}
      search={{ tab: ziel.tab }}
      title={t('connections.inheritedHint')}
      data-testid={testid}
      className="px-3 py-1 text-xs rounded-lg transition-colors whitespace-nowrap text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40"
    >
      {label ?? t('connections.editGlobally')}
    </Link>
  );
}

/**
 * On the instance level: for which apps is the global connector granted (ADR 0222)? An app
 * uses it only after the grant in its “Datenzugriff” tab — without this row the admin would see
 * a connector here and take it to be available everywhere.
 */
export function GrantedApps({
  apps,
  hintKey = 'connections.grantedHint',
}: {
  apps: string[] | undefined;
  /** The hint on the grant — for AI connections with the free default AI (ADR 0223). */
  hintKey?: string;
}) {
  const { t } = useTranslation();
  if (!apps) return null;
  return (
    <p className="text-xs text-content-muted truncate" title={t(hintKey)}>
      {apps.length > 0
        ? t('connections.grantedFor', { apps: apps.join(', ') })
        : t('connections.grantedNone')}
    </p>
  );
}
