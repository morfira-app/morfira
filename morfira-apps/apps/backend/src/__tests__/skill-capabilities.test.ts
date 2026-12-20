import { describe, it, expect } from 'vitest';
import { parseCapability, capabilityMatches } from '@morfira/zod-schemas';
import {
  requiredCapabilitiesForStep,
  manifestUsedCapabilities,
  assertCapabilitiesDeclared,
  assertCapabilitiesHeld,
  assertStepWithinGrants,
  heldCapabilities,
} from '../services/skills/capabilities.js';
import type { ParsedSkill } from '../services/skills/manifest.js';

function macroSkill(requires: string[], body: unknown[]): ParsedSkill {
  return {
    manifest: {
      meta: { key: 'k', version: '1.0.0', name: 'K' },
      provides: [{ seam: 'action-step-macro', content: { typeKey: 't', label: 'T', body } }],
      requires,
      assets: [],
    },
    provides: [{ seam: 'action-step-macro', content: { typeKey: 't', label: 'T', body } }],
  };
}

describe('capability vocabulary (AL3)', () => {
  it('parses the known domain:action[:scope] shapes and rejects unknown ones', () => {
    expect(parseCapability('data:write:customers')).toEqual({
      domain: 'data',
      action: 'write',
      scope: 'customers',
    });
    expect(parseCapability('net:email')).toEqual({ domain: 'net', action: 'email' });
    expect(parseCapability('net:email:x')).toBeNull(); // unscoped shape with a scope
    expect(parseCapability('data:write')).toBeNull(); // scoped shape without a scope
    expect(parseCapability('frobnicate:all')).toBeNull(); // unknown domain:action
  });

  it('matches grants to required (exact, scope-wildcard, universal *)', () => {
    expect(capabilityMatches('data:write:customers', 'data:write:customers')).toBe(true);
    expect(capabilityMatches('data:write:*', 'data:write:customers')).toBe(true);
    expect(capabilityMatches('net:http:*', 'net:http:api.example.com')).toBe(true);
    expect(capabilityMatches('*', 'data:write:anything')).toBe(true);
    expect(capabilityMatches('data:write:orders', 'data:write:customers')).toBe(false);
    expect(capabilityMatches('data:read:customers', 'data:write:customers')).toBe(false);
  });
});

describe('required capabilities per step (AL3)', () => {
  it('maps guarded steps and ignores unguarded ones', () => {
    expect(requiredCapabilitiesForStep({ type: 'upsert_record', collection: 'customers' })).toEqual(
      ['data:write:customers']
    );
    expect(requiredCapabilitiesForStep({ type: 'query_records', collection: 'customers' })).toEqual(
      ['data:read:customers']
    );
    expect(requiredCapabilitiesForStep({ type: 'send_email' })).toEqual(['net:email']);
    expect(
      requiredCapabilitiesForStep({ type: 'http_request', url: 'https://api.example.com/x' })
    ).toEqual(['net:http:api.example.com']);
    // tokenized host cannot be determined statically → broadest requirement
    expect(requiredCapabilitiesForStep({ type: 'http_request', url: '${vars.url}' })).toEqual([
      'net:http:*',
    ]);
    expect(requiredCapabilitiesForStep({ type: 'set_variable', key: 'x', value: '1' })).toEqual([]);
    expect(requiredCapabilitiesForStep({ type: 'wasm_transform', fn: 'x' })).toEqual([
      'compute:wasm',
    ]); // AL5
  });
});

describe('transform-fn provide requires compute:wasm (AL5)', () => {
  it('a skill providing a WASM transform must declare compute:wasm', () => {
    const parsed: ParsedSkill = {
      manifest: {
        meta: { key: 'k', version: '1.0.0', name: 'K' },
        provides: [{ seam: 'transform-fn', content: { fnKey: 't', wasm: 'AA==' } }],
        requires: ['seam:register:transform-fn'], // missing compute:wasm
        assets: [],
      },
      provides: [{ seam: 'transform-fn', content: { fnKey: 't', wasm: 'AA==' } }],
    };
    expect(manifestUsedCapabilities(parsed)).toContain('compute:wasm');
    expect(() => assertCapabilitiesDeclared(parsed)).toThrow(/undeclared.*compute:wasm/);
  });
});

