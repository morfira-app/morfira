import { describe, expect, it } from 'vitest';
import { acceptsSampling } from '../services/ai/providers/anthropic.js';

/**
 * Which Claude models still get `temperature`. The rule lists the old models, so that a
 * newly appearing model does not fail with HTTP 400 (“`temperature` is deprecated for this model”)
 * before someone adds it.
 */
describe('acceptsSampling', () => {
  it.each([
    'claude-opus-4-6',
    'claude-sonnet-4-6',
    'claude-haiku-4-5',
    'claude-sonnet-4-5-20250929',
    'claude-opus-4-1',
    'claude-opus-4-20250514',
    'claude-sonnet-4',
    'claude-3-7-sonnet-20250219',
    'claude-3-5-haiku-latest',
    'anthropic/claude-sonnet-4-6',
  ])('nimmt Sampling an: %s', (model) => {
    expect(acceptsSampling(model)).toBe(true);
  });

  it.each([
    'claude-opus-4-7',
    'claude-opus-4-8',
    'claude-opus-5',
    'claude-opus-5-5',
    'claude-sonnet-5',
    'claude-sonnet-5-5',
    'claude-haiku-5-5',
    'claude-fable-5',
    'claude-fable-5-1',
    'anthropic/claude-opus-5-5',
    'us.anthropic.claude-sonnet-5-5',
    'claude-opus-6',
    'ein-unbekanntes-modell',
  ])('lehnt Sampling ab: %s', (model) => {
    expect(acceptsSampling(model)).toBe(false);
  });
});
