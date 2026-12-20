import { bestandteilEintragPfad, bestandteilSeitenOrt } from '@morfira/zod-schemas';

import type { CoreOperations, CoreStatusResult } from '../ai/core-status.js';
import type { CheckBefund, CheckSchwere } from './register.js';

/**
 * **The state of Core as individual items in the operations check** (ADR 0464). Until here a single
 * item `coreBetrieb` summarized all checks of Core, and embedder and models were missing entirely
 * (Core ADR-064: without network probes). Now Core reports all seven checks — the network probes
 * from its cache (Core ADR-072) — and each becomes an item here with its own severity and its own
 * jump target.
 *
 * This file is **free of side effects** (no registration): the operations alarm (`ops/alerts.ts`)
 * reads the same weighting, so that “red in the check” and “alarm mail” mean the same.
 */

/** The page of the Core administration on which a check is fixed (short name in the bundle). */
type CoreSeite = 'betrieb' | 'collections' | 'models' | 'api-keys' | 'channels';

export interface CorePruefung {
  /** Name of the check in Core (`app/maintenance/ops.py`, `_check("<name>", …)`). */
  name: string;
  /** Key of the item in the operations check — texts under `betriebsCheck.check.<key>`. */
  key: string;
  schwere: CheckSchwere;
  seite: CoreSeite;
}

/**
 * Every check of Core → one item. The severity is deliberately chosen:
 *
 * - **Disk, storage, loops, migrations: must** — if one of them fails, Knowledge stands still or
 *   data is lost (a full disk, an attachment that is not saved, a schema that does
 *   not match the code).
 * - **Keys: should** — Core warns here only about a state (rotation running, bootstrap
 *   key next to managed ones), not about an outage.
 * - **Embedder and models: should** — on the instance no AI traffic runs through Core (0 of
 *   1,586 calls); a model in Core without a key is a real finding, but no
 *   reason for a red traffic light and an alarm mail every quarter of an hour. The embedder carries the search in
 *   Knowledge — if it fails, the search finds nothing new any more; that is urgent, but no data loss.
 * - **Mail without sign-in: should** (ADR 0465) — the tool `email_send` or a channel
 *   `smtp` sends without signing in to the mail server; Morfira delivers Core events itself (E6 a), the
 *   item jumps to “Benachrichtigungen › Kanäle im Core” (Notifications › Channels in Core).
 */
export const CORE_PRUEFUNGEN: readonly CorePruefung[] = [
  { name: 'disk', key: 'corePlatte', schwere: 'muss', seite: 'betrieb' },
  { name: 'attachments', key: 'coreAblage', schwere: 'muss', seite: 'betrieb' },
  { name: 'schedulers', key: 'coreSchleifen', schwere: 'muss', seite: 'betrieb' },
  { name: 'migrations', key: 'coreMigrationen', schwere: 'muss', seite: 'betrieb' },
  { name: 'keys', key: 'coreSchluessel', schwere: 'sollte', seite: 'api-keys' },
  { name: 'embedder', key: 'coreEmbedder', schwere: 'sollte', seite: 'collections' },
  { name: 'llm', key: 'coreModelle', schwere: 'sollte', seite: 'models' },
  // Mail without sign-in (Core ADR-073): tool `email_send` or an `smtp` channel.
  { name: 'smtp', key: 'coreMailVersand', schwere: 'sollte', seite: 'channels' },
];

/**
 * Where to find a page of the Core administration — entry **and** tab from the one outline (ADR
 * 0452, 0461), not copied: if a page moves, “Beheben” (Fix) follows it without a change here.
 * `betrieb` is “KI & Wissen › KI-Betrieb › Zustand” (AI & Knowledge › AI operations › Health) (until ADR 0464 `CORE_ZUSTAND`).
 */
export function coreZiel(seite: string): { href?: string; tab?: string } {
  const ort = bestandteilSeitenOrt('core-verwaltung', seite);
  return ort ? { href: bestandteilEintragPfad(ort.eintrag), tab: ort.reiter } : {};
}

/** The severity of a Core check — an unknown one (new Core, older Morfira) counts as must. */
export function coreSchwere(name: string): CheckSchwere {
  return CORE_PRUEFUNGEN.find((p) => p.name === name)?.schwere ?? 'muss';
}

/**
 * Pure: the checks that mean an **outage** — status `fail` at severity must. Exactly they
 * turn the check red and trigger the alarm `core-zustand` (ADR 0460, refined in 0464). A
 * model without a key (`llm` fail, should) is a finding in the check, no alarm.
 */
