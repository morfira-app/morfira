import { readdirSync, readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';

/**
 * No shipped bundle needs the global SSRF opt-out.
 *
 * `HTTP_STEP_ALLOW_PRIVATE=true` opens **every** `http_request` of every app to every internal target —
 * an off switch for a protective feature, set because of a handful of steps. The fine-grained
 * alternative has existed since ADR 0039: `allowPrivateHosts` on the connector releases exactly the host that
 * an admin entered. But it applies **only to calls through a connector** — a step
 * with its own address bypasses the connector and thus lands in the global switch.
 *
 * Hence this check over **all** bundles instead of only the console: the console's 90 write steps
 * were converted with PR #288, whereupon `bootstrap.sh`/`install.sh` no longer set the switch.
 * If a step with a fixed address came back into any bundle, it would be needed out of the box
 * again — and unnoticed: the step fails **silently**, the button only reports
 * “Aktion fehlgeschlagen” (action failed).
 *
 * What is checked is the address form, not the host: a step with `http(s)://` carries its target itself,
 * a path (`/v1/…`) gets it from the connector. The per-bundle guard (`core-console-bundle.test.ts`)
 * additionally checks whether the connector matches the remote system's sign-in.
 */

const bundlesDir = fileURLToPath(new URL('../../../../bundles/', import.meta.url));
// A folder with `_` at the start is not a delivery (that is how the archive `_archiv` lay there until 2026-12).
const bundles = readdirSync(bundlesDir, { withFileTypes: true })
  .filter((d) => d.isDirectory() && !d.name.startsWith('_'))
  .map((d) => `${bundlesDir}${d.name}/${d.name}.json`)
  .filter((f) => existsSync(f));

type Schritt = Record<string, unknown>;
type Aktion = { name: string; config?: { nodes?: Schritt[]; steps?: Schritt[] } };

/** Both graph forms (`nodes` of the flow editors, `steps` of the older bundles) and the fragments. */
function httpSchritte(bundle: Record<string, unknown>): { herkunft: string; step: Schritt }[] {
  const ausAktion = (herkunft: string, a: Aktion) =>
    (a.config?.nodes ?? a.config?.steps ?? [])
      .filter((s) => s?.['type'] === 'http_request')
      .map((step) => ({ herkunft, step }));

  const aktionen = (bundle['actions'] as Aktion[] | undefined) ?? [];
  const fragmente =
    (bundle['fragments'] as { name: string; config?: { actions?: Aktion[] } }[] | undefined) ?? [];
  return [
    ...aktionen.flatMap((a) => ausAktion(a.name, a)),
    ...fragmente.flatMap((f) =>
      (f.config?.actions ?? []).flatMap((a) => ausAktion(`${f.name}/${a.name}`, a))
    ),
  ];
}

describe('Ausgelieferte Bündel kommen ohne den globalen SSRF-Opt-out aus', () => {
  it('findet die Bündel überhaupt', () => {
    expect(bundles.length).toBeGreaterThanOrEqual(2);
  });

  it.each(bundles.map((f) => [f.slice(bundlesDir.length), f]))(
    '%s ruft HTTP ausschließlich über einen Connector',
    (_name, file) => {
      const bundle = JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>;
      const schritte = httpSchritte(bundle);

      const frei = schritte
        .filter(({ step }) => {
          const url = String(step['url'] ?? '');
          return /^https?:\/\//i.test(url) && !step['_httpConnectorName'];
        })
        .map(({ herkunft, step }) => `${herkunft}: ${String(step['url'])}`);

      expect(frei, 'Schritte mit eigener Adresse — bräuchten den globalen Schalter').toEqual([]);
    }
  );

  it('prüft dabei tatsächlich Schritte (Gegenprobe gegen einen leeren Durchlauf)', () => {
    // An assertion without an anchor always passes: if the collector found nothing — because a bundle
    // stores its steps differently in the future —, the guard would be silently green.
    const gesamt = bundles.reduce(
      (n, f) => n + httpSchritte(JSON.parse(readFileSync(f, 'utf8'))).length,
      0
    );
    expect(gesamt).toBeGreaterThanOrEqual(100);
  });
});
