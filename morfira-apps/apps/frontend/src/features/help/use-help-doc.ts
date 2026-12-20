import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api-client.js';

// ONE source for the categories (@morfira/zod-schemas) — the local copy here was a second source
// of truth and promptly drifted apart with the design extension (ADR 0088).
import type { HelpCategory, HelpLanguage } from '@morfira/zod-schemas';
export type { HelpCategory, HelpLanguage } from '@morfira/zod-schemas';

/** One existing language version of a help topic (the editor compares their times). */
export interface HelpDocVersion {
  lang: HelpLanguage;
  updated_at: string | null;
  updated_by: string | null;
}

export interface HelpDoc {
  category: HelpCategory;
  type_key: string;
  /** Language of this text — the reader's, or the other one if the topic has none in theirs. */
  lang: HelpLanguage;
  title: string;
  content_md: string;
  updated_at: string | null;
  updated_by: string | null;
  /** The languages the topic exists in. */
  languages: HelpDocVersion[];
}

export interface HelpSearchHit {
  category: HelpCategory;
  type_key: string;
  lang: HelpLanguage;
  title: string;
  snippet: string;
}

/** Index row (without content) — carries the catalog of the Help center. */
export interface HelpIndexEntry {
  category: HelpCategory;
  type_key: string;
  lang: HelpLanguage;
  title: string;
  updated_at: string | null;
  updated_by: string | null;
  has_content: boolean;
}

/**
 * Reading and searching run via `/api/help` — open to **every** signed-in user, not just to
 * admins (ADR 0060): the help is product documentation, and an `editor` who builds apps needs it
 * just as much. Only writing stays under `/api/admin/help`.
 *
 * The server answers in the language of the interface (`Accept-Language`, Mehrsprachigkeit AP6) —
 * every query key carries it, so switching the language loads again instead of showing the cache.
 */

/**
 * True if a help text is in another language than the interface — the dialog says so. Pure and
 * tested; `uiLanguage` may carry a region (`de-AT`).
 */
export function isOtherLanguage(textLang: string | undefined, uiLanguage: string): boolean {
  return !!textLang && textLang !== uiLanguage.slice(0, 2);
}

/**
 * The editor's warning for one language version: `missing` if it does not exist yet, `older` if
 * another version was changed later (it may lack what was added there), else `null`. Pure and tested.
 */
export function versionState(
  languages: readonly HelpDocVersion[],
  lang: HelpLanguage
): { kind: 'missing' } | { kind: 'older'; newer: HelpLanguage } | null {
  const own = languages.find((v) => v.lang === lang);
  if (!own) return { kind: 'missing' };
  const ownTime = own.updated_at ? Date.parse(own.updated_at) : 0;
  const newer = languages.find(
    (v) => v.lang !== lang && v.updated_at !== null && Date.parse(v.updated_at) > ownTime
  );
  return newer ? { kind: 'older', newer: newer.lang } : null;
}

/**
 * The title of a help text: its H1 without the generator's key in parentheses
 * (`# Tabelle (\`table\`)` → `Tabelle`) — the rule of the seed (`extractTitle` in `db/help-seed.ts`).
 */
export function titleFromMarkdown(md: string, fallback: string): string {
  const line = md.split('\n').find((l) => l.startsWith('# '));
  if (!line) return fallback;
  return (
    line
      .replace(/^#\s+/, '')
      .replace(/\s*\(`[^`]+`\)\s*$/, '')
      .trim() || fallback
  );
}

/**
 * Loads the help text of an element (if missing → empty default from the backend). Without `lang`
 * in the interface language (else the other one); with `lang` exactly that version — the editor.
 */
export function useHelpDoc(
  category: HelpCategory,
  typeKey: string,
  enabled = true,
  lang?: HelpLanguage
) {
  const { i18n } = useTranslation();
  const query = lang ? `?lang=${lang}` : '';
  return useQuery({
    queryKey: ['help-doc', category, typeKey, lang ?? 'ui', i18n.language],
    queryFn: () => api.get<{ data: HelpDoc }>(`/api/help/${category}/${typeKey}${query}`),
    select: (r) => r.data,
    enabled: enabled && !!typeKey,
    staleTime: 60_000,
  });
}

/** Global full-text search across all help entries (from 2 characters). */
export function useHelpSearch(query: string) {
  const { i18n } = useTranslation();
  const q = query.trim();
  return useQuery({
    queryKey: ['help-search', q, i18n.language],
    queryFn: () =>
      api.get<{ data: HelpSearchHit[] }>(`/api/help/search?q=${encodeURIComponent(q)}`),
    select: (r) => r.data,
    enabled: q.length >= 2,
    staleTime: 30_000,
  });
}

/**
 * Index of all help entries (without content) for the catalog of the Help center. Long
 * `staleTime`: the stock changes only when an admin edits a help entry or a release brings new
 * building blocks — neither happens by the minute.
 */
export function useHelpIndex() {
  const { i18n } = useTranslation();
  return useQuery({
    queryKey: ['help-index', i18n.language],
    queryFn: () => api.get<{ data: HelpIndexEntry[] }>('/api/help'),
    select: (r) => r.data,
    staleTime: 5 * 60_000,
  });
}

/** Saves (upsert) a help text in one language (admin). */
export function useSaveHelpDoc(category: HelpCategory, typeKey: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (body: { title: string; content: string; lang: HelpLanguage }) =>
      api.put<{ data: HelpDoc }>(`/api/admin/help/${category}/${typeKey}`, body),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['help-doc', category, typeKey] });
      void qc.invalidateQueries({ queryKey: ['help-search'] });
      void qc.invalidateQueries({ queryKey: ['help-index'] });
    },
  });
}

/** A page help of the opened app — the text behind "Hilfe zu dieser Seite" (help for this page) in the help menu. */
export interface SeitenHilfe {
  slug: string;
  title: string;
  help: string;
}

/**
 * The page helps of an app — the manual to read through.
 *
 * The help menu shows the help of **one** page; whoever gets up to speed does not want to click
 * 32 pages one by one. Without `appId` nothing is queried: the Help center also exists outside
 * any app, and there the section is moot.
 */
export function usePageHelp(appId: number | undefined) {
  // Title and help come in the reader's language (ADR 0026) — the key carries it.
  const { i18n } = useTranslation();
  return useQuery({
    queryKey: ['page-help', appId, i18n.language],
    queryFn: () => api.get<{ data: SeitenHilfe[] }>(`/api/help/pages/${appId}`),
    select: (r) => r.data,
    enabled: typeof appId === 'number' && appId > 0,
    staleTime: 5 * 60_000,
  });
}
