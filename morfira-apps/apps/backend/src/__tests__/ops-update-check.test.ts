import { describe, it, expect } from 'vitest';

import {
  parseVersion,
  isNewerVersion,
  parseReleaseFeed,
} from '../services/ops/update-check.js';

describe('parseVersion (pure)', () => {
  it('parses semver with and without v-prefix', () => {
    expect(parseVersion('v1.2.3')).toEqual([1, 2, 3]);
    expect(parseVersion('2.0')).toEqual([2, 0]);
    expect(parseVersion('1.2.3-rc.1')).toEqual([1, 2, 3]);
  });

  it('returns null for non-semver values (dev builds, git SHAs)', () => {
    expect(parseVersion('dev')).toBeNull();
    expect(parseVersion('3983173')).toEqual([3983173]); // a plain number stays comparable
    expect(parseVersion('g3983173')).toBeNull();
    expect(parseVersion('unbekannt')).toBeNull();
  });
});

describe('isNewerVersion (pure)', () => {
  it('detects newer releases across segment lengths', () => {
    expect(isNewerVersion('1.0.0', 'v1.0.1')).toBe(true);
    expect(isNewerVersion('v1.9.0', '1.10.0')).toBe(true);
    expect(isNewerVersion('1.2', '1.2.1')).toBe(true);
  });

  it('never claims an update for equal/older/non-semver versions', () => {
    expect(isNewerVersion('1.2.3', '1.2.3')).toBe(false);
    expect(isNewerVersion('2.0.0', '1.9.9')).toBe(false);
    expect(isNewerVersion('dev', 'v1.0.0')).toBe(false); // dev build: never alert falsely
    expect(isNewerVersion('1.0.0', 'main')).toBe(false);
  });
});

describe('parseReleaseFeed (pure)', () => {
  it('reads the GitHub release shape tolerantly', () => {
    const feed = parseReleaseFeed({
      tag_name: 'v1.1.0',
      body: '## Neu\n- Betriebs-Panel',
      published_at: '2026-07-02T00:00:00Z',
      html_url: 'https://example.test/releases/v1.1.0',
    });
    expect(feed.latest).toBe('v1.1.0');
    expect(feed.notes).toContain('Betriebs-Panel');
    expect(feed.url).toContain('releases');
  });

  it('degrades to nulls on malformed payloads', () => {
    expect(parseReleaseFeed(null).latest).toBeNull();
    expect(parseReleaseFeed('nope').latest).toBeNull();
    expect(parseReleaseFeed({ tag_name: 42 }).latest).toBeNull();
  });

  it('caps release notes length', () => {
    const feed = parseReleaseFeed({ tag_name: 'v1', body: 'x'.repeat(10_000) });
    expect(feed.notes!.length).toBeLessThanOrEqual(4_000);
  });
});
