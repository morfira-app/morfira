import type { RecordFieldIssue } from './records/record-schema.js';

/**
 * The pure parts of `schritt-fehler.ts` — shape of the parts and who sees what (ADR 0440 § 3). Without
 * a dependency on `AppError`, so that the error buffer diagnosis (which `error-handler.ts` loads) can also
 * use them without forming a load cycle.
 */
export interface SchrittFehlerInfo {
  /** Kind of the error — key of the translation `stepFail.<art>`. */
  art: string;
  /** Parts of the sentence: connector, operation, parameter, status. */
  teile: Record<string, string | number>;
  /** What the remote side said (cleaned of secrets of the request) — for admins only. */
  gegenstelle?: string;
  /**
   * The translation key of an `AppError` message (ADR 0591, AP4e): `art` is then `meldung`, `teile` are
   * its values. Stored with the run, the UI shows the message in the reader's language — the stored
   * English `error` stays the fallback.
   */
  schluessel?: string;
  /**
   * What the data model has against the record (`art: 'record'`, ADR 0641) — the same findings a form
   * gets. The UI writes one sentence per finding, with the label of the field.
   */
  issues?: RecordFieldIssue[];
}

function istInfo(v: unknown): v is SchrittFehlerInfo {
  return (
    !!v &&
    typeof v === 'object' &&
    typeof (v as { art?: unknown }).art === 'string' &&
    typeof (v as { teile?: unknown }).teile === 'object'
  );
}

/** The plain values of an error message — what a translated sentence can show. */
function schlichteWerte(v: unknown): Record<string, string | number> {
  const out: Record<string, string | number> = {};
  if (!v || typeof v !== 'object') return out;
  for (const [k, w] of Object.entries(v)) {
    if (typeof w === 'string' || typeof w === 'number') out[k] = w;
  }
  return out;
}

/**
 * A record the data model rejected (`RecordValidationError`, with the number of the row
 * `RecordRowError`) — by name, because this module imports nothing (see above).
 */
function recordParts(e: object): SchrittFehlerInfo | undefined {
  const { name, issues, record } = e as { name?: unknown; issues?: unknown; record?: unknown };
  if (name !== 'RecordValidationError' && name !== 'RecordRowError') return undefined;
  if (!Array.isArray(issues) || issues.length === 0) return undefined;
  return {
    art: 'record',
    teile: typeof record === 'number' ? { number: record } : {},
    issues: issues as RecordFieldIssue[],
  };
}

/**
 * The structured parts of an error — on itself (`info`) or in its cause. A record the data model
 * rejected yields its findings (`art: 'record'`). Without such parts, an error
 * that names its message with a key (`AppError#withMessageKey`, ADR 0591) yields `art: 'meldung'` with
 * that key — read by duck typing, so this module stays free of `AppError` (load cycle, see above).
 */
export function schrittFehlerInfo(err: unknown): SchrittFehlerInfo | undefined {
  let e: unknown = err;
  let meldung: SchrittFehlerInfo | undefined;
  for (let i = 0; i < 4 && e && typeof e === 'object'; i++) {
    const info = (e as { info?: unknown }).info;
    if (istInfo(info)) return info;
    const rejected = recordParts(e);
    if (rejected) return rejected;
    const key = (e as { messageKey?: unknown }).messageKey;
    if (!meldung && typeof key === 'string' && key !== '') {
      meldung = {
        art: 'meldung',
        teile: schlichteWerte((e as { messageParams?: unknown }).messageParams),
        schluessel: key,
      };
    }
    e = (e as { cause?: unknown }).cause;
  }
  return meldung;
}

/** Without the remote side's message — what a non-admin gets. */
export function ohneGegenstelle(info: SchrittFehlerInfo): SchrittFehlerInfo {
  return {
    art: info.art,
    teile: info.teile,
    ...(info.schluessel ? { schluessel: info.schluessel } : {}),
    ...(info.issues ? { issues: info.issues } : {}),
  };
}

/**
 * An error that carries on the parts of another — for steps that pass on a failed run
 * (`invoke_action`, `for_each`, `parallel` in the workflow). Without parts a plain
 * `Error`; the engine reads them as with a `SchrittFehler` via `schrittFehlerInfo`.
 */
export function mitTeilen(message: string, info: SchrittFehlerInfo | undefined): Error {
  const err = new Error(message);
  if (info) Object.assign(err, { info });
  return err;
}

/** The appendix with which an output for admins attaches the remote side's message to the sentence. */
export function gegenstelleAnhang(info: SchrittFehlerInfo): string {
  if (info.gegenstelle === undefined) return '';
  return ` — the ${info.art === 'record' ? 'database' : 'service'} said: ${info.gegenstelle}`;
}

/**
 * What an output gives to a human (ADR 0440 § 3). The stored text of a structured
 * error is **neutral** — the `message` of a `SchrittFehler` names connector, operation and status,
 * never the text of the remote side. Only this output appends it, and only for admins; everyone else
 * gets the neutral text and the parts without `gegenstelle`.
 *
 * Against a text that does contain the message after all (an error that took it into its own sentence),
 * a non-admin gets the sentence from the parts instead of the text.
 */
export function fehlerFuer(
  error: string | null,
  info: SchrittFehlerInfo | null | undefined,
  isAdmin: boolean
): { error: string | null; errorInfo?: SchrittFehlerInfo } {
  if (!info) return { error };
  const verraet =
    error !== null &&
    info.gegenstelle !== undefined &&
    info.gegenstelle !== '' &&
    error.includes(info.gegenstelle);
  // An error of the database keeps its own text (ADR 0641) — appended, it would stand there twice.
  if (isAdmin)
    return {
      error: error === null ? null : verraet ? error : error + gegenstelleAnhang(info),
      errorInfo: info,
    };
  const sicht = ohneGegenstelle(info);
  return { error: verraet ? anwenderSatz(sicht) : error, errorInfo: sicht };
}

/**
 * An error as it enters the variables of a run (`onError: skip`, `try`, `for_each … collect`): what
 * everyone may read, because the variables go back to whoever triggered the run. An error of the
 * database carries its text in the `message` (ADR 0641) — the full one is in the run step.
 */
export function errorForVariables(
  message: string,
  info: SchrittFehlerInfo | undefined
): { error: string; errorInfo?: SchrittFehlerInfo } {
  const { error, errorInfo } = fehlerFuer(message, info, false);
  return { error: error ?? message, ...(errorInfo ? { errorInfo } : {}) };
}

/** The English sentence from the parts alone — a substitute for a text that would give away the remote side. */
export function anwenderSatz(info: SchrittFehlerInfo): string {
  const v = info.teile;
  const wo = v['connector'] ? `${v['connector']}/${v['operation']}` : String(v['operation'] ?? '');
  switch (info.art) {
    case 'connector_status':
      return `connector_call ${wo}: the service answered HTTP ${v['status']}`;
    case 'http_status':
      return `HTTP ${v['status']} from the service`;
    case 'database':
      return `the database rejected the statement (SQLSTATE ${v['state']})`;
    case 'database_value':
      return `a value does not fit its field (SQLSTATE ${v['state']})`;
    case 'record':
      return 'the data model rejected the record';
    default:
      return `connector_call ${wo}: ${info.art}`;
  }
}
