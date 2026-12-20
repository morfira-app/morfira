import { istHarmlos, kopfzeilenKurz, operationKurz } from './operation-kurz.js';
import { parseSecretRef } from '../secrets/service.js';
import { authorizeUrlOf, revocationUrlOf, secretRefsOf, tokenUrlOf } from '../import-vertrauen.js';

/**
 * What a human has to know before activating a REST connector that the assistant
 * has created (ADR 0353).
 *
 * An active connector sends its sign-in to its base address on every call — with
 * secrets from the stock of the app or the instance. Consent therefore does not apply to the
 * name, but to exactly these details: address, sign-in, secrets, internal network, identity.
 * Missing secrets do not block — a connector may be switched on before its key —,
 * but they are named, otherwise the first call reports only a cryptic 401.
 */

/** This many read-only GET operations are listed individually; the rest as a number. */
const MAX_LESENDE = 30;

export interface AktivierungsZiel {
  id: number;
  name: string;
  config: unknown;
  secret_ref: string | null;
}

export interface AktivierungsBefund {
  /** For the request for consent (server text, language of the UI). */
  beschreibung: string;
  /** For the model, so it can tell the human the next step. */
  warnings: string[];
}

export function aktivierungsBefund(
  ziel: AktivierungsZiel,
  appSecretKeys: ReadonlySet<string>,
  globalSecretKeys: ReadonlySet<string>,
  /**
   * What the human confirms (ADR 0374): activating a draft or changing an
   * already active connector. When changing, the follow-up question also names the headers — only their
   * names; a value can carry a secret, and the named secrets are listed alongside anyway.
   */
  tat: 'aktivieren' | 'ändern' = 'aktivieren'
): AktivierungsBefund {
  const config = (ziel.config ?? {}) as {
    baseUrl?: unknown;
    auth?: { kind?: unknown };
    allowPrivateHosts?: unknown;
    forwardEndUser?: unknown;
    defaultHeaders?: unknown;
  };
  const teile: string[] = [];
  const warnings: string[] = [];

  const anmeldung = typeof config.auth?.kind === 'string' ? config.auth.kind : 'none';
  teile.push(`Anmeldung: ${anmeldung === 'none' ? 'keine' : anmeldung}`);
  // OAuth2 (ADR 0435): the client secret goes to the token address, not to the base address —
  // whoever confirms should see both targets.
  const tokenUrl = tokenUrlOf(ziel.config);
  if (tokenUrl !== undefined) teile.push(`Geheimnis geht an die Token-Adresse ${tokenUrl}`);
  // Connected account (ADR 0442): connecting is done by a human in the browser, never by the assistant.
  const authorizeUrl = authorizeUrlOf(ziel.config);
  if (authorizeUrl !== undefined) {
    teile.push(
      `Konto der Gegenstelle verbindet ein Admin im Browser (Verwaltung → REST-API → Verbinden) über ${authorizeUrl}`
    );
    const auth = (ziel.config as { auth?: { tokenUrl?: unknown; issuer?: unknown } }).auth;
    if (tokenUrl === undefined && typeof auth?.tokenUrl === 'string') {
      teile.push(`Token-Adresse ${auth.tokenUrl} (öffentlicher Client, kein Geheimnis)`);
    }
    const widerruf = revocationUrlOf(ziel.config);
    if (widerruf !== undefined) {
      teile.push(
        `Erneuerungstoken und Geheimnis gehen beim Trennen an die Widerrufs-Adresse ${widerruf}`
      );
    }
    if (typeof auth?.issuer === 'string') teile.push(`erwarteter Aussteller ${auth.issuer}`);
  }

  const fehlend: string[] = [];
  const instanzweit: string[] = [];
  const umgebung: string[] = [];
  for (const ref of new Set(secretRefsOf(ziel.secret_ref, ziel.config))) {
    const { provider, key } = parseSecretRef(ref);
    if (provider === 'env') umgebung.push(key);
    else if (appSecretKeys.has(key)) continue;
    else if (globalSecretKeys.has(key)) instanzweit.push(key);
    else fehlend.push(key);
  }
  if (instanzweit.length > 0)
    teile.push(`nutzt instanzweite Geheimnisse: ${instanzweit.join(', ')}`);
  if (umgebung.length > 0) teile.push(`liest aus der Server-Umgebung: ${umgebung.join(', ')}`);
  if (fehlend.length > 0) {
    teile.push(`Geheimnisse fehlen noch: ${fehlend.join(', ')}`);
    warnings.push(
      `Secrets not set yet: ${fehlend.join(', ')}. Tell the user to add them under Verbindungen → Geheimnisse; until then calls go out without them.`
    );
  }

  const hosts = Array.isArray(config.allowPrivateHosts)
    ? config.allowPrivateHosts.filter((h): h is string => typeof h === 'string')
    : [];
  if (hosts.length > 0) teile.push(`darf ins Hausnetz: ${hosts.join(', ')}`);
  if (config.forwardEndUser === true) teile.push('sendet Name und Gruppen des Nutzers mit');
  // Default headers with a value (second round, N2): they go out with **every** call — also
  // on activation, not only on changing. A secret reference stays a reference.
  const kopf = kopfzeilenKurz(config.defaultHeaders);
  if (kopf !== null) teile.push(`Standard-Kopfzeilen bei jedem Abruf: ${kopf}`);

  // Operations (ADR 0444, correction M1): whoever activates sees **every** operation with method,
  // path, effect, headers and fixed values — the effect was entered by whoever created it
  // (often the assistant), and a "reads" via POST is explicitly shown.
  const ops = Array.isArray((config as { operations?: unknown }).operations)
    ? ((config as { operations: unknown[] }).operations as Array<Record<string, unknown>>)
    : [];
  if (ops.length > 0) {
    // Second round (N3/N4): what writes, deletes or "reads" via POST is **always** listed individually and
    // **first**; only read-only GETs may disappear behind "und n weitere" (and n more).
    const heikel = ops.filter((o) => !istHarmlos(o));
    const lesend = ops.filter((o) => istHarmlos(o));
    const gezeigt = [...heikel, ...lesend.slice(0, MAX_LESENDE)].map((o) => operationKurz(o));
    const rest = lesend.length - MAX_LESENDE;
    teile.push(
      `Operationen: ${gezeigt.join('; ')}${rest > 0 ? `; und ${rest} weitere, nur lesend per GET` : ''}`
    );
  }

  const adresse = typeof config.baseUrl === 'string' ? config.baseUrl : '?';
  return {
    beschreibung: `REST-API „${ziel.name}“ (#${ziel.id}) ${tat} — ${adresse}; ${teile.join('; ')}`,
    warnings,
  };
}
