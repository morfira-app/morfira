import type { PageMeta, PageLayout, UiRule } from './page.js';
import type { PageElement } from './element.js';
import type { ContextTree } from './context.js';

export interface Application {
  id: number;
  slug: string;
  /** Short names the app carried earlier (ADR 0269) — only in `GET /api/apps`; an old one is redirected. */
  formerSlugs?: string[];
  name: string;
  meta: {
    icon?: string;
    color?: string;
    description?: string;
    /** Page with which the app opens (ADR 0190); if missing, the first of the menu. */
    startPage?: string;
    /** Persons of the app (ADR 0393): table and login field — from it `${user.RECORD}`. */
    persons?: { collection: string; loginField: string };
    /** Per-app theming (G5): a small token set → CSS custom properties on the shell wrapper. */
    theme?: {
      accent?: string;
      /** Accent color in dark mode (ADR 0093). */
      accentDark?: string;
      logoUrl?: string;
      /** Per-app image, centered in the shell header (http(s) or data:image upload). */
      headerImageUrl?: string;
      colorScheme?: 'light' | 'dark' | 'system';
      /** Curated preset as a starting point (ADR 0091) — prefills, does not lock. */
      preset?: string;
      /** Neutral series behind surfaces, text and borders (ADR 0091). */
      neutral?: 'slate' | 'gray' | 'zinc' | 'stone';
      /** Base density of the interface (ADR 0092). */
      density?: 'compact' | 'normal' | 'comfortable';
      /** Table style per level (ADR 0092) — applies to all tables, an element can deviate. */
      table?: {
        density?: 'compact' | 'normal' | 'comfortable';
        zebra?: 'off' | 'rows';
        grid?: 'none' | 'horizontal' | 'both';
        header?: 'plain' | 'filled' | 'strong';
        rowHover?: 'off' | 'subtle' | 'clear';
        numberFont?: 'proportional' | 'tabular';
      };
      fontFamily?: string;
      /**
       * Look generation (ADR 0474); if missing, 1 applies. Never read raw — `optikGeneration()` from
       * `@morfira/builder-shared`, in the frontend `useOptikGeneration()`.
       */
      generation?: number;
      /**
       * Style of the app (ADR 0488): `sachlich` (default) or `weich`; takes effect only from generation 2. Never
       * read raw — `appStil()` from `@morfira/builder-shared`.
       */
      stil?: 'sachlich' | 'weich';
    };
  };
  isActive: boolean;
  /** Opt-in: read-only anonymous access via the public router (C1). */
  isPublic?: boolean;
  /** The assistant asks before every action in this app (ADR 0615). */
  assistantAlwaysConfirm?: boolean;
  /** Database schema of the app (ADR 0210) — fixed on creation, renamable via ADR 0269. */
  dbSchema?: string;
  /**
   * Only on a **built-in part of Morfira** (ADR 0450): its fixed key (`core-verwaltung`,
   * `wissen` — the list `BESTANDTEILE` in `@morfira/zod-schemas`). A built-in part cannot be
   * deleted, switched off, renamed or rebuilt; if the field is missing, it is an operator's app.
   */
  systemKey?: string;
  createdAt: string;
}

/**
 * State of a built-in part of Morfira for the administration (`GET /api/admin/bestandteile`, ADR 0452):
 * which app carries it and how the last reconciliation with the version went (ADR 0451). Where the
 * pages of the Core administration get their app from — not from `/api/apps`.
 */
export interface BestandteilStand {
  schluessel: string;
  /** `null`: no app carries the marker (reconciliation switched off, failed or still running). */
  app: { id: number; slug: string; name: string; isActive: boolean } | null;
  /** `null`: no reconciliation yet on this instance. */
  abgleich: {
    angewandtAm: string | null;
    letzterFehler: string | null;
    geprueftAm: string;
  } | null;
}

export interface AppNavPage {
  id: number;
  slug: string;
  parentId: number | null;
  meta: PageMeta;
  sortOrder: number;
}

/**
 * `GET /api/apps/:appId/nav`: the menu pages that the user may see, and the page with which the
 * app opens for them (ADR 0330) — `null` if none is set or visible (then the first).
 */
export interface AppNavResponse {
  data: AppNavPage[];
  startPage?: string | null;
  /** May the user manage roles and page permissions of this app (ADR 0333)? */
  verwalten?: boolean;
  /** The role as which the browser is currently viewing the app (ADR 0334) — otherwise `null`. */
  ansicht?: string | null;
}

/**
 * Per-element resolve transparency (Phase 13). Only returned for admins with `?debug=1`;
 * exposes the resolved SQL `text`, bound `$n` `values`, duration and any error so app builders
 * can see exactly what ran. Never sent to non-admins.
 */
