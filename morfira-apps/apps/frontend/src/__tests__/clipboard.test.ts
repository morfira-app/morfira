import { describe, it, expect, afterEach, vi } from 'vitest';

import { copyToClipboard } from '../lib/clipboard.js';

/**
 * `navigator.clipboard` exists only in a secure context. On the LAN (HTTP over an IP) every
 * copy button was therefore ineffective — two call sites threw into a `try/catch`, two ran silently
 * into nothing thanks to `?.`. Both looked the same to the user: button pressed, nothing happens.
 *
 * The helper must therefore do two things: take the fallback **and** report honestly whether it
 * worked — otherwise the UI claims a success that never happened.
 */

const realNavigator = globalThis.navigator;

afterEach(() => {
  Object.defineProperty(globalThis, 'navigator', { value: realNavigator, configurable: true });
  vi.restoreAllMocks();
});

function withClipboard(value: unknown): void {
  Object.defineProperty(globalThis, 'navigator', {
    value: { ...realNavigator, clipboard: value },
    configurable: true,
  });
}

describe('copyToClipboard', () => {
  it('uses the standard API when available', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    withClipboard({ writeText });
    await expect(copyToClipboard('hallo')).resolves.toBe(true);
    expect(writeText).toHaveBeenCalledWith('hallo');
  });

  it('falls back to execCommand when the API is missing (the LAN case)', async () => {
    withClipboard(undefined);
    const exec = vi.fn().mockReturnValue(true);
    (document as unknown as { execCommand: unknown }).execCommand = exec;
    await expect(copyToClipboard('über HTTP')).resolves.toBe(true);
    expect(exec).toHaveBeenCalledWith('copy');
  });

  it('falls back when the API exists but rejects (denied permission)', async () => {
    withClipboard({ writeText: vi.fn().mockRejectedValue(new Error('denied')) });
    const exec = vi.fn().mockReturnValue(true);
    (document as unknown as { execCommand: unknown }).execCommand = exec;
    await expect(copyToClipboard('x')).resolves.toBe(true);
    expect(exec).toHaveBeenCalled();
  });

  it('reports failure honestly instead of claiming success', async () => {
    withClipboard(undefined);
    (document as unknown as { execCommand: unknown }).execCommand = vi.fn().mockReturnValue(false);
    await expect(copyToClipboard('x')).resolves.toBe(false);
  });

  it('leaves no stray textarea behind', async () => {
    withClipboard(undefined);
    (document as unknown as { execCommand: unknown }).execCommand = vi.fn().mockReturnValue(true);
    const before = document.querySelectorAll('textarea').length;
    await copyToClipboard('x');
    expect(document.querySelectorAll('textarea').length).toBe(before);
  });

  it('does not throw when execCommand itself throws', async () => {
    withClipboard(undefined);
    (document as unknown as { execCommand: unknown }).execCommand = vi.fn(() => {
      throw new Error('nope');
    });
    await expect(copyToClipboard('x')).resolves.toBe(false);
  });
});