describe('remote-step provide requires net:plugin:<host> (AL6)', () => {
  it('derives the plugin host capability from the serviceUrl and enforces its declaration', () => {
    const provide = {
      seam: 'remote-step',
      content: { stepKey: 's', serviceUrl: 'https://api.example.com/run' },
    };
    const parsed: ParsedSkill = {
      manifest: {
        meta: { key: 'k', version: '1.0.0', name: 'K' },
        provides: [provide],
        requires: ['seam:register:remote-step'], // missing net:plugin:api.example.com
        assets: [],
      },
      provides: [provide],
    };
    expect(manifestUsedCapabilities(parsed)).toContain('net:plugin:api.example.com');
    expect(() => assertCapabilitiesDeclared(parsed)).toThrow(/undeclared.*net:plugin/);
  });
});

describe('build-time-plugin provide requires compute:native (AL7)', () => {
  it('a skill referencing a build-time plugin must declare compute:native', () => {
    const provide = { seam: 'build-time-plugin', content: { pluginKey: 'tsv-import', provides: [] } };
    const parsed: ParsedSkill = {
      manifest: {
        meta: { key: 'k', version: '1.0.0', name: 'K' },
        provides: [provide],
        requires: ['seam:register:build-time-plugin'], // missing compute:native
        assets: [],
      },
      provides: [provide],
    };
    expect(manifestUsedCapabilities(parsed)).toContain('compute:native');
    expect(() => assertCapabilitiesDeclared(parsed)).toThrow(/undeclared.*compute:native/);
  });
});

describe('manifest capability consistency (AL3)', () => {
  it('collects used capabilities (seam:register + body step caps)', () => {
    const parsed = macroSkill(
      ['seam:register:action-step-macro', 'data:write:customers'],
      [{ type: 'upsert_record', collection: 'customers', data: {} }]
    );
    expect(manifestUsedCapabilities(parsed).sort()).toEqual([
      'data:write:customers',
      'seam:register:action-step-macro',
    ]);
  });

  it('rejects a manifest that uses an undeclared capability (no hidden capability)', () => {
    const parsed = macroSkill(
      ['seam:register:action-step-macro'],
      [{ type: 'upsert_record', collection: 'customers', data: {} }]
    );
    expect(() => assertCapabilitiesDeclared(parsed)).toThrow(/undeclared/);
  });

  it('accepts a fully-declared manifest', () => {
    const parsed = macroSkill(
      ['seam:register:action-step-macro', 'data:write:customers'],
      [{ type: 'upsert_record', collection: 'customers', data: {} }]
    );
    expect(() => assertCapabilitiesDeclared(parsed)).not.toThrow();
  });
});

describe('privilege escalation guard (AL3)', () => {
  it('an admin holds everything; a bounded installer is rejected for missing capabilities', () => {
    expect(heldCapabilities({ isAdmin: true })).toEqual(['*']);
    expect(() => assertCapabilitiesHeld(['data:write:x'], ['*'])).not.toThrow();
    // a (hypothetical) scoped installer that lacks the write grant cannot confer it
    expect(() => assertCapabilitiesHeld(['data:write:x'], ['net:email'])).toThrow(/not allowed/);
  });
});

describe('runtime step enforcement (AL3)', () => {
  it('throws for a step that needs a capability not in the grants', () => {
    const grants = new Set(['seam:register:action-step-macro']);
    expect(() =>
      assertStepWithinGrants({ type: 'upsert_record', collection: 'customers' }, grants)
    ).toThrow(/lacks capability/);
  });
  it('passes for a granted step', () => {
    const grants = new Set(['data:write:customers']);
    expect(() =>
      assertStepWithinGrants({ type: 'upsert_record', collection: 'customers' }, grants)
    ).not.toThrow();
  });
});