export interface ElementDebug {
  elementId: number;
  elementType: string;
  text: string;
  values: unknown[];
  durationMs: number;
  rowCount?: number;
  error?: string;
  /**
   * The kind of error — the same distinction as `DataSourceError.kind` (ADR 0112).
   *
   * It travels along because the debug path catches the error itself: without it the caller would have to
   * guess from the text whether the other side rejected or did not answer in time — and that is exactly
   * why in inspection mode no error stood on the element anymore (B1).
   */
  errorKind?: 'timeout' | 'failed';
  /**
   * The result is cut off at the limit (ADR 0078). So far it stood only in the
   * server type and traveled along via spread without a reader knowing it (B5).
   */
  truncated?: boolean;
  /**
   * The rows come from the cache (ADR 0116/0141). Inspection mode no longer bypasses the
   * cache — it shows it: a picture that hides the cache is not what
   * the user saw.
   */
  cacheHit?: boolean;
}

/**
 * A data source has failed (ADR 0112).
 *
 * Until then page load and `/resolve` swallowed every error into an empty list plus a
 * line in the server log — the user saw "no data" and had no way to
 * find out that something went wrong. The **kind** travels as a key, not as text: the interface
 * translates it (rule 14), and the plain text of the other side goes only to admins.
 */
export interface DataSourceError {
  kind: 'timeout' | 'failed';
  /** Plain text of the other side — filled **only for admins**. */
  detail?: string;
  /**
   * The parts of a step error (operation as source, ADR 0443) — **only for admins**: the
   * interface builds the translated sentence from them (`stepFail.<art>`) instead of the English
   * server text with "connector_call …"; `detail` stays the fallback.
   */
  schritt?: DataSourceErrorSchritt;
}

/** Like `SchrittFehlerInfo` in the backend (ADR 0440). */
export interface DataSourceErrorSchritt {
  art: string;
  teile: Record<string, string | number>;
  gegenstelle?: string;
}

/**
 * What the interface shows above an element: a source error from the server (ADR 0112) or the
 * browser's reload brake (`reloadLoop`, ADR 0388). Separate from `DataSourceError`, because the
 * server does not know the brake and should never report it.
 */
export interface ElementSourceNotice {
  kind: DataSourceError['kind'] | 'reloadLoop';
  detail?: string;
  schritt?: DataSourceErrorSchritt;
}

export interface ApiPageResponse {
  page: {
    id: number;
    slug: string;
    meta: PageMeta;
  };
  elements: PageElement[];
  layout: PageLayout;
  breakpointLayouts?: {
    tablet?: PageLayout;
    mobile?: PageLayout;
  };
  contextSnapshot: ContextTree;
  initialData: Record<number, unknown[]>;
  /**
   * The active UI rules of the page, reduced to what `UiRulesEngine` reads (ADR 0178). They
   * travel along with the page load so that they take effect for **every** viewer — also anonymously on a
   * public page. Convenience, not a security boundary: whatever must be forbidden is blocked by
   * the server. Optional only so that older test dummies stay valid; the server always delivers them.
   */
  uiRules?: UiRule[];
  /**
   * Elements whose data source was deliberately skipped on load (deferrable source type,
   * ADR 0097) — they have no `initialData` entry; the viewer resolves them right after the
   * first paint via `/resolve` and shows a skeleton in the grid cell until then.
   */
  deferredElementIds?: number[];
  /**
   * Personal layout per element for the logged-in user (ADR 0075). Comes with the
   * page load instead of from a query of its own: the table needs it on the **first** render,
   * and a reload would make it appear first in the default view and then jump.
   */
  layouts?: Record<number, Record<string, unknown>>;
  /**
   * Elements whose data source has failed (ADR 0112) — they have no `initialData` entry.
   * The interface shows an error state in place of the element instead of an empty list.
   */
  elementErrors?: Record<number, DataSourceError>;
  /**
   * Elements whose source was cut off at its default limit — per element id the limit
   * (ADR 0078/0307). The element's frame shows a hint for it; without it a capped
   * list looked like a complete one.
   */
  truncated?: Record<number, number>;
  /**
   * Elements whose source was **not queried** because a value is missing (a token of the address,
   * a required parameter of an operation, ADR 0443). The empty state then says "waiting for a
   * value" instead of "was queried and returned nothing" (acceptance).
   */
  waiting?: Record<number, true>;
  debug?: ElementDebug[];
}

// ── Admin API Types ──────────────────────────────────────────────────────────

export interface AdminPage {
  id: number;
  app_id: number;
  slug: string;
  parent_id: number | null;
  meta: PageMeta;
  is_active: boolean;
  sort_order: number;
  /** Concurrency token (collaboration option 1) — the editor sends it on save as baseUpdatedAt. */
  updated_at?: string;
}

export interface AdminPageResponse {
  page: AdminPage;
  elements: PageElement[];
  layout: PageLayout;
  breakpointLayouts?: {
    tablet?: PageLayout;
    mobile?: PageLayout;
  };
}

export interface ApiError {
  code: string;
  /** English and stable — for agents, MCP clients, logs and tests (ADR 0591). */
  message: string;
  /**
   * The same message as a translation key of the frontend (`serverErrors.…`) with its values — the UI
   * shows `t(messageKey, messageParams)` in the person's language (ADR 0591). Optional: without a key
   * the UI shows the catalog text of `code`.
   */
  messageKey?: string;
  messageParams?: Record<string, string | number>;
  details?: unknown;
  /** Correlation id of the failed request — quote it to support (ADR 0061). */
  requestId?: string;
}

export interface ApiSuccess<T> {
  data: T;
}
