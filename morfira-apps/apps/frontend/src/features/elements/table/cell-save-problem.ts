import type { TFunction } from 'i18next';
import {
  apiErrorLine,
  describeApiError,
  recordIssueText,
  recordIssuesOf,
  type ErrorDescription,
} from '../../../lib/api-error-text.js';
import { recordIssueField } from '../../../lib/record-issue-text.js';

/**
 * Why a cell was not saved — and what the user can do now (ADR 0266).
 *
 * Until now only “Speichern fehlgeschlagen” (saving failed) stood under the field; the console knew the reason
 * (“passwort: 'siehe Keepass' is not an allowed option”), the user did not. The server sends
 * field, code and — for a choice list — the allowed values along; from that a short
 * line under the field and the drill-down behind the “i” are made here.
 *
 * Pure (the translator function comes in), so that the mapping stays testable without React.
 */
export interface CellSaveProblem {
  /** A short sentence under the input field. */
  summary: string;
  /** General classification — message, recommendation, technical message, diagnostic code. */
  description: ErrorDescription;
  /** The findings as sentences; a finding about **another** field names its name. */
  issues: string[];
  /** Allowed values of the edited field — empty if it is not a closed list. */
  allowed: string[];
  /** An allowed value that differs from the input only in spelling/whitespace. */
  suggestion?: string;
}

const normalize = (s: string) => s.trim().replace(/\s+/g, ' ').toLocaleLowerCase();

/**
 * The allowed value the user probably meant: equal except for upper/lower case and
 * whitespace. Live it was exactly that — “siehe Keepass” instead of “siehe KeePass”. Deliberately no
 * similarity search: a suggestion that misses is worse than none.
 */
export function suggestAllowed(value: string, allowed: readonly string[]): string | undefined {
  const wanted = normalize(value);
  if (wanted === '') return undefined;
  return allowed.find((a) => a !== value && normalize(a) === wanted);
}

export function describeCellSaveError(
  err: unknown,
  field: string,
  value: string,
  t: TFunction
): CellSaveProblem {
  const description = describeApiError(err, t);
  const structured = recordIssuesOf(err);
  const own = structured.find((i) => i.field === field) ?? structured[0];
  const allowed = own?.field === field ? (own.allowed ?? []) : [];
  const suggestion = suggestAllowed(value, allowed);

  const issues =
    structured.length > 0
      ? structured
          .map((i) => {
            const text = recordIssueText(i, t);
            const other = i.field === field ? '' : recordIssueField(i);
            return other && text ? `${other}: ${text}` : text;
          })
          .filter(Boolean)
      : (description.issues ?? []);

  const problemKey = `table.edit.problem.${own?.code ?? ''}`;
  const problem = own?.code ? t(problemKey, { value }) : '';
  const summary = problem && problem !== problemKey ? problem : (issues[0] ?? description.message);

  return {
    summary,
    description,
    issues,
    allowed,
    ...(suggestion ? { suggestion } : {}),
  };
}

/**
 * One line for places without room for the drill-down (draft row, create window): the reason
 * including findings — without an error it stays with the general sentence.
 */
export function saveFailureLine(err: unknown, t: TFunction): string {
  return err === undefined ? t('table.edit.failed') : apiErrorLine(err, t);
}