export function coreAusfaelle(ops: CoreOperations): CoreOperations['checks'] {
  return ops.checks.filter((c) => c.status === 'fail' && coreSchwere(c.name) === 'muss');
}

const ENTFAELLT: CheckBefund = { status: 'unbekannt', entfaellt: true };

/**
 * Pure: the item “Morfira Core erreichbar” (Morfira Core reachable) — the only one that has something to say without an answer from Core.
 * It also carries checks that this Morfira does not yet know (a newer Core): their
 * worst status becomes its own, so that nothing silently disappears.
 */
export function bewerteCoreErreichbar(core: CoreStatusResult): CheckBefund {
  const ziel = coreZiel('betrieb');
  // An instance without Morfira Core has nothing to check here.
  if (core.kind === 'no-core') return { status: 'ok', grund: 'keinCore' };
  if (core.kind === 'unreachable') {
    return {
      status: 'todo',
      grund: 'nichtErreichbar',
      detail: `${core.connection} · ${core.reason}`,
      // The connection's name is formulated by the frontend (the built-in one in the person's
      // language), the reason stays as technical text (ADR 0591).
      detailKey: 'coreVerbindungGrund',
      detailWerte: { verbindung: core.connection, grund: core.reason },
      ...ziel,
    };
  }
  const ops = core.status.operations;
  if (ops === 'fehlt') return { status: 'unbekannt', grund: 'zuAlt', ...ziel };
  if (ops === null) {
    return {
      status: 'unbekannt',
      grund: 'ohneAuskunft',
      detail: core.connection,
      detailKey: 'coreVerbindung',
      detailWerte: { verbindung: core.connection },
      ...ziel,
    };
  }
  const fremde = ops.checks.filter((c) => !CORE_PRUEFUNGEN.some((p) => p.name === c.name));
  const auffaellig = fremde.filter((c) => c.status === 'warn' || c.status === 'fail');
  if (auffaellig.length > 0) {
    return {
      status: auffaellig.some((c) => c.status === 'fail') ? 'todo' : 'warn',
      grund: 'weitere',
      detail: auffaellig.map((c) => `${c.name}: ${c.detail}`).join(' · '),
      ...ziel,
    };
  }
  return {
    status: 'ok',
    detail: `${core.connection} · ${ops.checks.length} checks`,
    detailKey: 'coreVerbunden',
    detailWerte: { verbindung: core.connection, anzahl: ops.checks.length },
    ...ziel,
  };
}

/**
 * Pure: one check of Core as an item. Without Core, without an answer or without information the
 * item is **dropped** — “Morfira Core erreichbar” says that once, instead of seven times “not checkable”. `skipped` is
 * never `ok` (Core ADR-028): a hint (severity `info`) that does not color the traffic light; likewise a
 * network probe that has no result yet (`pending`, Core ADR-072).
 */
export function bewerteCoreEinzel(core: CoreStatusResult, pruefung: CorePruefung): CheckBefund {
  if (core.kind !== 'ok') return ENTFAELLT;
  const ops = core.status.operations;
  if (ops === 'fehlt' || ops === null) return ENTFAELLT;
  const c = ops.checks.find((x) => x.name === pruefung.name);
  // An older Core does not report the network probes yet (before ADR-072).
  if (!c) return ENTFAELLT;
  const ziel = coreZiel(pruefung.seite);
  const detail = c.checkedAt ? `${c.detail} · checked ${c.checkedAt}` : c.detail;
  // Core names the case with a key (ADR 0591): the UI formulates it; `geprueftAm` is appended there.
  const text = c.key
    ? {
        detailKey: `core.${c.key}`,
        detailWerte: { ...(c.data ?? {}), ...(c.checkedAt ? { geprueftAm: c.checkedAt } : {}) },
      }
    : {};
  switch (c.status) {
    case 'ok':
      return { status: 'ok', detail, ...text, ...ziel };
    case 'warn':
      return { status: 'warn', grund: 'coreWarnt', detail, ...text, ...ziel };
    case 'fail':
      return { status: 'todo', grund: 'coreFehler', detail, ...text, ...ziel };
    case 'skipped':
      return {
        status: 'unbekannt',
        grund: c.pending ? 'ausstehend' : 'uebersprungen',
        detail,
        ...text,
        schwere: 'info',
        ...ziel,
      };
    default:
      return {
        status: 'unbekannt',
        grund: 'statusUnbekannt',
        detail: `unknown status "${c.status}"`,
        detailKey: 'statusUnbekannt',
        detailWerte: { status: c.status },
        ...ziel,
      };
  }
}
