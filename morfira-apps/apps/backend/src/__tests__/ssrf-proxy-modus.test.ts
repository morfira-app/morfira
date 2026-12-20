import { describe, it, expect, afterEach } from 'vitest';

import {
  assertPublicHttpUrl,
  setOutboundProxyActiveForTests,
} from '../services/actions/url-guard.js';

/**
 * Guard for ADR 0516 (F3): the SSRF protection behind a mandatory proxy.
 *
 * Where only the proxy resolves public names, every request failed on “cannot resolve host”
 * (spike V5). With a proxy an **unresolvable** name goes through it; everything that can be
 * decided stays decided: private literals, `localhost`, foreign schemes.
 */

afterEach(() => setOutboundProxyActiveForTests(false));

// `.invalid` is never resolvable per RFC 2606.
const UNAUFLOESBAR = 'https://leitstand.systemhaus.invalid/eingang';

describe('SSRF guard behind a proxy', () => {
  it('without a proxy an unresolvable name stays an error', async () => {
    setOutboundProxyActiveForTests(false);
    await expect(assertPublicHttpUrl(UNAUFLOESBAR)).rejects.toThrow(/cannot resolve host/);
  });

  it('with a proxy an unresolvable name goes through the proxy', async () => {
    setOutboundProxyActiveForTests(true);
    await expect(assertPublicHttpUrl(UNAUFLOESBAR)).resolves.toBeUndefined();
  });

  it('with a proxy private literals, localhost and other schemes stay blocked', async () => {
    setOutboundProxyActiveForTests(true);
    for (const url of [
      'http://10.0.0.5/',
      'http://169.254.169.254/latest',
      'http://localhost:3001/',
      'http://[::1]/',
    ]) {
      await expect(assertPublicHttpUrl(url), url).rejects.toThrow(/not allowed/);
    }
    await expect(assertPublicHttpUrl('file:///etc/passwd')).rejects.toThrow(/only http/);
  });
});
