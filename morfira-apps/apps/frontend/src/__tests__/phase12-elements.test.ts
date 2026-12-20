// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { thresholdColor } from '../features/elements/thresholds.js';
import { resolveStatus } from '../features/elements/status/StatusElement.js';
import { buildSandbox, isEmbedAllowed } from '../features/elements/iframe/IframeElement.js';

describe('thresholdColor', () => {
  const thresholds = [
    { value: 0, color: 'red' },
    { value: 50, color: 'amber' },
    { value: 90, color: 'green' },
  ];

  it('picks the highest reached threshold (descending)', () => {
    expect(thresholdColor(95, thresholds)).toBe('green');
    expect(thresholdColor(60, thresholds)).toBe('amber');
    expect(thresholdColor(10, thresholds)).toBe('red');
  });

  it('returns the fallback when no thresholds are given', () => {
    expect(thresholdColor(5, undefined, '#000')).toBe('#000');
  });
});

describe('resolveStatus', () => {
  const mappings = [
    { value: 'ok', label: 'Alles gut', color: 'green' },
    { value: 'err', color: 'red' },
  ];
  const fallback = { color: 'gray', label: 'unknown' };

  it('maps a known value to its label + color', () => {
    expect(resolveStatus('ok', mappings, fallback)).toEqual({ color: 'green', label: 'Alles gut' });
  });

  it('uses the raw value as label when none is set', () => {
    expect(resolveStatus('err', mappings, fallback)).toEqual({ color: 'red', label: 'err' });
  });

  it('falls back for unknown values', () => {
    expect(resolveStatus('nope', mappings, fallback)).toEqual(fallback);
  });
});

describe('isEmbedAllowed', () => {
  it('allows any http(s) URL when no allowlist is set', () => {
    expect(isEmbedAllowed('https://example.com/x', undefined)).toBe(true);
    expect(isEmbedAllowed('https://anything.io', [])).toBe(true);
  });

  it('enforces the allowlist by host and subdomain', () => {
    expect(isEmbedAllowed('https://grafana.corp.com/d/1', ['corp.com'])).toBe(true);
    expect(isEmbedAllowed('https://corp.com', ['corp.com'])).toBe(true);
    expect(isEmbedAllowed('https://evil.com', ['corp.com'])).toBe(false);
    // suffix must be on a dot boundary — "notcorp.com" must not match "corp.com"
    expect(isEmbedAllowed('https://notcorp.com', ['corp.com'])).toBe(false);
  });

  it('rejects non-http(s) and malformed URLs', () => {
    expect(isEmbedAllowed('javascript:alert(1)', undefined)).toBe(false);
    expect(isEmbedAllowed('data:text/html,x', undefined)).toBe(false);
    expect(isEmbedAllowed('not a url', undefined)).toBe(false);
  });
});

describe('buildSandbox', () => {
  it('maps the config flags to sandbox tokens', () => {
    expect(buildSandbox({})).toBe('');
    expect(buildSandbox({ allowScripts: true, allowForms: true, allowPopups: true })).toBe(
      'allow-scripts allow-forms allow-popups'
    );
    expect(buildSandbox({ allowSameOrigin: true })).toBe('allow-same-origin');
  });

  it('hard-blocks allow-scripts + allow-same-origin (sandbox escape)', () => {
    expect(buildSandbox({ allowScripts: true, allowSameOrigin: true })).toBe('allow-scripts');
  });
});
