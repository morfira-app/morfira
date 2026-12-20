import { config } from '../../config.js';

/**
 * Update visibility in the product (ADR 0048): version check against a
 * release feed (GitHub releases form) + changelog excerpt for the operations panel. The **execution**
 * of an update deliberately remains a command (`scripts/upgrade.sh` — with auto-rollback); here the
 * operator learns about it in the product instead of by word of mouth. As long as the repo is private, the default feed
 * is not reachable — that degrades honestly to `feedError` instead of a 500.
 *
 * **Can be switched off** with `UPDATE_FEED_URL=off` (release review 2026-12, B9): until then an
 * empty value fell back to the default, and an instance without outbound network could not get rid of
 * the fetch. When switched off, no request goes out, and the reply says `disabled` instead of an error.
 */

export interface UpdateCheckResult {
  current: string;
  latest: string | null;
  updateAvailable: boolean;
  notes: string | null;
  publishedAt: string | null;
  url: string | null;
  /** Why the feed gave no answer — English, for log and API (ADR 0591); `null` when it answered. */
  feedError: string | null;
  /**
   * The same, as raw parts for a sentence in the person's language (operations check, ADR 0591 AP4c):
   * the HTTP status the feed answered with, or the error text when it was not reachable.
   */
  feedFehler?: { status: number } | { meldung: string };
  /** `UPDATE_FEED_URL=off`: nobody asked — neither “up to date” nor “disturbed”. */
  disabled: boolean;
}

/** This value of `UPDATE_FEED_URL` switches the fetch off (the same rule in the core). */
export const FEED_AUS = 'off';

export function feedAbgeschaltet(url: string): boolean {
  return url.trim().toLowerCase() === FEED_AUS;
}

const FEED_TIMEOUT_MS = 5_000;
const NOTES_MAX_CHARS = 4_000;

/** Extract the version core: drop the leading `v`, only `x.y.z…` number groups. Null = not semver. */
export function parseVersion(raw: string): number[] | null {
  const match = raw.trim().replace(/^v/i, '');
  if (!/^\d+(\.\d+)*($|[-+])/.test(match)) return null;
  const core = match.split(/[-+]/)[0] ?? '';
  return core.split('.').map((part) => parseInt(part, 10));
}

/**
 * Is `latest` newer than `current`? Pure + tolerant: if a side is not semver (dev build,
 * git SHA from `git describe --always`), “update!” is never claimed falsely.
 */
export function isNewerVersion(current: string, latest: string): boolean {
  const cur = parseVersion(current);
  const next = parseVersion(latest);
  if (cur === null || next === null) return false;
  const len = Math.max(cur.length, next.length);
  for (let i = 0; i < len; i++) {
    const a = cur[i] ?? 0;
    const b = next[i] ?? 0;
    if (b > a) return true;
    if (b < a) return false;
  }
  return false;
}

/** Read the GitHub release form (`tag_name`/`body`/`published_at`/`html_url`) tolerantly. */
export function parseReleaseFeed(payload: unknown): {
  latest: string | null;
  notes: string | null;
  publishedAt: string | null;
  url: string | null;
} {
  if (typeof payload !== 'object' || payload === null) {
    return { latest: null, notes: null, publishedAt: null, url: null };
  }
  const obj = payload as Record<string, unknown>;
  const latest = typeof obj['tag_name'] === 'string' ? obj['tag_name'] : null;
  const body = typeof obj['body'] === 'string' ? obj['body'] : null;
  return {
    latest,
    notes: body === null ? null : body.slice(0, NOTES_MAX_CHARS),
    publishedAt: typeof obj['published_at'] === 'string' ? obj['published_at'] : null,
    url: typeof obj['html_url'] === 'string' ? obj['html_url'] : null,
  };
}

export async function checkForUpdate(): Promise<UpdateCheckResult> {
  const current = config.suiteVersion;
  const base: UpdateCheckResult = {
    current,
    latest: null,
    updateAvailable: false,
    notes: null,
    publishedAt: null,
    url: null,
    feedError: null,
    disabled: false,
  };
  if (feedAbgeschaltet(config.updateFeedUrl)) return { ...base, disabled: true };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), FEED_TIMEOUT_MS);
  try {
    const res = await fetch(config.updateFeedUrl, {
      signal: controller.signal,
      headers: { accept: 'application/vnd.github+json' },
    });
    if (!res.ok) {
      return {
        ...base,
        feedError: `Feed answered with HTTP ${res.status}`,
        feedFehler: { status: res.status },
      };
    }
    const feed = parseReleaseFeed(await res.json());
    return {
      ...base,
      ...feed,
      updateAvailable: feed.latest !== null && isNewerVersion(current, feed.latest),
    };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return {
      ...base,
      feedError: `Feed not reachable: ${message}`,
      feedFehler: { meldung: message },
    };
  } finally {
    clearTimeout(timer);
  }
}
