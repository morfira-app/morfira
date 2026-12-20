import type { Statusbericht } from '@morfira/zod-schemas';

/**
 * **The status report as a line of a monitoring plugin** (ADR 0514).
 *
 * Spike V4: all six RMM tools examined integrate foreign applications only via a script of their
 * agent, and Icinga, Checkmk (local check) and Nagios-like tools read exactly this form:
 *
 *   MORFIRA CRITICAL - offen: sicherungExtern, alarmEmpfaenger | 'offen_muss'=2;;;0 'offen'=3;;;0 …
 *
 * The text arises **only from the report** — that is, only from keys and numbers that have already passed the contract from
 * ADR 0513. A script thus needs neither `jq` nor PowerShell JSON to determine the
 * exit code: the second word of the first line is the status.
 */

/** The line names at most this many open items by name, the rest appears as a number. */
const NAMEN_HOECHSTENS = 5;

function perf(label: string, wert: number, einheit = '', warn = '', crit = '', min = '0'): string {
  return `'${label}'=${wert}${einheit};${warn};${crit};${min}`;
}

export function alsPluginText(b: Statusbericht): string {
  const offen = b.pruefungen.filter((p) => p.status !== 'ok' && p.schwere !== 'info');
  const muss = offen.filter((p) => p.schwere === 'muss' && p.status === 'todo');
  const genannt = [...muss, ...offen.filter((p) => !muss.includes(p))]
    .slice(0, NAMEN_HOECHSTENS)
    .map((p) => p.key);
  const rest = offen.length - genannt.length;
  const zusammenfassung =
    offen.length === 0
      ? 'alles in Ordnung'
      : `offen: ${genannt.join(', ')}${rest > 0 ? ` (+${rest})` : ''}`;

  const fehler24h = b.fehler24h.reduce((s, f) => s + f.anzahl, 0);
  const sicherheit = b.pruefungen.find((p) => p.key === 'systemUpdates')?.werte?.['sicherheit'];
  const daten = [
    perf('offen_muss', muss.length),
    perf('offen', offen.length),
    ...b.ressourcen.platten.map((p) => perf(`platte_${p.key}`, p.belegtProzent, '%', '', '', '0')),
    ...(b.ressourcen.sicherungLokal.alterStunden !== null
      ? [perf('sicherung_alter_h', b.ressourcen.sicherungLokal.alterStunden)]
      : []),
    perf('fehler_24h', fehler24h),
    perf('alarme', b.alarme.length),
    ...(typeof sicherheit === 'number' ? [perf('sicherheitsupdates', sicherheit)] : []),
  ];

  return `MORFIRA ${b.status} - ${zusammenfassung} | ${daten.join(' ')}\n`;
}
