/**
 * Due date and person on a task (notebook editor, ADR 0520) — pure.
 *
 * Lives in the shared package since the server reads it too (collector of the “Today” page, ADR 0548):
 * what makes a task “due” must not mean two different things in the editor and in the overview.
 *
 * Both are **in the line**, in the notation that other Markdown tools know as well:
 * `- [ ] Gerüst bestellen 📅 2026-12-01 @anna`. A task thus stays one line of text (Core
 * ADR-068) — there is no second record that could diverge from the text.
 */

export interface TaskMeta {
  /** Due date as `YYYY-MM-DD` or `null`. */
  due: string | null;
  /** Username without `@` or `null`. */
  assignee: string | null;
  /** The task text without the two details. */
  clean: string;
}

export const DUE = /📅\s*(\d{4}-\d{2}-\d{2})/u;
export const PERSON = /(^|\s)@([\p{L}\p{N}][\p{L}\p{N}._-]*)/u;

const gueltig = (iso: string): boolean => {
  const [y, m, d] = iso.split('-').map(Number);
  if (!y || !m || !d) return false;
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
};

export function parseTaskMeta(text: string): TaskMeta {
  const due = DUE.exec(text)?.[1] ?? null;
  const assignee = PERSON.exec(text)?.[2] ?? null;
  const clean = text
    .replace(new RegExp(DUE.source, 'gu'), ' ')
    .replace(new RegExp(PERSON.source, 'gu'), '$1')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return { due: due && gueltig(due) ? due : null, assignee, clean };
}

export type DueState = 'overdue' | 'today' | 'soon' | 'later';

/** How urgent a deadline is — `soon` means: within the next seven days. */
export function dueState(due: string, today: string): DueState {
  if (due < today) return 'overdue';
  if (due === today) return 'today';
  const tage = (Date.parse(`${due}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000;
  return tage <= 7 ? 'soon' : 'later';
}

/** Tasks by due date: those with a date first (earliest first), then those without — stable. */
export function sortByDue<T extends { text: string }>(tasks: readonly T[]): T[] {
  return tasks
    .map((task, index) => ({ task, index, due: parseTaskMeta(task.text).due }))
    .sort((a, b) => {
      if (a.due && b.due) return a.due < b.due ? -1 : a.due > b.due ? 1 : a.index - b.index;
      if (a.due) return -1;
      if (b.due) return 1;
      return a.index - b.index;
    })
    .map((x) => x.task);
}
