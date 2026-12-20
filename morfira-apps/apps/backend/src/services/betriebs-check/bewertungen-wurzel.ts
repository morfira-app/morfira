import type { WurzelStand } from '../ops/wurzelzertifikat.js';
import type { CheckBefund } from './register.js';

/**
 * Evaluation of the root certificate (ADR 0584). Pure. Collected in `ops/wurzelzertifikat.ts`.
 *
 * - Public CA (domain name, Let's Encrypt): the item is dropped, no device needs anything.
 * - File not delivered: devices get the root only via the operator (`docker compose cp`).
 * - File does not match the server's chain: a device that installs it still does not trust.
 * - **Change** compared to the remembered fingerprint: every set-up device is locked out.
 *   That is open until the admin confirms the new root.
 * - If the root expires in less than a year, that is a warning. A new root means
 *   setting up all devices again, and that needs lead time.
 * - If the **test port** does not answer correctly (ADR 0587), that is a warning: the devices
 *   still trust, but “Dieses Gerät einrichten” (Set up this device) can no longer confirm it to anyone.
 */

/** From this many remaining days the item warns. */
export const WURZEL_WARN_TAGE = 365;

/** Pure: a fingerprint short enough for one line, long enough to tell apart. */
export function kurzerAbdruck(fp: string): string {
  const teile = fp.split(':');
  return teile.length <= 6 ? fp : `${teile.slice(0, 4).join(':')}…${teile.slice(-2).join(':')}`;
}

export function bewerteWurzel(s: WurzelStand, now = new Date()): CheckBefund {
  if (!s.origin || s.serverVertraut) return { status: 'ok', entfaellt: true };
  if (!s.abruf?.ausgeliefert) {
    return {
      status: 'todo',
      grund: 'keineDatei',
      schwere: 'sollte',
      ...(s.abruf ? { detail: `HTTP ${s.abruf.status ?? '—'}` } : {}),
    };
  }
  const i = s.abruf.info;
  const restTage = Math.floor((i.gueltigBis.getTime() - now.getTime()) / 86_400_000);
  const bis = i.gueltigBis.toISOString().slice(0, 10);
  const gewechselt = !!s.gemerkt && s.gemerkt.fingerabdruck !== i.fingerabdruck;
  const werte: Record<string, number | boolean> = {
    restTage,
    gewechselt,
    ...(s.pruefport?.port ? { pruefport: s.pruefport.port } : {}),
  };
  const detail = `SHA-256 ${i.fingerabdruck} · valid until ${bis}`;
  const text = { detailKey: 'wurzelAbdruck', detailWerte: { abdruck: i.fingerabdruck, bis } };
  if (!i.istCa || !s.passtZurKette) {
    return { status: 'todo', grund: 'passtNicht', detail, ...text, werte };
  }
  if (gewechselt) {
    return {
      status: 'todo',
      grund: 'gewechselt',
      detail: `before ${kurzerAbdruck(s.gemerkt!.fingerabdruck)} · now ${kurzerAbdruck(i.fingerabdruck)}`,
      detailKey: 'wurzelGewechselt',
      detailWerte: {
        bisher: kurzerAbdruck(s.gemerkt!.fingerabdruck),
        jetzt: kurzerAbdruck(i.fingerabdruck),
      },
      werte,
    };
  }
  if (restTage < 0) return { status: 'todo', grund: 'abgelaufen', detail, ...text, werte };
  if (restTage < WURZEL_WARN_TAGE) {
    return { status: 'warn', grund: 'laeuftAb', schwere: 'sollte', detail, ...text, werte };
  }
  if (s.pruefport && !s.pruefport.ok) {
    return {
      status: 'warn',
      grund: 'pruefportFehlt',
      schwere: 'sollte',
      ...(s.pruefport.port === null
        ? { detail: 'Check port: not named by the proxy', detailKey: 'pruefportUngenannt' }
        : s.pruefport.fehler
          ? {
              detail: `Check port ${s.pruefport.port}: ${s.pruefport.fehler}`,
              detailKey: 'pruefportFehler',
              detailWerte: { port: s.pruefport.port, fehler: s.pruefport.fehler },
            }
          : {
              detail: `Check port ${s.pruefport.port}: no answer`,
              detailKey: 'pruefportKeineAntwort',
              detailWerte: { port: s.pruefport.port },
            }),
      werte,
    };
  }
  return {
    status: 'ok',
    ...(s.pruefport?.port
      ? {
          detail: `${detail} · check port ${s.pruefport.port}`,
          detailKey: 'wurzelAbdruckPruefport',
          detailWerte: { ...text.detailWerte, port: s.pruefport.port },
        }
      : { detail, ...text }),
    werte,
  };
}
