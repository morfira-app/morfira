import { AppError, type ErrorCode } from '../middleware/error-handler.js';
export {
  anwenderSatz,
  fehlerFuer,
  gegenstelleAnhang,
  mitTeilen,
  errorForVariables,
  ohneGegenstelle,
  schrittFehlerInfo,
  type SchrittFehlerInfo,
} from './schritt-fehler-sicht.js';
import type { SchrittFehlerInfo } from './schritt-fehler-sicht.js';

/**
 * An error of a step whose **own sentence travels structured** (ADR 0440, correction round) —
 * the same design as the mail messages (ADR 0438, “own sentences only structured”): `art` and
 * `teile` (names, status — never a value from the user data) yield a translated
 * sentence in the UI (`stepFail.<art>`); what the remote side said is kept separately in `gegenstelle` and stays
 * verbatim.
 *
 * The separation “plain text of the remote side only for admins” hangs on **this stored field**, not
 * on text patterns: the engines store `info` as `error_info` next to `error` (migration 258). The `message`
 * is **neutral** (connector, operation, status) — so no path that merely passes on the text
 * (`try`, `for_each … collect`, `String(err)`) carries the remote side to a non-admin. It is appended
 * solely in `fehlerFuer` for admins.
 */
export class SchrittFehler extends AppError {
  constructor(
    statusCode: number,
    code: ErrorCode,
    message: string,
    readonly info: SchrittFehlerInfo
  ) {
    super(statusCode, code, message);
    this.name = 'SchrittFehler';
  }
}
