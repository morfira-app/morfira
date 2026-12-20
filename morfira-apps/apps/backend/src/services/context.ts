import type { ContextTree } from '@morfira/types';
import { instanceDefaultLocale } from './locale.js';

interface SystemContextOptions {
  appId: number;
  appName?: string;
  username: string;
  isAdmin?: boolean;
  locale?: string;
}

/**
 * Builds a `ContextTree` for server-initiated execution that has no Express request — e.g. a
 * workflow run triggered by an event or cron. Mirrors `buildContextTree` (middleware/auth) but
 * without `req`. `vars` is left for the engine to populate during the run.
 */
export function buildSystemContextTree(opts: SystemContextOptions): ContextTree {
  const now = new Date();
  return {
    sys: {
      LOCALE: opts.locale ?? instanceDefaultLocale(),
      CURRENT_DATE: now.toISOString().slice(0, 10),
      CURRENT_TIME: now.toTimeString().slice(0, 8),
      CURRENT_DATETIME: now.toISOString(),
      CURRENT_YEAR: String(now.getFullYear()),
      CURRENT_MONTH: String(now.getMonth() + 1).padStart(2, '0'),
      CURRENT_DAY: String(now.getDate()).padStart(2, '0'),
      CURRENT_TIMESTAMP: now.getTime(),
      TODAY: now.toISOString().slice(0, 10),
      NOW: now.toISOString(),
      USER: opts.username,
    },
    user: {
      USERNAME: opts.username,
      DISPLAY_NAME: opts.username,
      USER_ID: 0,
      DOMAIN: 'system',
      ROLES: [],
      IS_ADMIN: opts.isAdmin ?? false,
      IS_SUPERADMIN: false,
    },
    app: { APP_ID: opts.appId, APP_NAME: opts.appName ?? '' },
    page: { PAGE_ID: 0, PAGE_NAME: '', PAGE_SLUG: '', elements: {} },
    params: {},
    flow: {},
  };
}
