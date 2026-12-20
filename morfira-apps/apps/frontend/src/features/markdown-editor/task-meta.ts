/**
 * Due date and person on a task (ADR 0520). The rule itself lives in the shared package, so that
 * the server reads the same one (ADR 0548) — here only the familiar place for the editor.
 */
export {
  DUE,
  PERSON,
  dueState,
  parseTaskMeta,
  sortByDue,
  type DueState,
  type TaskMeta,
} from '@morfira/zod-schemas';
