/**
 * Put a path from an API description onto the **base address of a connector** (ADR 0444,
 * acceptance A-M5, second round N5). The path applies against the server of the description; the
 * connector's base often already carries part of it — at the start (Keycloak: base `…/admin/realms/abn`,
 * path `/admin/realms/{realm}/users`) or behind a prefix of an upstream server (base
 * `…/jira/rest/api/3`, path `/rest/api/3/project/search`). What is removed is the **longest** piece
 * with which the base ends and the path begins; a placeholder in it becomes fixed through the base
 * and drops out as a parameter. If there are several possible pieces, or base and path begin the
 * same and then diverge, it is not unambiguous — then the path stays and `passtNicht` is set.
 *
 * One place for the suggestion (server) and the test path of the form (interface).
 */

export interface PfadAnBasis {
  /** The path relative to the base (with a leading `/`). */
  pfad: string;
  /** Path placeholders whose value the base already carries — they drop out as parameters. */
  fest: string[];
  /** Not unambiguous — the path stayed unchanged; a human has to check. */
  passtNicht?: { basis: string; pfad: string };
}

function pfadVon(adresse: string): string | null {
  // Without `URL` (the package also runs without DOM/Node types): drop scheme and host, drop query and fragment.
  if (/\s/.test(adresse.trim())) return null;
  const ohneUrsprung = adresse.trim().replace(/^[a-z][a-z0-9+.-]*:\/\/[^/?#]*/i, '');
  return ohneUrsprung.split(/[?#]/)[0]!.replace(/\/+$/, '');
}

const PLATZ_RE = /^\{([^}]+)\}$/;

export function pfadAnBasis(
  pfad: string,
  serverUrl: string | undefined,
  basisUrl: string | undefined
): PfadAnBasis {
  const unveraendert = { pfad, fest: [] as string[] };
  if (!basisUrl || basisUrl.includes('${')) return unveraendert;
  const basis = pfadVon(basisUrl);
  if (basis === null) return unveraendert;
  const server = serverUrl ? (pfadVon(serverUrl) ?? '') : '';
  const absolut = `${server}${pfad}`.split('/').filter(Boolean);
  const b = basis.split('/').filter(Boolean);
  // The base is the root: the whole path including the server part.
  if (b.length === 0) return { pfad: `/${absolut.join('/')}`, fest: [] };

  /** Does the base end with the first `k` segments of the path? Placeholders match anything. */
  // At least one segment must match literally — a piece made only of placeholders (`/{tenant}` against
  // the end `/api`) is not an overlap but chance.
  const ueberlappung = (k: number): string[] | null => {
    const fest: string[] = [];
    let woertlich = 0;
    for (let j = 0; j < k; j++) {
      const seg = absolut[j]!;
      const platz = PLATZ_RE.exec(seg);
      if (seg === b[b.length - k + j]) {
        woertlich++;
        continue;
      }
      if (platz?.[1]) {
        fest.push(platz[1]);
        continue;
      }
      return null;
    }
    return woertlich > 0 ? fest : null;
  };
  const kandidaten: Array<{ k: number; fest: string[] }> = [];
  for (let k = Math.min(b.length, absolut.length); k >= 1; k--) {
    const fest = ueberlappung(k);
    if (fest) kandidaten.push({ k, fest });
  }
  const passtNicht = { basis: `/${b.join('/')}`, pfad: `/${absolut.join('/')}` };
  // How far do base and path begin the same (placeholders match)? If they diverge after that, a
  // piece at the end of the base is chance (`…/admin/realms/abn/admin` against `/admin/realms/{realm}/…`).
  let anfang = 0;
  while (
    anfang < b.length &&
    anfang < absolut.length &&
    (absolut[anfang] === b[anfang] || PLATZ_RE.test(absolut[anfang]!))
  )
    anfang++;
  const erster = kandidaten[0];
  // The base has a path, but no piece matches unambiguously (acceptance M-b of the final round): gap —
  // even without a common start (`https://x/issue`, `…/realms/abn`); before that the path silently counted
  // as relative to the base.
  if (!erster) return { ...unveraendert, passtNicht };
  // More than one possible piece (`/a/a` and `/a/a/x`) or an equal start that does not cover the whole
  // base: not unambiguous.
  if (kandidaten.length > 1) return { ...unveraendert, passtNicht };
  if (anfang > 0 && erster.k !== b.length) return { ...unveraendert, passtNicht };
  return { pfad: `/${absolut.slice(erster.k).join('/')}`, fest: erster.fest };
}
